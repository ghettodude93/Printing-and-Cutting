import {pythonExecutable} from './python-runtime.mjs';
import {tokenSpec} from './variants.mjs';
import {printingSpec} from './decklist.mjs';
import fs from 'node:fs';
import path from 'node:path';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {id,now} from './store.mjs';
const run=promisify(execFile),UUID=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const key=s=>String(s||'').normalize('NFKC').replace(/[’‘]/g,"'").replace(/\s*\/\/\s*/g,' // ').toLowerCase().replace(/\s+/g,' ').trim();
const names=card=>[card.name,...(card.card_faces||[]).map(f=>f.name)].map(key);
export const printingFaces=card=>card.image_uris?[{...card,name:card.name,image_uris:card.image_uris}]:(card.card_faces||[]).filter(f=>f.image_uris);
const LEGACY_CHAMPIONSHIP='olgc',ZETA_SET='slz';
const crossoverSets=new Set([
 'mdd','tmdd','msh','amsh','tmsh','smsh','msc','tmsc','fmsc','mar','lmar','spm','aspm','tspm','pspm','spe',
 'trk','atrk','ttrk','trc','atrc','ttrc',
 'tmt','atmt','ttmt','tmc','ttmc','ftmc','pza',
 'tla','tle','ptla','atla','atle','ttla','ttle','jtla','ftla','stla',
 'pip','tpip',
]);
const legacyDualLands=new Set(['badlands','bayou','plateau','savannah','scrubland','taiga','tropical island','tundra','underground sea','volcanic island']);
const crossoverExclusions=[...crossoverSets].map(code=>'-set:'+code).join(' ');
const secretLairSets=new Set(['sld','slp']);
export const officialSetFilter='-set:'+ZETA_SET+' '+crossoverExclusions+' '+[...secretLairSets].map(code=>'-set:'+code).join(' ');
export const legacyDualLand=name=>legacyDualLands.has(key(name));
function printingExclusion(card){
 const set=key(card.set);
 if(set===ZETA_SET||/^the zeta set$/i.test(card.set_name||''))return 'The Zeta Set is excluded from Scryfall artwork.';
 if(legacyDualLand(card.name)&&set!==LEGACY_CHAMPIONSHIP)return 'Choose a Legacy Championship printing for this dual land.';
 if(secretLairSets.has(set))return 'Secret Lair artwork is excluded when another paper printing exists.';
 if(crossoverSets.has(set)||/^(?:marvel\b|star trek\b|teenage mutant ninja turtles\b|avatar: the last airbender\b|fallout\b)/i.test(card.set_name||''))
  return 'This crossover artwork is excluded when another paper printing exists.';
 return '';
}
export const allowedOfficialPrinting=card=>!printingExclusion(card);
// Scryfall `prefer:` modes (valid with unique=cards) and art-treatment search filters for automatic official art.
export const OFFICIAL_PREFERENCES=['newest','oldest','default','atypical','promo','usd-low','usd-high','notub'];
export const OFFICIAL_TREATMENTS={any:'',borderless:'is:borderless',fullart:'is:fullart','fullart-or-borderless':'(is:fullart or is:borderless)',extendedart:'is:extendedart',showcase:'is:showcase',retro:'frame:old',textless:'is:textless'};
function excludedSetCodes(value=''){
 if(typeof value!=='string'||value.length>200)throw Error('Enter additional exclusions as Scryfall set codes.');
 const codes=[...new Set(value.toLowerCase().split(/[\s,]+/).filter(Boolean))];
 if(codes.some(code=>!/^[a-z0-9]{2,8}$/.test(code)))throw Error('Enter additional exclusions as Scryfall set codes, for example lea, leb, 2ed.');
 if(codes.includes(LEGACY_CHAMPIONSHIP))throw Error('Legacy Championship is required for the original dual lands.');
 return codes.filter(code=>code!==ZETA_SET).join(',');
}
export const artChoice=({prefer='newest',treatment='any',excluded_sets}={})=>{
 prefer=prefer||'newest';treatment=treatment||'any';
 if(prefer!=='my-rules'&&!OFFICIAL_PREFERENCES.includes(prefer))throw Error('Invalid art preference.');
 if(!Object.hasOwn(OFFICIAL_TREATMENTS,treatment))throw Error('Invalid art treatment.');
 return {prefer,treatment,...(prefer==='my-rules'&&{excluded_sets:excludedSetCodes(excluded_sets)})};
};
function artworkRequest(options){
 const {prefer,treatment,excluded_sets}=artChoice(options);
 return {first_available:true,...(prefer!=='newest'&&{prefer}),...(prefer!=='my-rules'&&treatment!=='any'&&{treatment}),...(excluded_sets&&{excluded_sets}),...(options.quality!=='max'&&{quality:options.quality})};
}
// Layouts the reconstruction renderer can rebuild from official artwork; others keep their original scan.
export const reconstructable=printing=>['normal','token','transform','modal_dfc','adventure','prepare','saga','class'].includes(printing.layout||'normal')&&!/\bBattle\b/.test(printing.type_line||'');
export const SWAP_FORMATS=['keep','official','reconstructed'];
export function imageQuality(value='max'){if(!['max','large','normal'].includes(value))throw Error('Choose maximum, large or standard image quality.');return value;}
export function imageKind(face,quality='max'){
 const order={max:['png','large','normal'],large:['large','png','normal'],normal:['normal','large','png']}[imageQuality(quality)];
 const kind=order.find(kind=>face.image_uris?.[kind]);if(!kind)throw Error('This printing has no supported scan.');return kind;
}
const isSwap=card=>{try{return JSON.parse(card.printing_json||'{}').swap===true&&!!card.active_version_id;}catch{return false;}};
const retiredTreatmentError='No eligible full-art or borderless image is available. Choose a printing manually to use a different treatment.';
const write=(filename,data)=>{const temp=filename+'.'+id()+'.tmp';fs.writeFileSync(temp,data);fs.renameSync(temp,filename);};
export class OfficialPrintings{
 constructor(store,{fetcher=fetch,notify=()=>{},python=pythonExecutable(),gap=550}={}){
  Object.assign(this,{store,fetcher,notify,python,gap});this.chain=Promise.resolve();this.last=0;this.cooldown=0;this.inflight=new Map();this.locks=new Set();this.exclusiveChecks=new Map();
  store.db.exec('CREATE TABLE IF NOT EXISTS official_printings(id TEXT PRIMARY KEY,data TEXT NOT NULL,updated_at TEXT NOT NULL); CREATE TABLE IF NOT EXISTS official_catalog_pages(cache_key TEXT PRIMARY KEY,data TEXT NOT NULL,updated_at TEXT NOT NULL)');
  // Retry requests paused by the previous version's treatment-only rule.
  store.run("UPDATE cards SET printing_error='' WHERE printing_error=? AND json_extract(printing_json,'$.first_available')=1 AND json_extract(printing_json,'$.prefer')='my-rules'",retiredTreatmentError);
 }
 populate(deckId,{art_set_id,prefer,treatment,excluded_sets,quality='max'}={}){
  imageQuality(quality);
  const request=artworkRequest({prefer,treatment,excluded_sets,quality});
  const deck=this.store.deck(deckId);if(!deck)throw Error('Deck not found.');if(deck.archived)throw Error('Restore this deck before populating artwork.');if(art_set_id&&art_set_id!==deck.active_art_set_id)throw Error('The artwork set changed. Reopen the deck before populating artwork.');
  const candidates=deck.cards.filter(card=>!card.active_version_id&&!this.locks.has(card.id)&&!this.store.get("SELECT id FROM jobs WHERE card_id=? AND status IN ('queued','running')",card.id)&&!(card.art_mode==='official'&&card.printing_json!=='{}'&&!card.printing_error));
  this.store.transaction(()=>{for(const card of candidates)this.store.run("UPDATE cards SET art_mode='official',printing_json=?,printing_error='',approval='unreviewed' WHERE id=?",JSON.stringify(request),card.id);if(candidates.length)this.store.touch(deckId);});this.notify();this.schedule();return {queued:candidates.length,art_set_id:deck.active_art_set_id};
 }
 // Re-pick the printing for every card that already shows real MTG art (original scan or reconstruction).
 // The current image stays active until the replacement is saved; failures leave it in place with an error.
 swap(deckId,{art_set_id,prefer,treatment,excluded_sets,quality='max',format='keep'}={}){
  imageQuality(quality);if(!SWAP_FORMATS.includes(format))throw Error('Choose original scans, reconstructed cards or each card’s current format.');
  const selection=artworkRequest({prefer,treatment,excluded_sets,quality});
  const deck=this.store.deck(deckId);if(!deck)throw Error('Deck not found.');if(deck.archived)throw Error('Restore this deck before swapping artwork.');if(art_set_id&&art_set_id!==deck.active_art_set_id)throw Error('The artwork set changed. Reopen the deck before swapping artwork.');
  const candidates=deck.cards.filter(card=>card.active_version_id&&['official','reconstructed'].includes(card.art_mode)&&!this.locks.has(card.id)&&!this.store.get("SELECT id FROM jobs WHERE card_id=? AND status IN ('queued','running')",card.id));
  this.store.transaction(()=>{for(const card of candidates){const request={...selection,swap:true,format:format==='keep'?card.art_mode:format};this.store.run("UPDATE cards SET printing_json=?,printing_error='' WHERE id=?",JSON.stringify(request),card.id);}if(candidates.length)this.store.touch(deckId);});
  this.notify();this.schedule();return {queued:candidates.length,art_set_id:deck.active_art_set_id};
 }
 // Keep the current MTG art and drop a pending or failed swap request.
 cancelSwap(cardId){const card=this.target(cardId);if(this.locks.has(cardId))throw Error('Wait for the printing download to finish.');if(!isSwap(card))throw Error('There is no MTG art swap for this card.');this.store.run('UPDATE cards SET printing_json=?,printing_error=\'\' WHERE id=?',JSON.stringify(this.printingOf(card)),cardId);this.notify();return {ok:true};}
 // printing_json an activated version would have: official scans record their set/number, reconstructions none.
 printingOf(card){const version=card.active_version_id&&this.store.get('SELECT source_type,summary FROM versions WHERE id=?',card.active_version_id),summary=JSON.parse(version?.summary||'{}');return version?.source_type==='official'&&summary.set&&summary.collector_number?{set:summary.set,collector_number:summary.collector_number}:{};}
 currentPrintingId(card){const version=card.active_version_id&&this.store.get('SELECT image_path,manifest_path FROM versions WHERE id=?',card.active_version_id);for(const file of [version?.manifest_path,version?.image_path].filter(Boolean)){try{return JSON.parse(fs.readFileSync(path.join(path.dirname(file),'scryfall.json'),'utf8')).id;}catch{}}return null;}
 async firstAvailable(cardId,choice={}){
  const {prefer,treatment,excluded_sets}=artChoice(choice),myRules=prefer==='my-rules',preferred=prefer!=='newest',filtered=treatment!=='any';
  const target=this.target(cardId);
  const solRing=myRules&&/^Sol Ring$/i.test(target.metadata?.name||target.name);
  const excludedPrinting=card=>solRing&&card.set==='slc'&&String(card.collector_number)==='46';
  const legacy=legacyDualLand(target.name);
  if(solRing){
   try{
    const card=await this.checkOfficialPrinting(await this.api('/cards/slc/19'));
    if(this.matches(target,card)&&card.textless!==true&&!['missing','placeholder'].includes(card.image_status)&&
      printingFaces(card).every(face=>face.image_uris.png||face.image_uris.large)){
     this.save(card);
     return card;
    }
   }catch(error){if(error.scryfall_status!==404)throw error;}
  }
  // Most specific first: preferred printing with the treatment, any printing with the treatment (newest first),
  // then the preferred printing without it, and finally the newest available printing. English before other languages.
  const attempts=legacy?[{unique:'prints'}]:myRules?['fullart','borderless'].map(treatment=>({unique:'prints',treatment})):
   [preferred&&filtered&&{unique:'cards',prefer,treatment},filtered&&{unique:'prints',treatment},preferred&&{unique:'cards',prefer},{unique:'prints'}].filter(Boolean);
  const searches=myRules&&!legacy?[...attempts,{unique:'prints'}].flatMap(attempt=>['en','all'].map(language=>({...attempt,language}))):
   ['en','all'].flatMap(language=>attempts.map(attempt=>({...attempt,language})));
  for(const attempt of searches){
   let page=1;
   do{
    let result;try{result=await this.catalog(cardId,{...attempt,page,excluded_sets,excludeTextless:myRules,excludeUniversesBeyond:myRules,exclusiveFallback:false});}catch(e){if(e.scryfall_status===404)break;throw e;}
    for(const item of result.cards){
     if(myRules&&attempt.treatment&&!(attempt.treatment==='fullart'?item.full_art===true:item.border_color==='borderless'))continue;
     const printing=await this.printing(item.id);
     if(excludedPrinting(printing))continue;
     if((!myRules||printing.textless!==true)&&!['missing','placeholder'].includes(printing.image_status)&&printingFaces(printing).every(face=>face.image_uris.png||face.image_uris.large))return printing;
    }
    if(!result.has_more)break;page++;
   }while(page<=100);
  }
  if(!legacy){
   const oracle=target.metadata.oracle_id;
   if(oracle)for(const card of await this.exclusivePrintings(`oracleid:${oracle}`,excluded_sets,{allowExclusiveUniversesBeyond:myRules})){
    if(!excludedPrinting(card)&&(!myRules||card.textless!==true)&&this.matches(target,card)&&!['missing','placeholder'].includes(card.image_status)&&
      printingFaces(card).every(face=>face.image_uris.png||face.image_uris.large))return card;
   }
  }
  if(legacy)throw Error('No usable Legacy Championship image is available for this dual land.');
  throw Error('No matching official card image is available under your Scryfall rules. You can choose an eligible printing manually or switch to custom artwork.');
 }
 pending(){return this.store.get("SELECT c.* FROM cards c JOIN decks d ON d.id=c.deck_id WHERE c.printing_error='' AND d.archived=0 AND ((c.art_mode='official' AND c.active_version_id IS NULL AND c.printing_json!='{}') OR (c.art_mode IN ('official','reconstructed') AND c.active_version_id IS NOT NULL AND json_extract(c.printing_json,'$.swap')=1)) ORDER BY c.created_at,c.rowid LIMIT 1");}
 schedule(){
  if(this.closed||this.timer||this.active||!this.pending())return;
  this.timer=setTimeout(()=>{this.timer=null;if(this.closed)return;this.active=this.importNext().catch(()=>{}).finally(()=>{this.active=null;this.schedule();});},Math.max(25,this.cooldown-Date.now()));this.timer.unref?.();
 }
 async importNext(){
  const card=this.pending();if(!card)return;
  try{
   const requested=JSON.parse(card.printing_json);let printing;
   if(requested.first_available===true)printing=await this.firstAvailable(card.id,requested);
   else{
    const spec=printingSpec(requested);if(!spec)throw Error('The requested printing is missing its set or collector number.');
    if(legacyDualLand(card.name)&&spec.set!==LEGACY_CHAMPIONSHIP)printing=await this.firstAvailable(card.id);
    else{
     const cached=this.store.all('SELECT data FROM official_printings').map(r=>JSON.parse(r.data)).find(c=>c.set?.toLowerCase()===spec.set&&String(c.collector_number).toLowerCase()===spec.collector_number.toLowerCase()&&c.lang==='en');
     printing=cached||await this.api('/cards/'+encodeURIComponent(spec.set)+'/'+encodeURIComponent(spec.collector_number));
     if(String(printing.set).toLowerCase()!==spec.set||String(printing.collector_number).toLowerCase()!==spec.collector_number.toLowerCase())throw Error('Scryfall returned a different set or collector number.');
    }
   }
   const target={...card,metadata:JSON.parse(card.metadata||'{}'),token_spec:JSON.parse(card.token_spec||'{}')};
   if(!this.matches(target,printing))throw Error(`That printing is ${printing.name}, not ${card.name}. Check the card name, set and collector number.`);
   if(requested.first_available!==true&&!allowedOfficialPrinting(printing)&&!await this.onlyPaperSet(printing))
    printing=await this.firstAvailable(card.id);
   await this.checkOfficialPrinting(printing);
   const current=this.store.get('SELECT * FROM cards WHERE id=?',card.id),swap=requested.swap===true;if(!current||current.printing_json!==card.printing_json||(swap?!current.active_version_id||!['official','reconstructed'].includes(current.art_mode):current.art_mode!=='official'||current.active_version_id))return;
   this.save(printing);
   if(!swap)return void await this.select(card.id,printing.id,{quality:requested.quality});
   // Layouts without a reconstruction template fall back to the original scan rather than failing the swap.
   const format=requested.format==='reconstructed'&&this.reconstruction&&reconstructable(printing)?'reconstructed':'official';
   if(format===current.art_mode&&this.currentPrintingId(current)===printing.id){this.store.run("UPDATE cards SET printing_json=?,printing_error='' WHERE id=? AND printing_json=?",JSON.stringify(this.printingOf(current)),card.id,card.printing_json);this.notify();return;}
   if(format==='reconstructed')await this.reconstruction.create(card.id,{printing_id:printing.id});else await this.select(card.id,printing.id,{quality:requested.quality});
  }catch(e){if(Date.now()<this.cooldown)return;this.store.run('UPDATE cards SET printing_error=? WHERE id=? AND printing_json=? AND ((art_mode=\'official\' AND active_version_id IS NULL) OR json_extract(printing_json,\'$.swap\')=1)',String(e.message).slice(0,2000),card.id,card.printing_json);this.notify();}
 }
 retryImport(cardId){const card=this.writable(cardId);if(isSwap(card)){this.store.run("UPDATE cards SET printing_error='' WHERE id=?",cardId);this.notify();this.schedule();return {ok:true};}if(card.art_mode!=='official'||card.active_version_id||!(JSON.parse(card.printing_json).first_available===true||printingSpec(JSON.parse(card.printing_json))))throw Error('There is no pending official printing to retry.');this.store.run("UPDATE cards SET printing_error='' WHERE id=?",cardId);this.notify();this.schedule();return {ok:true};}
 async close(){this.closed=true;clearTimeout(this.timer);await this.active;}
 target(cardId){const card=this.store.get('SELECT * FROM cards WHERE id=?',cardId);if(!card)throw Error('Card not found.');return {...card,metadata:JSON.parse(card.metadata||'{}'),token_spec:JSON.parse(card.token_spec||'{}')};}
 writable(cardId){const card=this.target(cardId);if(this.store.deck(card.deck_id).archived)throw Error('Restore this deck before changing its artwork.');if(this.store.get("SELECT id FROM jobs WHERE card_id=? AND status IN ('queued','running')",cardId))throw Error('Wait for or cancel this card’s generation before choosing artwork.');return card;}
 async api(endpoint){
  const task=this.chain.catch(()=>{}).then(async()=>{
   if(Date.now()<this.cooldown)throw Error('Scryfall is rate limiting requests. Please try again in a minute.');
   const delay=this.last+this.gap-Date.now();if(delay>0)await new Promise(r=>setTimeout(r,delay));this.last=Date.now();
   let response;try{response=await this.fetcher('https://api.scryfall.com'+endpoint,{headers:{Accept:'application/json','User-Agent':'CardStudio/1.0 (local personal deck builder)'},signal:AbortSignal.timeout(20000)});}catch{throw Error('Could not reach Scryfall. Check your connection and try again.');}
   if(response.status===429){this.cooldown=Date.now()+Math.max(60000,(Number(response.headers.get('retry-after'))||0)*1000);throw Error('Scryfall is rate limiting requests. Please try again in a minute.');}
   const data=await response.json();if(!response.ok){const error=Error(data.details||'Scryfall could not find this card.');error.scryfall_status=response.status;throw error;}return data;
  });this.chain=task;return task;
 }
 save(card){if(!UUID.test(card.id))throw Error('Invalid Scryfall card identifier.');this.store.run('INSERT OR REPLACE INTO official_printings VALUES(?,?,?)',card.id,JSON.stringify(card),now());}
 async onlyPaperSet(card){
  const {oracle_id:oracle}=card,set=key(card.set);
  if(!UUID.test(oracle||'')||!/^[a-z0-9]{2,8}$/.test(set)||!card.games?.includes('paper'))return false;
  const lookupKey=oracle+':'+set;
  const cached=this.exclusiveChecks.get(lookupKey);
  if(cached&&cached.expires>Date.now())return cached.exclusive;
  let exclusive=false;
  try{
   await this.api('/cards/search?'+new URLSearchParams({q:`oracleid:${oracle} game:paper -set:${set}`,unique:'prints',include_extras:'true',include_multilingual:'true'}));
  }catch(e){if(e.scryfall_status!==404)throw e;exclusive=true;}
  // A 404 under an exact Oracle ID confirms there is no other paper printing, even in another language.
  this.exclusiveChecks.set(lookupKey,{exclusive,expires:Date.now()+3600000});
  return exclusive;
 }
 async checkOfficialPrinting(card){
  const reason=printingExclusion(card);
  if(!reason||(!legacyDualLand(card.name)&&await this.onlyPaperSet(card)))return card;
  throw Error(reason+' Cards exclusive to one paper set may use that set.');
 }
 async exclusivePrintings(identity,excluded_sets='',{allowExclusiveUniversesBeyond=false}={}){
  const excluded=excludedSetCodes(excluded_sets).split(',').filter(Boolean);
  let result;
  try{result=await this.api('/cards/search?'+new URLSearchParams({q:identity+' game:paper',unique:'prints',include_extras:'true',include_multilingual:'true',order:'released',dir:'desc'}));}
  catch(e){if(e.scryfall_status===404)return [];throw e;}
  const candidates=(result.data||[]).filter(card=>!legacyDualLand(card.name)&&printingFaces(card).length&&
    (allowExclusiveUniversesBeyond||!allowedOfficialPrinting(card)||excluded.includes(key(card.set))));
  if(!candidates.length||new Set((result.data||[]).map(card=>card.set)).size!==1)return [];
  if(!await this.onlyPaperSet(candidates[0]))return [];
  for(const card of candidates)this.save(card);
  return candidates.sort((a,b)=>Number(b.lang==='en')-Number(a.lang==='en')||Number(!!b.highres_image)-Number(!!a.highres_image));
 }
 async printing(printingId){if(!UUID.test(printingId||''))throw Error('Choose a valid Scryfall printing.');const cached=this.store.get('SELECT data FROM official_printings WHERE id=?',printingId);if(cached)return this.checkOfficialPrinting(JSON.parse(cached.data));const card=await this.checkOfficialPrinting(await this.api('/cards/'+printingId));this.save(card);return card;}
 matches(target,card){
  const oracle=target.metadata.oracle_id;if(oracle)return oracle===card.oracle_id||(card.card_faces||[]).some(f=>f.oracle_id===oracle);
  const wanted=key(target.metadata.name||target.name);if(!names(card).some(n=>n===wanted||n.split(' // ')[0]===wanted.split(' // ')[0]))return false;
  if(target.entry_kind==='token'){
   const spec=target.token_spec;if(!/token/i.test(card.type_line||''))return false;
   for(const field of ['power','toughness','oracle_text'])if(spec[field]!=null&&key(spec[field])!==key(card[field]))return false;
   if(spec.colors&&[...spec.colors].sort().join()!==[...(card.colors||[])].sort().join())return false;
   if(spec.type_line&&key(spec.type_line)!==key(card.type_line))return false;
  }return true;
 }
 describe(card){const faces=printingFaces(card);return {id:card.id,name:card.name,set:card.set,set_name:card.set_name,collector_number:card.collector_number,released_at:card.released_at,lang:card.lang,rarity:card.rarity,artist:card.artist||[...new Set(faces.map(f=>f.artist).filter(Boolean))].join(', '),border_color:card.border_color,full_art:card.full_art,frame:card.frame,frame_effects:card.frame_effects||[],highres_image:card.highres_image,image_status:card.image_status,scryfall_uri:card.scryfall_uri,faces:faces.map((f,i)=>{const kind=imageKind(f);return {name:f.name,preview:`/official-printing-images/${card.id}/${i}/normal`,image:`/official-printing-images/${card.id}/${i}/${kind}`,format:kind,images:Object.fromEntries(['png','large','normal'].filter(k=>f.image_uris[k]).map(k=>[k,`/official-printing-images/${card.id}/${i}/${k}`]))};})};}
 async searchTokens(name,{page=1,exact=false}={}){
  if(typeof name!=='string'||!name.trim()||name.length>180||!Number.isInteger(page)||page<1||page>100)
   throw Error('Enter a token name and a valid page.');
  const literal=name.trim().replace(/["\\]/g,'');
  const q=(exact?'!':'')+'"'+literal+'" t:token game:paper lang:en';
  let result;
  try{result=await this.api('/cards/search?'+new URLSearchParams({q,unique:exact?'cards':'prints',include_extras:'true',page:String(page)}));}
  catch(error){if(error.scryfall_status===404)return {cards:[],has_more:false};throw error;}
  const cards=(result.data||[]).filter(card=>/\btoken\b/i.test(card.type_line||'')&&printingFaces(card).length);
  for(const card of cards)this.save(card);
  return {cards:cards.map(card=>({...this.describe(card),type_line:card.type_line,oracle_text:card.oracle_text,
   colors:card.colors,power:card.power,toughness:card.toughness})),has_more:Boolean(result.has_more)};
 }
 async catalog(cardId,{page=1,unique='prints',language='en',prefer='',treatment='any',excluded_sets='',excludeTextless=false,excludeUniversesBeyond=false,exclusiveFallback=true}={}){
  const target=this.target(cardId);page=Number(page);if(!Number.isInteger(page)||page<1||page>100)throw Error('Invalid page.');if(!['art','prints','cards'].includes(unique))throw Error('Invalid printing filter.');
  if(prefer)artChoice({prefer});const filter=OFFICIAL_TREATMENTS[artChoice({treatment}).treatment];
  if(!['en','all'].includes(language))throw Error('Invalid language filter.');
  let oracle=target.metadata.oracle_id;
  if(!oracle&&target.entry_kind!=='token'){
   const named=await this.api('/cards/named?'+new URLSearchParams({exact:(target.metadata.name||target.name).split(' // ')[0]}));if(!this.matches(target,named))throw Error('Scryfall returned a different card.');oracle=named.oracle_id;this.save(named);
   if(oracle){target.metadata={...target.metadata,...named};this.store.run('UPDATE cards SET metadata=? WHERE id=?',JSON.stringify(target.metadata),cardId);}
  }
  const legacy=legacyDualLand(target.name),excluded=excludedSetCodes(excluded_sets).split(',').filter(Boolean);
  const query=[oracle?`oracleid:${oracle}`:`!"${target.name.replaceAll('"','')}" t:token`,'game:paper',officialSetFilter,excludeTextless?'-is:textless':'',excludeUniversesBeyond?'-is:ub':'',
   language==='en'?'lang:en':'',legacy?'set:'+LEGACY_CHAMPIONSHIP:'',filter,!legacy&&prefer&&prefer!=='my-rules'?'prefer:'+prefer:'',
   ...excluded.map(code=>'-set:'+code)].filter(Boolean).join(' ');
  if(legacy)unique='prints';
  const cacheKey=JSON.stringify({query,page,unique,language}),cached=this.store.get('SELECT * FROM official_catalog_pages WHERE cache_key=?',cacheKey);
  let data,stale=false;
  if(cached&&Date.now()-Date.parse(cached.updated_at)<86400000)data=JSON.parse(cached.data);
  else try{
   data=await this.api('/cards/search?'+new URLSearchParams({q:query,unique,...((legacy||target.entry_kind==='token')&&{include_extras:'true'}),include_multilingual:String(language==='all'),order:'released',dir:'desc',page:String(page)}));
   for(const card of data.data||[])if(allowedOfficialPrinting(card))this.save(card);this.store.run('INSERT OR REPLACE INTO official_catalog_pages VALUES(?,?,?)',cacheKey,JSON.stringify(data),now());
  }catch(e){
   if(!cached&&e.scryfall_status===404&&exclusiveFallback&&page===1&&!legacy&&!filter&&oracle){
    const exclusive=await this.exclusivePrintings(`oracleid:${oracle}`,excluded_sets);
    const visible=exclusive.filter(card=>this.matches(target,card)&&(language==='all'||card.lang==='en'));
    return {card_id:cardId,cards:visible.map(c=>this.describe(c)),page,has_more:false,total:visible.length,stale:false};
   }
   if(!cached)throw e;
   data=JSON.parse(cached.data);stale=true;
  }
  const cards=(data.data||[]).filter(c=>(!excludeTextless||c.textless!==true)&&allowedOfficialPrinting(c)&&!excluded.includes(key(c.set))&&this.matches(target,c)&&printingFaces(c).length);
  if(legacy)cards.sort((a,b)=>Number(!!b.highres_image)-Number(!!a.highres_image));
  return {card_id:cardId,cards:cards.map(c=>this.describe(c)),page,has_more:!!data.has_more,total:data.total_cards,stale};
 }
 async image(printingId,face=0,kind='normal'){
  face=Number(face);if(!Number.isInteger(face)||face<0||face>1||!['small','normal','large','png','art_crop'].includes(kind))throw Error('Invalid printing image.');
  const requestKey=[printingId,face,kind].join('/');if(this.inflight.has(requestKey))return this.inflight.get(requestKey);
  const task=(async()=>{
   const card=await this.printing(printingId),url=printingFaces(card)[face]?.image_uris[kind];if(!url)throw Error('This printing has no image for that face or size.');
   const address=new URL(url);if(address.protocol!=='https:'||!/(^|\.)scryfall\.io$/.test(address.hostname))throw Error('Untrusted image host.');
   const directory=path.join(this.store.directory,'official-images',printingId);fs.mkdirSync(directory,{recursive:true});const filename=path.join(directory,`${face}-${kind}${kind==='png'?'.png':'.jpg'}`);if(fs.existsSync(filename))return filename;
   const response=await this.fetcher(address.href,{headers:{Accept:'image/png,image/jpeg','User-Agent':'CardStudio/1.0 (local personal deck builder)'},signal:AbortSignal.timeout(30000),redirect:'error'});
   if(!response.ok)throw Error('Could not download the official image. Please try again.');
   if(!/^image\/(png|jpeg)(;|$)/i.test(response.headers.get('content-type')||''))throw Error('Scryfall did not return an image.');
   const limit=16*1024*1024;if(Number(response.headers.get('content-length'))>limit){await response.body?.cancel();throw Error('Image exceeds the download limit.');}
   const chunks=[];let size=0;for await(const chunk of response.body){size+=chunk.length;if(size>limit)throw Error('Image exceeds the download limit.');chunks.push(chunk);}write(filename,Buffer.concat(chunks));return filename;
  })();this.inflight.set(requestKey,task);try{return await task;}finally{this.inflight.delete(requestKey);}
 }
 async select(cardId,printingId,{quality='max'}={}){
  imageQuality(quality);
  if(this.locks.has(cardId))throw Error('An official printing is already being saved for this card.');this.locks.add(cardId);let directory;
  try{
   const target=this.writable(cardId),artSetId=this.store.artSets.ensure(target.deck_id),printing=await this.printing(printingId);if(!this.matches(target,printing))throw Error('Choose a printing of this same Magic card.');
   const faces=printingFaces(printing);if(!faces.length||faces.length>2)throw Error('No supported card images are available for this printing.');
   const versionId=id();directory=path.join(this.store.directory,'decks',target.deck_id,'cards',cardId,'versions',versionId);fs.mkdirSync(directory,{recursive:true});
   const saved=[];
   const cachedToken=target.entry_kind==='token'?this.store.get(`SELECT faces_json FROM versions
     WHERE source_type='official' AND json_extract(summary,'$.official_printing.printing_id')=?
       AND json_extract(summary,'$.official_printing.image_quality')=? ORDER BY rowid DESC LIMIT 1`,printing.id,quality):null;
   const reusable=JSON.parse(cachedToken?.faces_json||'[]');
   for(let i=0;i<faces.length;i++){
    const kind=imageKind(faces[i],quality),destination=path.join(directory,i?'official-back.png':'official-front.png');
    const previous=reusable[i];
    if(previous?.source_format===kind&&previous.image_path){
      try{
        fs.linkSync(previous.image_path,destination);
        saved.push({...previous,image_path:destination});
        continue;
      }catch{/* Fall back to the shared Scryfall download cache if hard links are unavailable. */}
    }
    const source=await this.image(printingId,i,kind);
    const {stdout}=await run(this.python,['-c',`from PIL import Image\nimport json,sys\nim=Image.open(sys.argv[1]); im.load()\nif im.width>6000 or im.height>6000: raise ValueError('Unexpected image dimensions')\nim.save(sys.argv[2], format='PNG')\nprint(json.dumps({'width':im.width,'height':im.height,'dpi':round(min(im.width/63*25.4,im.height/88*25.4))}))`,source,destination],{timeout:20000});
    saved.push({label:i?'back':'front',name:faces[i].name,image_path:destination,source_format:kind,...JSON.parse(stdout)});
   }
   const provenance={source:'scryfall',printing_id:printing.id,oracle_id:printing.oracle_id,scryfall_uri:printing.scryfall_uri,set:printing.set,set_name:printing.set_name,collector_number:printing.collector_number,downloaded_at:now(),image_quality:quality,faces:saved,notes:'Original full-card scans at native resolution; no AI generation or custom frame composition.'};
   const report=path.join(directory,'report.json'),manifest=path.join(directory,'manifest.json');write(path.join(directory,'scryfall.json'),JSON.stringify(printing,null,2));write(report,JSON.stringify(provenance,null,2));write(manifest,JSON.stringify({kind:'official-printing',...provenance},null,2));
   this.writable(cardId);if(this.store.artSets.ensure(target.deck_id)!==artSetId)throw Error('The artwork set changed during this download. Choose this printing again in the intended set.');
   this.store.transaction(()=>{if(target.entry_kind==='token'){const spec=tokenSpec({...printing,name:target.name});this.store.run('UPDATE cards SET token_spec=? WHERE id=?',JSON.stringify(spec),cardId);}this.store.run('UPDATE cards SET metadata=? WHERE id=?',JSON.stringify(printing),cardId);this.store.addVersion(cardId,{id:versionId,source_type:'official',art_provider:'official',image_path:saved[0].image_path,manifest_path:manifest,report_path:report,faces:saved,summary:{...printing,official_printing:provenance},note:`Official · ${printing.set_name} · #${printing.collector_number}`});});
   this.notify();return {version_id:versionId,printing:this.describe(printing),faces:saved};
  }catch(e){if(directory)fs.rmSync(directory,{recursive:true,force:true});throw e;}finally{this.locks.delete(cardId);}
 }
 useCustom(cardId){
  if(this.locks.has(cardId))throw Error('Wait for the printing download to finish.');const card=this.writable(cardId),version=this.store.get("SELECT v.id FROM versions v JOIN deck_art_versions a ON a.version_id=v.id WHERE v.card_id=? AND a.set_id=? AND v.source_type='custom' ORDER BY v.number DESC LIMIT 1",cardId,this.store.artSets.ensure(card.deck_id));
  if(version)this.store.activate(cardId,version.id);else{this.store.run("UPDATE cards SET art_mode='custom',active_version_id=NULL,printing_json='{}',printing_error='',approval='unreviewed' WHERE id=?",cardId);this.store.touch(card.deck_id);}this.notify();return {ok:true,version_id:version?.id||null};
 }
}
