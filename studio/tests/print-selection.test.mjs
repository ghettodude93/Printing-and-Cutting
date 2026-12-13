import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import os from 'node:os';import path from 'node:path';import {Store} from '../store.mjs';import {planPrint,printEntries,printPageRange,printCount} from '../printing.mjs';
import {prepareGuidedSheet} from '../public/guided-cut.js';
import {analyzeDeck} from '../public/analysis.js';
import {exportDecklist} from '../decklist.mjs';
import {artworkOrder,makeWidePopOutJob,planCut} from '../print-cut.mjs';
import {Production} from '../production.mjs';
function setup(t){const dir=fs.mkdtempSync(path.join(os.tmpdir(),'print-selection-')),store=new Store(dir);t.after(()=>{store.close();fs.rmSync(dir,{recursive:true,force:true});});const deck=store.createDeck({name:'Print'},[{name:'Sol Ring',quantity:8,section:'main'},{name:'Forest',quantity:2,section:'sideboard'},{name:'Missing card',quantity:1,section:'main'}]),a=deck.cards.find(c=>c.name==='Sol Ring'),b=deck.cards.find(c=>c.name==='Forest');const old=store.addVersion(a.id,{image_path:path.join(dir,'old.png'),summary:{name:a.name},faces:[{label:'back',image_path:path.join(dir,'back.png')}]});const current=store.addVersion(a.id,{image_path:path.join(dir,'new.png'),summary:{name:a.name}});store.addVersion(b.id,{image_path:path.join(dir,'forest.png'),summary:{name:b.name}});return {store,deck:store.deck(deck.id),a,b,old,current,dir};}
test('single-card printing pins a chosen historical version, copies and backs without printing unrelated blank cards',t=>{
 const {store,deck,a,old,dir}=setup(t);const result=printEntries(store,deck,{card_ids:[a.id],version_id:old,copies:1,art_set_id:deck.active_art_set_id});assert.equal(result.entries.length,1);assert.deepEqual(result.missing,[]);assert.equal(result.entries[0].image_path,path.join(dir,'old.png'));assert.equal(result.entries[0].quantity,1);assert.equal(result.entries[0].back_path,path.join(dir,'back.png'));assert.equal(store.deck(deck.id).cards[0].quantity,8);const backs=printEntries(store,deck,{card_ids:[a.id],version_id:old,copies:3,face_mode:'backs'});assert.equal(backs.entries[0].image_path,path.join(dir,'back.png'));assert.equal(backs.entries[0].quantity,3);
});
test('multi-card selections include explicitly chosen sideboard cards and support deck quantities or one each',t=>{
 const {store,deck,a,b}=setup(t);assert.equal(printEntries(store,deck,{card_ids:[a.id,b.id],include_sideboard:false}).entries.reduce((n,c)=>n+c.quantity,0),10);assert.equal(printEntries(store,deck,{card_ids:[a.id,b.id],quantities:false}).entries.reduce((n,c)=>n+c.quantity,0),2);assert.deepEqual(printEntries(store,deck,{}).missing,['Missing card']);
});
test('printing validates scope, card ownership, versions, copy limits and artwork-set boundaries',t=>{
 const {store,deck,a,old}=setup(t),foreign=store.createDeck({name:'Other'},[{name:'Other card',quantity:1}]);for(const settings of [{card_ids:[]},{card_ids:[foreign.cards[0].id]},{card_ids:[a.id,a.id]},{card_ids:[a.id],copies:0},{card_ids:[a.id],copies:1.5},{card_ids:[a.id],copies:1000},{card_ids:[a.id],version_id:'wrong'},{version_id:old},{art_set_id:'wrong'}])assert.throws(()=>printEntries(store,deck,settings));store.artSets.create(deck.id,{name:'Fresh',mode:'fresh'});assert.throws(()=>printEntries(store,store.deck(deck.id),{card_ids:[a.id],version_id:old}),/artwork set/);
});
test('PDF page ranges select sorted, unique pages and validate against duplex and calibration page totals',()=>{
 assert.deepEqual(printPageRange('3, 1-2, 2',4),[1,2,3]);assert.equal(printPageRange('',5),null);for(const range of ['0','5','2-1','1,,2','abc','1.5'])assert.throws(()=>printPageRange(range,4));const plan=planPrint({face_mode:'duplex',calibration:true,page_range:'2, 5'},10);assert.equal(plan.total_pages,5);assert.equal(plan.output_pages,2);assert.deepEqual(plan.selected_pages,[2,5]);
});
test('print packaging defaults to a combined PDF and validates separate-page exports',()=>{
 assert.equal(planPrint({},10).packaging,'combined');
 assert.equal(planPrint({packaging:'per_page'},10).packaging,'per_page');
 for(const packaging of ['zip',true,''])assert.throws(()=>planPrint({packaging},10),/combined PDF/);
});

test('separate faces count each printed piece and retain page ranges and quantities',t=>{
 const {store,deck,a,old,b}=setup(t);
 const settings={card_ids:[a.id],version_id:old,copies:5,face_mode:'separate',calibration:true,page_range:'2,3'};
 const resolved=printEntries(store,deck,settings),count=printCount(resolved.entries,settings),plan=planPrint(settings,count);
 assert.equal(resolved.entries.length,1);assert.equal(resolved.entries[0].quantity,5);
 assert.equal(count,10);assert.equal(plan.pages,2);assert.equal(plan.total_pages,3);assert.deepEqual(plan.selected_pages,[2,3]);
 assert.equal(printCount(resolved.entries,{face_mode:'duplex'}),5);
 const mixed=[...resolved.entries,...printEntries(store,deck,{card_ids:[b.id],copies:2}).entries];
 assert.equal(printCount(mixed,settings),12);
 assert.equal(planPrint({face_mode:'separate'},1998).count,1998);
 assert.throws(()=>planPrint({face_mode:'separate'},2001));
 assert.equal(store.deck(deck.id).cards.find(c=>c.id===a.id).quantity,8);
});

test('guided Print & Cut includes all 14 Elves cards and tokens while Commander counts only four',async t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'guided-print-tokens-'));
 const store=new Store(dir);
 t.after(()=>{store.close();fs.rmSync(dir,{recursive:true,force:true});});
 const token=(name,quantity,type_line)=>({name,quantity,section:'tokens',
  token_spec:{name,type_line,power:'1',toughness:'1'}});
 const initial=store.createDeck({name:'Token print regression'},[
  {name:'Galadhrim Brigade',quantity:4,section:'main'},
  token('Elf Warrior',4,'Token Creature — Elf Warrior'),
  token('Shapeshifter',4,'Token Creature — Shapeshifter'),
  {name:'Mutavault',quantity:1,section:'tokens',printing:{set:'mor',collector_number:'148'}},
  token('Beast',1,'Token Creature — Beast'),
 ]);
 for(const card of initial.cards)store.addVersion(card.id,{image_path:path.join(dir,card.id+'.png'),summary:{name:card.name}});
 const deck=store.deck(initial.id);
 const analysis=analyzeDeck(deck.cards);
 assert.equal(analysis.total,4);
 assert.equal(analysis.tokens,10);
 assert.equal(deck.cards.length,5);
 assert.equal(printCount(printEntries(store,deck).entries),14);
 assert.equal(printCount(printEntries(store,deck,{include_tokens:false}).entries),4);
 assert.match(exportDecklist(deck.cards),/Tokens[\s\S]*4 Elf Warrior/);
 const batchId='e31adf8a-0e4b-4d48-b90b-ac87afa96541';
 const production=new Production(store);
 const result=await prepareGuidedSheet(async(endpoint,{body})=>{
  if(endpoint==='/api/production/preferences')return {queue:'Epson ET-2900',printerDriver:'Fixture Epson',productionMaterial:'koala-260'};
  assert.equal(endpoint,'/api/decks/'+deck.id+'/print.pdf');
  const resolved=printEntries(store,deck,body);
  assert.deepEqual(resolved.missing,[]);
  assert.deepEqual(Object.fromEntries(resolved.entries.map(({name,quantity})=>[name,quantity])),
   {'Galadhrim Brigade':4,'Elf Warrior':4,Shapeshifter:4,Mutavault:1,Beast:1});
  const plan=planCut(body,resolved.entries,[]);
  assert.equal(plan.count,14);
  assert.equal(plan.capacity,7);
  assert.deepEqual(plan.pages.map(page=>page.cards.length),[7,7]);
  assert.deepEqual(plan.pages[0].marks,plan.pages[1].marks);
  const order=artworkOrder(plan);
  for(const sheet of plan.sheets){
   const job=makeWidePopOutJob(plan,sheet.number,'1'.repeat(32),{order});
   assert.equal(job.paths.length,7);
  }
  production.register(batchId,deck.name,{...resolved.print_scope,artworkTrial:true,artworkProduction:true,popOutOrder:order},plan,'0'.repeat(64));
  assert.deepEqual(production.detail(batchId).sheets.map(sheet=>[sheet.number,sheet.front,sheet.state]),
   [[1,1,'export-ready'],[2,2,'export-ready']]);
  return {batch_id:batchId};
 },{deckId:deck.id});
 assert.equal(result,batchId);
 const treasure=store.addCard(deck.id,token('Treasure',1,'Token Artifact — Treasure'));
 store.addVersion(treasure,{image_path:path.join(dir,treasure+'.png'),summary:{name:'Treasure'}});
 const expanded=store.deck(deck.id);
 assert.equal(analyzeDeck(expanded.cards).total,4);
 assert.equal(printCount(printEntries(store,expanded).entries),15);
});
