import {BorderFinish} from './borders.mjs';
import {CardQuality} from './card-quality.mjs';
import {Reconstruction} from './reconstruction.mjs';
import {PrintStudio} from './print-studio.mjs';
import {PrintHistory} from './print-history.mjs';
import {OfficialPrintings} from './official-printings.mjs';
import {imageProviderStatus} from './image-providers.mjs';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomBytes } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { Store, id } from './store.mjs';
import { JobQueue, inside, codexStatus } from './runner.mjs';
import { parseDecklist, exportDecklist } from './decklist.mjs';
import {MetadataLookup} from './metadata.mjs';
import {planPrint,printEntries,printCount} from './printing.mjs';
import {planCut,fingerprint,simulationJob,checkPopOutSheetPaths,makePopOutSpecimenJob,makeWidePopOutJob,artworkOrder,KOALA_260_REVISION} from './print-cut.mjs';
import {Production,artifactHash,requireLocalProduction} from './production.mjs';
import {makeNativeJob,windowsPortrait} from './portrait4.mjs';
import {isMatless,MATLESS_PROTOCOL_PENDING} from './cut-media.mjs';
import {pythonExecutable} from './python-runtime.mjs';
import {windowsPrinters,windowsPrint,windowsPrintPreview,captureWindowsPrinter,windowsPrintJob} from './windows-printers.mjs';
import {ProductionSettings} from './production-settings.mjs';
import {Calibration,isPopOutCalibration} from './calibration.mjs';
import {WIDE_POP_OUT_PROFILE,savedPopOutOrder,artworkBridgeRows} from './portrait4-popout.mjs';
import {SpoolJobs} from './spool-jobs.mjs';
import {ArtworkLibrary} from './artwork-library.mjs';import {ART_UPLOAD_BODY_LIMIT} from './uploaded-art.mjs';
import {ArtStyles} from './art-styles.mjs';
import {FrameStudio,FRAME_LAYOUTS} from './frame-studio.mjs';
import {StudioChat} from './chat.mjs';
import {DeckFramePreview} from './frame-preview.mjs';
import {remoteAccess} from './remote-access.mjs';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const run = promisify(execFile);
const MIME = { '.pdf':'application/pdf','.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.png':'image/png','.jpg':'image/jpeg','.jpeg':'image/jpeg','.webp':'image/webp','.json':'application/json','.zip':'application/zip' };
class HttpError extends Error { constructor(status,message,details){super(message);this.status=status;this.details=details;} }

export function createStudio(options = {}) {
  const access=remoteAccess(options.accessEnvironment||process.env);
  const root = options.root || ROOT;
  const runner={...options.runner,python:options.runner?.python||pythonExecutable(root)};
  const store = options.store || new Store(options.library || process.env.CARD_STUDIO_LIBRARY || path.join(root,'library'),{recover:false});
  const legacyRoot=options.legacyRoot??process.env.CARD_STUDIO_LEGACY_ROOT;
  const legacyAssets=legacyRoot&&path.isAbsolute(legacyRoot)?
    ['art','assets','data','decks','output','vendor'].map(folder=>path.join(legacyRoot,folder)):[];
  const isAssetPath=filename=>inside(root,filename)||inside(store.directory,filename)||legacyAssets.some(folder=>inside(folder,filename));
  if(options.seed !== false&&process.env.CARD_STUDIO_SEED!=='0')store.seed(root);
  const queue = new JobQueue(store,root,runner);
  const token = randomBytes(32).toString('hex');
  const status = options.status || codexStatus(options.runner?.binary);
  const clients = new Set();
  let official;
  const notify = () => { official?.schedule(); for(const client of clients){if(client.writableEnded||client.destroyed){clients.delete(client);continue;}try{client.write('event: change\ndata: {}\n\n');}catch{clients.delete(client);}} };
  queue.listeners.add(notify);
  const metadata=new MetadataLookup(store,{fetcher:options.metadataFetcher,notify});
  const frames=new FrameStudio(store,root,queue,notify,runner);
  queue.frameSnapshot=setId=>frames.snapshot(setId);
  const artStyles=new ArtStyles(store,root,queue,notify,runner);queue.styleSnapshot=(deck,directory,previous)=>artStyles.resolveDeck(deck,directory,previous);
  official=new OfficialPrintings(store,{fetcher:options.officialFetcher,notify,python:runner.python});
  store.artSets.externalBusy=deckId=>[...official.locks].some(cardId=>store.get('SELECT deck_id FROM cards WHERE id=?',cardId)?.deck_id===deckId)?'Wait for this deck’s artwork download to finish before switching artwork sets.':'';
  const artworkLibrary=new ArtworkLibrary(store,root,queue,frames,artStyles,notify);
  const borders=new BorderFinish(store,root,{python:runner.python});
  const quality=new CardQuality(store,root,{notify,python:runner.python});
  const reconstruction=new Reconstruction(store,official,root,{notify,python:runner.python});
  official.reconstruction=reconstruction;
  const printing=new PrintStudio(store,official,borders);
  const printHistory=new PrintHistory(store,borders);
  const nativeCutter=options.nativeCutter??windowsPortrait(root);
  const preferences=new ProductionSettings(store);
  const production=new Production(store,nativeCutter,preferences);
  const listPrinters=options.listPrinters??windowsPrinters;
  const spool=new SpoolJobs(store,preferences,listPrinters,options.submitPrint??((config,source,page)=>windowsPrint(root,config,source,page)),
    config=>windowsPrintJob(root,config));
  const calibration=new Calibration(store,production,preferences,async(input,output)=>{
    const {stdout}=await run(runner.python,[path.join(root,'studio/print_deck.py'),input,output],{timeout:30000,maxBuffer:1000000});
    return JSON.parse(stdout).pages;
  });
  const checkedCutFiles=new Map();
  const printPreviews=new Map();
  const publicMode=Boolean((options.accessEnvironment||process.env).CARD_STUDIO_PUBLIC_URL);
  const framePreview=new DeckFramePreview(store,root,frames,borders,{python:runner.python});
  const chat=new StudioChat(store,root,{queue,frames,artStyles},notify,runner);
  const send = (res,status,data) => { res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'});res.end(JSON.stringify(data)); };
  function file(res,filename,attachment,member=null,range=null) {
    if(!fs.existsSync(filename) || !fs.statSync(filename).isFile())throw new HttpError(404,'File not found.');
    const length=member?member.size:fs.statSync(filename).size,offset=member?.offset||0;let first=0,last=length-1;
    if(range){
      const match=range.match(/^bytes=(\d*)-(\d*)$/);
      if(match&&(match[1]||match[2])){
        if(match[1]){first=Number(match[1]);last=match[2]?Math.min(Number(match[2]),last):last;}
        else {first=Math.max(0,length-Number(match[2]));if(Number(match[2])===0)first=length;}
      }else first=length;
      if(!Number.isSafeInteger(first)||!Number.isSafeInteger(last)||first<0||first>=length||last<first){res.writeHead(416,{'Content-Range':`bytes */${length}`});return res.end();}
    }
    res.writeHead(range?206:200,{'Content-Type':member?'application/pdf':MIME[path.extname(filename)] || 'application/octet-stream','Content-Length':last-first+1,
      ...(range!==null?{'Accept-Ranges':'bytes'}:{}),...(range?{'Content-Range':`bytes ${first}-${last}/${length}`}:{ }),
      ...(attachment ? {'Content-Disposition':`attachment; filename="${attachment.replace(/[^a-zA-Z0-9._-]/g,'-')}"`} : {}), 'Cache-Control':'private, max-age=60'});
    if(!length)return res.end();
    const stream=fs.createReadStream(filename,{start:offset+first,end:offset+last});
    stream.on('error',()=>res.destroy());res.on('close',()=>stream.destroy());stream.pipe(res);
  }
  function printDownloadInfo(exportId,saved){
    const base='/api/print-exports/'+exportId,split=saved.plan?.packaging==='per_page';
    return {download_url:base,pages_url:base+'/view',filename:saved.download_name||saved.deck_name+(split?'-print-pages.zip':'-print.pdf'),
      pages:(saved.pages||[]).map(page=>({number:page.number,name:page.name,size:page.size,view_url:base+'/pages/'+page.number+'?view=1',download_url:base+'/pages/'+page.number}))};
  }
  async function savedPrintExport(exportId){
    if(!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(exportId))throw new HttpError(404,'Print export not found.');
    exportId=calibration.artifactForRun(exportId);
    const directory=path.join(store.directory,'exports'),input=path.join(directory,exportId+'.json');
    if(!fs.existsSync(input))throw new HttpError(404,'Print export not found.');
    const saved=JSON.parse(fs.readFileSync(input,'utf8')),filename=path.join(directory,exportId+(saved.plan?.packaging==='per_page'?'.zip':'.pdf'));
    if(!fs.existsSync(filename))throw new HttpError(404,'Print export not found.');
    if(saved.plan?.packaging==='per_page'&&!Array.isArray(saved.pages)){
      const {stdout}=await run(runner.python,[path.join(root,'studio/print_deck.py'),'--list-pages',filename],{timeout:30000,maxBuffer:1000000});
      saved.pages=JSON.parse(stdout);fs.writeFileSync(input,JSON.stringify(saved));
    }
    return {saved,filename};
  }
  async function checkedCutExport(exportId,original){
    const {saved,filename}=original,batch=production.batch(exportId);
    if(fingerprint({plan:saved.plan,archivePages:saved.pages??null})!==batch.layout_hash)
      throw new HttpError(409,'Stored cut geometry or page index has changed.');
    const stat=fs.statSync(filename);
    const stamp=`${stat.size}:${stat.mtimeMs}:${stat.ctimeMs}:${batch.artifact_hash}`;
    if(checkedCutFiles.get(exportId)!==stamp){
      if(await artifactHash(filename)!==batch.artifact_hash)throw new HttpError(409,'The original print file has changed.');
      if(checkedCutFiles.size>=60)checkedCutFiles.delete(checkedCutFiles.keys().next().value);
      checkedCutFiles.set(exportId,stamp);
    }
    return original;
  }
  async function cachedPrintInfo(record){
    if(!record)return null;
    const {saved}=await savedPrintExport(record.export_id);
    return {...printDownloadInfo(record.export_id,saved),completed_at:record.completed_at,reused:true};
  }
  function savedArtworkTrial(batchId,plan){
    const scope=JSON.parse(production.batch(batchId).scope);
    return plan.artwork_trial===true&&scope.artworkTrial===true&&scope.popOutOrder===artworkOrder(plan);
  }
  function savedArtworkProduction(batchId,plan){
    return plan.artwork_production===true&&savedArtworkTrial(batchId,plan)&&
      JSON.parse(production.batch(batchId).scope).artworkProduction===true;
  }
  function frontPrintStatus(batchId,sheet){
    const job=spool.latest(batchId,sheet.front);
    if(job&&sheet.state==='reprinted'&&job.created<=sheet.changed_at)return 'reprint-requested';
    return job?.status??null;
  }
  async function printPreview(settings,resolved){
    if(settings.production_mode==='cut'){
      const plan=planCut(settings,resolved.entries,production.validations(),{allowAlternative:true});
      return {...plan,missing:resolved.missing,batches:production.list(resolved.print_scope)};
    }
    const plan=planPrint(settings,printCount(resolved.entries,settings));
    return {...plan,missing:resolved.missing,saved_export:await cachedPrintInfo(printHistory.match(resolved,settings,plan))};
  }
  function selectArtworkFronts(settings){
    if(settings.production_mode==='cut'&&settings.cut_artwork_trial===true)return {...settings,face_mode:'fronts'};
    return settings;
  }
  async function printHistoryResponse(settings,resolved,label,resolve){
    printHistory.adoptLegacy(resolved.print_scope,label,settings,resolve,planPrint);
    const last=printHistory.latest(resolved.print_scope);
    if(!last)return {settings:null,saved_export:null};
    const effective={...settings,...last.settings},current=resolve(effective),plan=planPrint(effective,printCount(current.entries,effective));
    const cached=printHistory.match(current,effective,plan);
    return {settings:last.settings,saved_export:await cachedPrintInfo(cached),changed:!cached};
  }
  async function body(req,limit=1000000) {
    if(!String(req.headers['content-type'] || '').startsWith('application/json'))throw new HttpError(415,'Send JSON data.');
    const chunks=[];let size=0;for await(const part of req){const chunk=Buffer.isBuffer(part)?part:Buffer.from(part);size+=chunk.length;if(size>limit)throw new HttpError(413,'Request is too large.');chunks.push(chunk);}const value=Buffer.concat(chunks).toString('utf8');
    try {const data=JSON.parse(value || '{}');if(!data || Array.isArray(data) || typeof data!=='object')throw new Error();return data;}catch{throw new HttpError(400,'Invalid JSON request.');}
  }
  function parsed(text) { const result=parseDecklist(text);if(result.errors.length)throw new HttpError(400,'Some decklist lines could not be imported.',result.errors);return result.cards; }
  function getDeck(deckId) { const deck=store.deck(deckId);if(!deck)throw new HttpError(404,'Deck not found.');return deck; }
  function getCard(cardId) { const card=store.get('SELECT * FROM cards WHERE id=?',cardId);if(!card)throw new HttpError(404,'Card not found.');return card; }
  async function printPDF(res,settings,resolved,label,{finished=false}={}){
    const {missing,title}=resolved;let entries=resolved.entries;
    const cut=settings.production_mode==='cut';
    const plan=cut?planCut(settings,entries,production.validations()):planPrint(settings,printCount(entries,settings));
    if(cut&&settings.cut_preview_signature&&settings.cut_preview_signature!==plan.signature)
      throw new HttpError(409,'The layout changed. Review the new preview before preparing sheets.');
    const picked=cut?new Set(plan.selected_pages??plan.pages.map(p=>p.number)):null;
    const proofOnly=cut&&picked.size>0&&plan.pages.filter(p=>picked.has(p.number)).every(p=>p.proof);
    if(!proofOnly&&missing.length&&!settings.skip_missing)throw new HttpError(400,'Generate the missing cards or enable “Skip cards without images”.',missing.map(message=>({line:0,message})));
    if(!proofOnly&&!entries.length)throw new HttpError(400,'No card images are selected to print.');
    for(const entry of entries)for(const filename of [entry.image_path,entry.back_path].filter(Boolean))if(!isAssetPath(filename))throw new HttpError(400,'A card image is outside the library.');
    if(cut&&!plan.validation&&!plan.artwork_production){
      if(plan.sheets.filter(s=>picked.has(s.front)||picked.has(s.back)).length>3)
        throw new HttpError(400,'For an unvalidated layout, choose PDF pages for up to three physical trial sheets per export.');
    }
    const cached=cut?null:printHistory.match(resolved,settings,plan);
    if(cached){
      const {saved,filename}=await savedPrintExport(cached.export_id);
      if(settings.download_mode==='link')return send(res,200,await cachedPrintInfo(cached));
      return file(res,filename,printDownloadInfo(cached.export_id,saved).filename);
    }
    const sourceFingerprint=printHistory.fingerprint(resolved,plan);
    if(!finished)entries=await borders.entries(entries);
    const directory=path.join(store.directory,'exports');fs.mkdirSync(directory,{recursive:true});const exportId=id();
    const split=plan.packaging==='per_page',extension=split?'.zip':'.pdf';
    const input=path.join(directory,exportId+'.json'),output=path.join(directory,exportId+extension);
    const downloadName=title+(cut?'-print-cut-'+exportId.slice(0,8):split?'-print-pages':'-print')+extension;
    const saved={deck_name:label,download_name:downloadName,print_scope:resolved.print_scope,settings,entries,plan};
    if(plan.artwork_production&&plan.sheets.length>1)saved.sheet_label=exportId.slice(0,8);
    const temporary=cut?path.join(directory,exportId+'.pending.json'):input;
    try{
      fs.writeFileSync(temporary,JSON.stringify(saved));
      const {stdout}=await run(runner.python,[path.join(root,'studio/print_deck.py'),temporary,output],{timeout:180000,maxBuffer:1000000});
      const render=split||plan.artwork_trial?JSON.parse(stdout):null;
      if(split)saved.pages=render.pages;
      if(cut){
        if(sourceFingerprint!==printHistory.fingerprint(resolved,plan))throw new HttpError(409,'A print input changed while the PDF was being rendered. Export again.');
        saved.input_fingerprint=sourceFingerprint;saved.artifact_hash=await artifactHash(output);
        if(plan.artwork_trial)saved.artwork=render.artwork;
        fs.writeFileSync(temporary,JSON.stringify(saved));fs.renameSync(temporary,input);
        const scope=plan.artwork_trial?{...resolved.print_scope,artworkTrial:true,popOutOrder:artworkOrder(plan),
          ...(plan.artwork_production?{artworkProduction:true}:{})}:resolved.print_scope;
        production.register(exportId,label,scope,plan,saved.artifact_hash,saved.pages??null);
      }else{
        if(split)fs.writeFileSync(input,JSON.stringify(saved));
        printHistory.remember(resolved,settings,plan,exportId,sourceFingerprint);
      }
    }catch(error){
      if(cut)for(const filename of [temporary,input,output])fs.rmSync(filename,{force:true});
      throw error;
    }
    if(settings.download_mode==='link')return send(res,200,{...printDownloadInfo(exportId,saved),...(cut?{batch_id:exportId}:{})});
    return file(res,output,downloadName);
  }
  function saveCutValidation(settings,resolved){
    const plan=planCut(settings,resolved.entries,production.validations());
    if(settings.signature!==plan.signature)throw new HttpError(409,'Review the updated layout before recording physical validation.');
    return production.saveValidation(plan,settings.evidence??{});
  }
  const server = http.createServer(async(req,res)=>{
    try {
      const origin=access.origin(req.headers.host,server.address()?.port||4317);
      if(!origin)throw new HttpError(403,'This app only accepts its configured address.');
      const client=String(req.headers['cf-connecting-ip']||req.socket?.remoteAddress||'local').slice(0,80);
      const authentication=access.attempt(req.headers.authorization,client);
      if(authentication.retryAfter){
        res.writeHead(429,{'Retry-After':String(authentication.retryAfter),'Cache-Control':'no-store'});
        return res.end('Too many failed sign-in attempts. Try again later.');
      }
      if(!authentication.authorized){
        res.writeHead(401,{'WWW-Authenticate':'Basic realm="Card Studio", charset="UTF-8"','Cache-Control':'no-store'});
        return res.end('Sign in to Card Studio.');
      }
      res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('X-Frame-Options','DENY');res.setHeader('Referrer-Policy','same-origin');
      res.setHeader('Content-Security-Policy',"default-src 'self'; img-src 'self' blob:; script-src 'self'; style-src 'self'; connect-src 'self'; frame-ancestors 'none'");
      const url=new URL(req.url,origin), parts=url.pathname.split('/').filter(Boolean);
      if(parts[0]==='api'&&parts[1]==='print-exports'&&req.method==='GET'){
        if(![3,4,5].includes(parts.length))throw new HttpError(404,'Print export not found.');
        const {saved,filename}=await savedPrintExport(parts[2]),info=printDownloadInfo(parts[2],saved);
        if(saved.plan?.mode==='cut')await checkedCutExport(parts[2],{saved,filename});
        if(parts.length===3)return file(res,filename,saved.plan?.mode==='cut'&&saved.plan.packaging==='combined'&&url.searchParams.get('view')==='1'?null:info.filename,null,req.headers.range||'');
        if(parts[3]==='pages'&&parts.length===4)return send(res,200,info);
        if(parts[3]==='pages'&&parts.length===5){
          const page=saved.pages?.find(page=>String(page.number)===parts[4]);
          if(!page)throw new HttpError(404,'Print page not found.');
          if(url.searchParams.get('preview')==='1'){
            if(publicMode||!saved.plan?.artwork_production)throw new HttpError(404,'Print preview is unavailable.');
            const key=parts[2]+':'+page.number+':'+saved.artifact_hash;
            if(!printPreviews.has(key)){
              if(printPreviews.size>=8)printPreviews.delete(printPreviews.keys().next().value);
              const previewOptions={width:saved.plan.width,height:saved.plan.height};
              printPreviews.set(key,windowsPrintPreview(root,previewOptions,filename,page).catch(()=>{
                printPreviews.delete(key);
                throw new HttpError(503,'Preview could not be drawn. Open the printable PDF.');
              }));
            }
            const preview=await printPreviews.get(key);
            res.writeHead(200,{'Content-Type':'image/png','Content-Length':preview.length,'Cache-Control':'private, max-age=600'});
            return res.end(preview);
          }
          return file(res,filename,url.searchParams.get('view')==='1'?null:page.name,page,req.headers.range||'');
        }
        if(parts[3]==='view'&&parts.length===4){
          const esc=value=>String(value).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
          res.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store'});
          return res.end(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Print pages · ${esc(saved.deck_name)}</title><link rel="stylesheet" href="/style.css"></head><body><main class="print-export-page"><h1>${esc(saved.deck_name)}</h1><p>Open a sheet, then press Ctrl+P to print. Choose Actual size / 100% and disable Fit to page. Download a sheet to use another PDF reader.</p><ol class="print-page-links">${info.pages.map(page=>`<li><span>${esc(page.name)} · ${(page.size/1024**2).toFixed(1)} MB</span><a href="${page.view_url}" target="_blank" rel="noopener">Open &amp; print</a><a href="${page.download_url}" download="${esc(page.name)}">Download</a></li>`).join('')}</ol><p><a href="${info.download_url}">Download all print files</a></p><p>For automatic duplex printing, export one combined PDF. Individual front and back files require manual pairing.</p></main></body></html>`);
        }
        throw new HttpError(404,'Print export not found.');
      }
      if(!['GET','HEAD'].includes(req.method)) {
        if(req.headers['x-studio-token']!==token || (req.headers.origin && req.headers.origin!==url.origin))throw new HttpError(403,'Refresh the app before making changes.');
      }
      if(parts[0]==='api'&&parts[1]==='calibration'){
        const [,,action,artifact,pageNumber]=parts;
        if(action==='pdf'&&parts.length===5&&req.method==='GET'&&!publicMode){
          const row=calibration.row(artifact),original=await savedPrintExport(artifact);
          if(await artifactHash(original.filename)!==row.artifact_hash)throw new HttpError(409,'The calibration artifact changed.');
          const page=original.saved.pages.find(p=>String(p.number)===pageNumber);
          if(!page)throw new HttpError(404,'Calibration page is unavailable.');
          return file(res,original.filename,url.searchParams.has('download')?page.name:null,page,req.headers.range||'');
        }
        if(req.method!=='POST')throw new HttpError(404,'Calibration action not found.');
        requireLocalProduction(req,url.origin,publicMode);
        const request=await body(req,16000);
        if(action==='history'&&parts.length===3)return send(res,200,calibration.history());
        if(action==='prepare'&&parts.length===3)return send(res,200,await calibration.prepare(request));
        if(action==='open'&&parts.length===4)return send(res,200,calibration.result(artifact));
        if(action==='measure'&&parts.length===4)return send(res,200,calibration.record(artifact,request));
        if(action==='archive'&&parts.length===4)return send(res,200,calibration.archive(artifact));
        if(action==='test'&&parts.length===4){
          const record=calibration.row(artifact),{saved,filename}=await savedPrintExport(artifact);
          const supervised=isPopOutCalibration(record.kind)&&saved.plan.diagnostic===record.kind;
          if(isMatless(saved.plan)&&!supervised)throw new HttpError(409,MATLESS_PROTOCOL_PENDING);
          if(!saved.plan.sheets.length||(!supervised&&!saved.plan.settings.native))throw new HttpError(409,'Prepare a cutter test with the authorized Portrait 4.');
          if(await artifactHash(filename)!==record.artifact_hash)throw new HttpError(409,'The calibration artifact changed.');
          const order=request.popOutOrder??(request.reversePopOut===true?'reverse':'forward');
          return send(res,200,{batch_id:calibration.run(artifact,saved,request.newAttempt===true,order)});
        }
        if(action==='qualify'&&parts.length===4){
          const row=calibration.row(artifact),{saved,filename}=await savedPrintExport(artifact);
          if(isMatless(saved.plan))throw new HttpError(409,MATLESS_PROTOCOL_PENDING);
          if(!['single','layout','maximum'].includes(row.kind)||saved.plan.count!==saved.plan.capacity||
            !saved.plan.settings.native||await artifactHash(filename)!==row.artifact_hash)
            throw new HttpError(409,'Qualification requires a complete immutable native cutter test sheet.');
          return send(res,200,production.saveValidation(saved.plan,request,{guided:true}));
        }
        if(action==='print'&&parts.length===5){
          if(request.confirm!==true)throw new HttpError(409,'Confirm that the printer is loaded with the calibration sheet.');
          const row=calibration.row(artifact),original=await savedPrintExport(artifact);
          if(await artifactHash(original.filename)!==row.artifact_hash)throw new HttpError(409,'The calibration artifact changed.');
          const {saved,filename}=original,page=Number(pageNumber);
          return send(res,200,await spool.print(artifact,page,{plan:saved.plan,filename,
            member:saved.pages.find(p=>p.number===page),confirmRetry:request.confirmRetry}));
        }
        throw new HttpError(404,'Calibration action not found.');
      }
      if(parts[0]==='api'&&parts[1]==='production'){
        const [,,action,batchId,sheetNumber]=parts;
        if(req.method==='POST')requireLocalProduction(req,url.origin,publicMode);
        if(parts.length===3&&req.method==='POST'&&['preferences','preferences-save','preferences-import','trust','blade-test','blade-observed','hardware','capture-driver','diagnostics'].includes(action)){
          const request=await body(req,80000);
          if(action==='preferences')return send(res,200,{...preferences.read(),artworkBridges:{
            'koala-260':artworkBridgeRows(artworkOrder({artwork_production:true,material_profile:{id:'koala-260',revision:KOALA_260_REVISION}})),
            'koala-matless':artworkBridgeRows('reverse')}});
          if(action==='preferences-save')return send(res,200,preferences.update(request));
          if(action==='preferences-import')return send(res,200,preferences.migrate(request));
          if(action==='trust')return send(res,200,production.trustCutter(request));
          if(action==='blade-test')return send(res,200,await production.testBlade(request));
          if(action==='blade-observed')return send(res,200,production.recordBlade(request));
          if(action==='diagnostics'){
            const saved=preferences.read(),firmware=saved.cutter?.firmware,device=saved.cutter?.id?.slice(0,8);
            return send(res,200,{version:saved.version,platform:process.platform,firmware,device,
              cutter:production.activeNative?'busy':production.lastProbe?.status??'unchecked',
              printDriver:saved.printerDriver,bladeBenchChecked:saved.cutter?.bladeChecked===true,
              native:store.all('SELECT firmware,protocol,mode,path_count,status,changed_at FROM cut_native_jobs ORDER BY id DESC LIMIT 35'),
              events:store.all("SELECT event,time FROM cut_events WHERE event LIKE 'native-%' ORDER BY event_id DESC LIMIT 40"),
              printing:store.all('SELECT status,page,created FROM cut_print_jobs ORDER BY rowid DESC LIMIT 25')});
          }
          if(action==='capture-driver'){
            const native=preferences.read(),queue=(await listPrinters()).find(q=>q.name===native.queue&&q.driver===native.printerDriver);
            if(!queue||request.confirm!==true||!Object.hasOwn(native.materials,request.material))
              throw new HttpError(409,'Choose a material and verify the saved printer before capturing its driver settings.');
            return send(res,200,preferences.saveDriverPreset(request.material,queue,await captureWindowsPrinter(root,queue.name)));
          }
          const [printers,cutter]=await Promise.allSettled([listPrinters(),nativeCutter.discover()]);
          const queues=printers.value??[],devices=cutter.value?.devices??[];
          let saved=preferences.read();
          if(!saved.queue&&!saved.unreadable){
            const expected=queues.filter(q=>/ET[- ]?2900/i.test(q.name+' '+q.driver));
            if(expected.length===1)saved=preferences.setPrinter(expected[0]);
          }
          if(request.queue!==undefined){
            const selected=queues.find(q=>q.name===request.queue);
            if(!selected)throw new HttpError(409,'The selected Windows print queue is unavailable.');
            saved=preferences.setPrinter(selected,request.confirmDriver===true);
          }
          return send(res,200,{saved,printers:queues,devices,printError:printers.reason?.message,cutterError:cutter.reason?.message,
            nativeStatus:production.activeNative?'busy':production.lastProbe?.status??null});
        }
        if(action==='printers'&&parts.length===3&&req.method==='POST'){
          await body(req);
          return send(res,200,{printers:await listPrinters()});
        }
        if(action==='devices'&&parts.length===3&&req.method==='POST'){
          await body(req);
          return send(res,200,await nativeCutter.discover());
        }
        if(action==='popout-devices'&&parts.length===3&&req.method==='POST'){
          await body(req);
          return send(res,200,{devices:await nativeCutter.discoverPopOut()});
        }
        if(['probe','popout-probe'].includes(action)&&parts.length===3&&req.method==='POST'){
          const {device}=await body(req);
          return send(res,200,await production.probe(device,{popOut:action==='popout-probe'}));
        }
        if(action==='bench'&&parts.length===3&&req.method==='POST'){
          return send(res,200,production.enableBench(await body(req)));
        }
        if(action==='popout-bench'&&parts.length===3&&req.method==='POST')
          return send(res,200,production.enablePopOutBench(await body(req)));
        if(action==='artwork-batches'&&parts.length===3&&req.method==='POST'){
          await body(req);
          return send(res,200,production.listArtwork());
        }
        if(action==='artwork-hardware'&&parts.length===3&&req.method==='POST'){
          const {checkEmpty}=await body(req),configured=preferences.read();
          const [printerResult,deviceResult]=await Promise.allSettled([listPrinters(),nativeCutter.discoverPopOut?.()]);
          const printers=(printerResult.value??[]).filter(q=>/ET[- ]?2900/i.test(q.name+' '+q.driver));
          const devices=deviceResult.value??[];
          const printer=configured.queue?printers.find(q=>q.name===configured.queue&&q.driver===configured.printerDriver):
            printers.length===1?printers[0]:null;
          let cutter=devices.length===1?'connected':devices.length?'multiple':'disconnected';
          const device=devices.length===1?devices[0].id:null;
          if(production.activeNative)cutter='busy';
          else if(device&&production.popOutBench?.device===device)cutter='ready';
          else if(checkEmpty===true&&device&&!production.probeAbort){
            try{
              const response=await production.probe(device,{popOut:true});
              if(response.firmware!=='Portrait 4 V1.05')cutter='firmware';
              else if(response.status==='unloaded'){
                production.enablePopOutBench({device,confirm:true});
                cutter='ready';
              }else cutter=response.status==='moving'?'busy':'unload';
            }catch{cutter='connection-error';}
          }
          return send(res,200,{printer:printer?.name??'',printerStatus:printer?.status??'',cutter});
        }
        if(action==='artwork-printer'&&parts.length===3&&req.method==='POST'){
          const {confirm,batch}=await body(req);
          if(confirm!==true)throw new HttpError(400,'Confirm that you want to save the Epson choices in Card Studio.');
          const {saved}=await checkedCutExport(batch,await savedPrintExport(batch));
          if(!savedArtworkProduction(batch,saved.plan))throw new HttpError(409,'Open a Print & Cut production job.');
          const before=preferences.read(),queue=(await listPrinters()).find(q=>q.name===saved.plan.profile.printer&&
            /ET[- ]?2900/i.test(q.name+' '+q.driver));
          if(!queue||before.queue&&before.queue!==queue.name)
            throw new HttpError(409,'The Epson for this job is unavailable. Check the saved printer in Settings.');
          const data=await captureWindowsPrinter(root,queue.name,{prompt:true});
          if(!data)return send(res,200,{saved:false});
          if(preferences.read().revision!==before.revision)
            throw new HttpError(409,'Printer settings changed while the dialog was open. Open the Epson setup again.');
          if(before.queue!==queue.name||before.printerDriver!==queue.driver)
            preferences.setPrinter(queue,before.printerConfirmed);
          preferences.saveDriverPreset('koala-matless',queue,data);
          return send(res,200,{saved:true});
        }
        if(action==='remove-artwork-history'&&parts.length===4&&req.method==='POST'){
          const request=await body(req);
          if(request.confirm!==true||spool.active)throw new HttpError(409,'Confirm removal when print submission is idle.');
          return send(res,200,production.removeArtworkHistory(batchId));
        }
        if(action==='batch'&&parts.length===4&&req.method==='GET'){
          const batch=production.detail(batchId),{saved}=await checkedCutExport(batchId,await savedPrintExport(batchId));
          const matless=isMatless(saved.plan);
          const nativeConfigured=!matless&&Boolean(saved.plan.settings.native);
          const preferencesNow=preferences.read(),trusted=preferencesNow.cutter;
          const authorized=trusted?.id===saved.plan.profile.cutter&&trusted?.firmware===saved.plan.profile.firmware;
          const calibrationKind=saved.plan.diagnostic??null;
          const artworkTrial=savedArtworkTrial(batchId,saved.plan),artworkProduction=savedArtworkProduction(batchId,saved.plan);
          const popOutSpecimen=artworkTrial||isPopOutCalibration(calibrationKind)&&calibration.artifactForRun(batchId)!==batchId;
          const sheets=batch.sheets.map(s=>({...s,printed_front:artworkProduction?frontPrintStatus(batchId,s):spool.latest(batchId,s.front)?.status??null,printed_back:spool.latest(batchId,s.back)?.status??null,
            cards:saved.plan.pages.find(p=>p.number===s.front)?.cards.map(card=>card.name)??[]}));
          const directPrint=preferencesNow.printerConfirmed&&!publicMode;
          let artworkPrinter='';
          if(artworkTrial&&!publicMode&&(artworkProduction||directPrint)&&saved.plan.profile.printer===preferencesNow.queue&&
            /ET[- ]?2900/i.test(preferencesNow.queue+' '+preferencesNow.printerDriver)){
            let driver;
            try{driver=JSON.parse(saved.plan.profile.printer_settings);}catch{/* Use the PDF if there is no captured preset. */}
            const preset=(saved.plan.material_profile&&driver?.[7])||preferencesNow.materials['koala-matless']?.driverPreset;
            if(Array.isArray(driver)&&driver[0]===preferencesNow.printerDriver&&preset&&
              (driver[7]===preset||artworkProduction&&!driver[7]))
              artworkPrinter=preferencesNow.queue;
          }
          return send(res,200,{...batch,sheets,calibrationKind,matless,artworkTrial,artworkProduction,artworkPrinter,cardCount:saved.plan.count,
            artwork:saved.artwork,artworkBridges:artworkTrial?artworkBridgeRows(batch.popOutOrder):undefined,artworkBleedMm:saved.plan.compensation?.bleed_mm??null,directPrint,...printDownloadInfo(batchId,saved),nativeBench:(batch.nativeBench||authorized)&&!publicMode,
            nativeConfigured,popOutSpecimen,popOutBench:popOutSpecimen&&Boolean(production.popOutBench)&&!publicMode,
            requiresBladeCheck:saved.plan.settings.native?.depth!==undefined&&!trusted?.bladeChecked,
            nativeValidated:nativeConfigured&&production.validations().some(r=>r.native===true&&r.signature===saved.plan.signature)});
        }
        if(action==='artwork-inspection'&&parts.length===5&&req.method==='POST'){
          const request=await body(req,4000),{saved}=await checkedCutExport(batchId,await savedPrintExport(batchId));
          if(!savedArtworkTrial(batchId,saved.plan))throw new HttpError(409,'Open the saved seven-card artwork sheet.');
          return send(res,200,production.recordArtworkInspection(batchId,Number(sheetNumber),request));
        }
        if(['artwork-cut','artwork-retry-registration','artwork-skip'].includes(action)&&parts.length===5&&req.method==='POST'){
          const request=await body(req,4000),{saved}=await checkedCutExport(batchId,await savedPrintExport(batchId));
          if(!savedArtworkProduction(batchId,saved.plan))throw new HttpError(409,'Open the original Print & Cut production job.');
          const number=Number(sheetNumber);
          if(action==='artwork-retry-registration')return send(res,200,production.retryArtworkRegistration(batchId,number,request));
          if(action==='artwork-skip')return send(res,200,production.skipArtworkSheet(batchId,number,request));
          production.sheet(batchId,number);
          if(!production.popOutBench)throw new HttpError(409,'Check the empty Portrait 4 before loading the printed sheet.');
          const devices=await nativeCutter.discoverPopOut();
          if(spool.active)throw new HttpError(409,'Wait for the current print submission before cutting.');
          if(devices.length!==1||devices[0].id!==production.popOutBench.device)
            throw new HttpError(409,'The authorized Portrait 4 is disconnected. Reconnect it and check the empty cutter.');
          const job=makeWidePopOutJob(saved.plan,number,production.popOutBench.device,{order:artworkOrder(saved.plan)});
          const submitted=frontPrintStatus(batchId,production.sheet(batchId,number))==='submitted';
          return send(res,202,production.startArtwork(batchId,number,request,job,{submitted}));
        }
        if(['print','print-status'].includes(action)&&parts.length===5&&req.method==='POST'){
          const request=await body(req),number=Number(sheetNumber),sheet=production.sheet(batchId,number);
          if(request.confirm!==true||!['front','back'].includes(request.side)||!['export-ready','reprinted'].includes(sheet.state))
            throw new HttpError(409,'Confirm printing the current sheet or request an explicit reprint.');
          const page=request.side==='front'?sheet.front:sheet.back;
          const {saved,filename}=await checkedCutExport(batchId,await savedPrintExport(batchId));
          if(action==='print-status')return send(res,200,await spool.status(batchId,page,saved.plan.profile.printer,request.cancel===true));
          if(!['export-ready','reprinted'].includes(production.sheet(batchId,number).state))
            throw new HttpError(409,'The sheet state changed. Check the current sheet before printing.');
          return send(res,200,await spool.print(batchId,page,{plan:saved.plan,filename,member:saved.pages?.find(p=>p.number===page),
            artwork:saved.artwork?.by_page?.[page]??saved.artwork,sheetLabel:saved.sheet_label,confirmRetry:request.confirmRetry}));
        }
        if(action==='paths'&&parts.length===5&&req.method==='GET'){
          const sheet=production.sheet(batchId,Number(sheetNumber));
          const {saved}=await checkedCutExport(batchId,await savedPrintExport(batchId)),plan=saved.plan;
          if(!sheet.front_output)throw new HttpError(409,'The original cutting-side page is unavailable.');
          const geometry=plan.sheets.find(s=>s.number===sheet.number);
          res.writeHead(200,{'Content-Type':'image/svg+xml','Content-Disposition':`attachment; filename="sheet-${sheet.number}-paths.svg"`,'Cache-Control':'no-store'});
          return res.end(`<svg xmlns="http://www.w3.org/2000/svg" width="${plan.width}mm" height="${plan.height}mm" viewBox="0 0 ${plan.width} ${plan.height}"><g fill="none" stroke="black" stroke-width=".1">${geometry.paths.map(commands=>`<path d="${commands.map(items=>items.join(' ')).join(' ')}"/>`).join('')}</g></svg>`);
        }
        if(action==='popout-preflight'&&parts.length===5&&req.method==='POST'){
          await body(req);
          const sheet=production.sheet(batchId,Number(sheetNumber));
          const {saved}=await checkedCutExport(batchId,await savedPrintExport(batchId));
          if(!sheet.front_output)throw new HttpError(409,'The original cutting-side page is unavailable.');
          const artworkTrial=savedArtworkTrial(batchId,saved.plan);
          if(artworkTrial||isPopOutCalibration(saved.plan.diagnostic)){
            const makeJob=artworkTrial||saved.plan.diagnostic===WIDE_POP_OUT_PROFILE.diagnostic?makeWidePopOutJob:makePopOutSpecimenJob;
            const order=savedPopOutOrder(JSON.parse(production.batch(batchId).scope));
            const job=makeJob(saved.plan,sheet.number,'0'.repeat(32),{order});
            return send(res,200,{paths:job.paths.length});
          }
          return send(res,200,checkPopOutSheetPaths(saved.plan,sheet.number));
        }
        if(parts.length===5&&req.method==='POST'&&['sheet','simulate'].includes(action)){
          const request=await body(req),n=Number(sheetNumber);
          let job=null;
          if(action==='simulate'||!['printed','skip'].includes(request.action)){
            const {saved}=await checkedCutExport(batchId,await savedPrintExport(batchId));
            const specimen=savedArtworkTrial(batchId,saved.plan)||isPopOutCalibration(saved.plan.diagnostic)&&calibration.artifactForRun(batchId)!==batchId;
            if(isMatless(saved.plan)&&request.action!=='reprint'&&(!specimen||action!=='sheet'||!['loaded','uncertain'].includes(request.action)))
              throw new HttpError(409,MATLESS_PROTOCOL_PENDING);
            if(action==='simulate')job=simulationJob(saved.plan,n);
          }
          return send(res,200,action==='sheet'?production.change(batchId,n,request):await production.simulate(batchId,n,request,null,job));
        }
        if(parts.length===5&&req.method==='POST'&&['native','native-cancel','native-inspect'].includes(action)){
          const request=await body(req,4000),n=Number(sheetNumber);
          if(action==='native-cancel')return send(res,200,production.cancelNative(batchId,n,request.confirm));
          if(action==='native-inspect')return send(res,200,production.measureNative(batchId,n,request));
          const {saved}=await checkedCutExport(batchId,await savedPrintExport(batchId));
          if(isMatless(saved.plan)){
            const artifact=calibration.artifactForRun(batchId);
            const artworkTrial=savedArtworkTrial(batchId,saved.plan);
            if(!production.popOutBench||!artworkTrial&&(artifact===batchId||!isPopOutCalibration(saved.plan.diagnostic)||
              calibration.row(artifact).kind!==saved.plan.diagnostic))
              throw new HttpError(409,MATLESS_PROTOCOL_PENDING);
            const makeJob=artworkTrial||saved.plan.diagnostic===WIDE_POP_OUT_PROFILE.diagnostic?makeWidePopOutJob:makePopOutSpecimenJob;
            const order=savedPopOutOrder(JSON.parse(production.batch(batchId).scope));
            const job=makeJob(saved.plan,n,production.popOutBench.device,{order});
            return send(res,202,production.beginNative(batchId,n,request,job));
          }
          if(saved.plan.diagnostic==='registration'&&request.mode!=='scan')throw new HttpError(409,'This artifact is for optical registration only.');
          const job=makeNativeJob(saved.plan,n,simulationJob(saved.plan,n));
          return send(res,202,production.beginNative(batchId,n,request,job));
        }
        throw new HttpError(404,'Production action not found.');
      }
      if(url.pathname==='/api/bootstrap' && req.method==='GET')return send(res,200,{token,production_settings:!publicMode,thumbnail_assets:true,print_download_links:true,print_page_links:true,frame_queue:true,border_revision:Number(store.get("SELECT value FROM settings WHERE key='border_revision'")?.value||1),codex:status,paused:queue.paused,concurrency:queue.concurrency,provider_concurrency:queue.providerConcurrency,cooldown_until:null,provider_cooldowns:queue.cooldownStatus(),styles_enabled:true,artwork_library_enabled:true,image_providers:imageProviderStatus(),default_style:fs.readFileSync(path.join(root,'studio/default-style.txt'),'utf8')});
      if(parts[0]==='api'&&parts[1]==='quality-refresh'&&parts[3]==='retry'&&req.method==='POST'){await body(req);return send(res,200,quality.retry(parts[2]));}
      if(url.pathname==='/api/quality-refresh'){
        if(req.method==='GET')return send(res,200,quality.list());
        if(req.method==='POST'){const data=await body(req);if(data.deck_id)getDeck(data.deck_id);return send(res,202,quality.enqueue(data));}
      }
      if(parts[0]==='api'&&parts[1]==='versions'&&parts[3]==='quality'&&req.method==='GET'){
        const version=store.get('SELECT * FROM versions WHERE id=?',parts[2]);if(!version)throw new HttpError(404,'Version not found.');
        const directory=path.join(store.directory,'quality-probes');fs.mkdirSync(directory,{recursive:true});const input=path.join(directory,id()+'.json');
        const faces=[{label:'front',image_path:version.image_path},...JSON.parse(version.faces_json||'[]').filter(f=>f.label==='back')];
        fs.writeFileSync(input,JSON.stringify({faces,report_path:version.report_path}));
        try{const {stdout}=await run(runner.python,[path.join(root,'studio/quality_probe.py'),input],{timeout:20000,maxBuffer:1000000});return send(res,200,JSON.parse(stdout));}finally{fs.rmSync(input,{force:true});}
      }
      if(url.pathname==='/api/print-imports'&&req.method==='POST'){const result=await printing.importImages(await body(req,45*1024*1024));notify();return send(res,201,result);}
      if(parts[0]==='print-import-assets'&&parts.length===3&&req.method==='GET')return file(res,printing.importAsset(parts[1],parts[2]));
      if(parts[0]==='api'&&parts[1]==='print-tray'){
        if(parts.length===2&&req.method==='GET')return send(res,200,printing.list());
        if(parts.length===2&&req.method==='POST'){const result=await printing.add(await body(req));notify();return send(res,201,result);}
        if(parts.length===3&&req.method==='PATCH'){const result=printing.update(parts[2],await body(req));notify();return send(res,200,result);}
        if(parts.length<=3&&req.method==='DELETE'){const result=printing.remove(parts[2]);notify();return send(res,200,result);}
      }
      if(url.pathname==='/api/print-library'&&req.method==='GET')return send(res,200,printing.library(Object.fromEntries(url.searchParams)));
      if(url.pathname==='/api/print-official'&&req.method==='GET')return send(res,200,await printing.search(Object.fromEntries(url.searchParams)));
      if(parts[0]==='print-tray-assets'&&parts.length===3&&req.method==='GET')return file(res,printing.asset(parts[1],parts[2]));
      if(parts[0]==='api'&&parts[1]==='print'&&['preview','pdf','history','cut-validation'].includes(parts[2])&&req.method==='POST'){
        const settings=selectArtworkFronts(await body(req)),resolved=printing.entries(settings);
        if(parts[2]==='cut-validation'){
          requireLocalProduction(req,url.origin,publicMode);
          return send(res,201,saveCutValidation(settings,resolved));
        }
        if(parts[2]==='preview')return send(res,200,await printPreview(settings,resolved));
        if(parts[2]==='history')return send(res,200,await printHistoryResponse(settings,resolved,'Print tray',values=>printing.entries(values)));
        return await printPDF(res,settings,resolved,'Print tray',{finished:true});
      }
      if(parts[0]==='api'&&parts[1]==='chats'){
        if(parts.length===2&&req.method==='GET')return send(res,200,chat.list());
        if(parts.length===2&&req.method==='POST')return send(res,201,chat.create(await body(req)));
        if(parts.length===3&&req.method==='GET')return send(res,200,chat.detail(parts[2]));
        if(parts.length===4&&parts[3]==='messages'&&req.method==='POST'){const data=await body(req);return send(res,202,chat.send(parts[2],data.message,data.generation_options));}
        if(parts.length===4&&parts[3]==='cancel'&&req.method==='POST'){await body(req);chat.cancel(parts[2]);return send(res,200,{ok:true});}
      }
      if(url.pathname==='/api/events' && req.method==='GET'){
        res.writeHead(200,{'Content-Type':'text/event-stream','Cache-Control':'no-cache','Connection':'keep-alive'});res.write(': connected\n\n');clients.add(res);
        const heartbeat=setInterval(()=>res.write(': heartbeat\n\n'),15000);heartbeat.unref();req.on('close',()=>{clients.delete(res);clearInterval(heartbeat);});return;
      }
      if(url.pathname==='/api/queue' && req.method==='POST'){
        const data=await body(req);
        if(data.paused===undefined&&data.concurrency===undefined)throw new HttpError(400,'Specify paused or concurrency.');
        if(data.paused!==undefined&&typeof data.paused!=='boolean')throw new HttpError(400,'Specify paused as true or false.');
        if(data.concurrency!==undefined&&(!Number.isInteger(data.concurrency)||data.concurrency<1||data.concurrency>4))throw new HttpError(400,'Choose 1–4 parallel cards per provider.');
        if(data.provider!==undefined&&!['codex','grok-cli'].includes(data.provider))throw new HttpError(400,'Choose Codex or Grok for this worker limit.');
        if(data.provider!==undefined&&data.concurrency===undefined)throw new HttpError(400,'Specify a concurrency for this provider.');
        if(data.concurrency!==undefined)queue.setConcurrency(data.concurrency,data.provider??null);
        if(data.paused!==undefined)queue.setPaused(data.paused);
        return send(res,200,{paused:queue.paused,concurrency:queue.concurrency,provider_concurrency:queue.providerConcurrency});
      }
      if(parts[0]==='api'&&parts[1]==='styles'){
        if(!parts[2]&&req.method==='GET')return send(res,200,artStyles.list());
        if(!parts[2]&&req.method==='POST')return send(res,201,artStyles.create(await body(req)));
        if(parts[3]==='duplicate'&&req.method==='POST')return send(res,201,artStyles.duplicate(parts[2]));
        if(parts[3]==='activate'&&req.method==='POST')return send(res,200,artStyles.activate(parts[2],(await body(req)).revision_id));
        if(parts[3]==='apply-to-decks'&&req.method==='POST')return send(res,200,artStyles.applyToDecks(parts[2],await body(req)));
        if(!parts[3]&&req.method==='PATCH')return send(res,200,artStyles.update(parts[2],await body(req)));
        if(!parts[3]&&req.method==='GET')return send(res,200,artStyles.detail(parts[2]));
      }
      if(parts[0]==='api'&&parts[1]==='art-references'){
        if(!parts[2]&&req.method==='POST')return send(res,201,await artStyles.upload(await body(req,20*1024*1024)));
        if(parts[2]&&req.method==='DELETE'){artStyles.removeReference(parts[2]);return send(res,200,{ok:true});}
      }
      if(parts[0]==='art-reference-assets'&&parts.length===3&&req.method==='GET'){
        const reference=store.get('SELECT * FROM art_references WHERE id=?',parts[1]),field={thumb:'thumb_path',image:'image_path',original:'original_path'}[parts[2]];
        if(!reference||!field)throw new HttpError(404,'Reference image not found.');if(!inside(store.directory,reference[field]))throw new HttpError(403,'Invalid reference path.');return file(res,reference[field],parts[2]==='original'?path.basename(reference.original_path):undefined);
      }
      if(parts[0]==='api'&&parts[1]==='style-extractions'){
        if(!parts[2]&&req.method==='POST')return send(res,202,artStyles.extract(await body(req)));
        if(parts[3]==='apply'&&req.method==='POST')return send(res,200,artStyles.apply(parts[2],await body(req)));
        if(parts[3]==='retry'&&req.method==='POST')return send(res,202,artStyles.retry(parts[2]));
        if(parts[3]==='cancel'&&req.method==='POST'){artStyles.cancel(parts[2]);return send(res,200,{ok:true});}
        if(parts[2]&&req.method==='GET')return send(res,200,artStyles.job(parts[2]));
      }
      if(url.pathname==='/api/frame-deck-sources'&&req.method==='GET')return send(res,200,store.listDecks().map(deck=>({id:deck.id,name:deck.name,archived:!!deck.archived,art_sets:store.artSets.list(deck.id)})));
      if(parts[0]==='api'&&parts[1]==='frame-jobs'&&req.method==='GET')return send(res,200,parts[2]?frames.taskDetail(parts[2]):frames.tasks());
      if(url.pathname==='/api/frame-references'&&req.method==='GET')return send(res,200,JSON.parse(fs.readFileSync(path.join(root,'assets/frame-references/index.json'),'utf8')));
      if(parts[0]==='frame-references'&&parts.length===2&&req.method==='GET'&&/^[a-z-]+-(thumb|normal)\.jpg$/.test(parts[1]))return file(res,path.join(root,'assets/frame-references',parts[1]));
      if(parts[0]==='api'&&parts[1]==='frame-templates'&&!parts[2]&&req.method==='GET')return send(res,200,await frames.templateCatalog());
      if(parts[0]==='frame-template-previews'&&parts.length===2&&req.method==='GET'){try{return file(res,await frames.templatePreview(decodeURIComponent(parts[1]).replace(/\.jpg$/,'')));}catch(e){throw new HttpError(404,e.message);}}
      if(parts[0]==='api'&&parts[1]==='frame-sets'){
        if(parts[2]==='import-template'&&!parts[3]&&req.method==='POST'){const result=await frames.importTemplate(await body(req));return send(res,201,result);}
        if(!parts[2]&&req.method==='GET')return send(res,200,frames.list());
        if(!parts[2]&&req.method==='POST')return send(res,201,frames.create(await body(req)));
        if(parts[2]&&!parts[3]&&req.method==='PATCH')return send(res,200,frames.update(parts[2],await body(req)));
        if(parts[2]&&!parts[3]&&req.method==='DELETE'){const result=frames.remove(parts[2]);notify();return send(res,200,result);}
        if(parts[3]==='default'&&req.method==='POST')return send(res,200,frames.makeDefault(parts[2]));
        if(parts[3]==='preview'&&req.method==='POST')return send(res,200,await frames.preview(parts[2],await body(req)));
        if(parts[3]==='sample-art'&&req.method==='GET')return send(res,200,frames.sampleArt(url.searchParams.get('layout')||'creature',url.searchParams.get('exclude')||'',url.searchParams.get('art_set')||''));
        if(parts[3]==='generate'&&req.method==='POST')return send(res,202,frames.generate(parts[2],await body(req)));
        if(parts[3]==='activate'&&req.method==='POST'){frames.activate(parts[2]);return send(res,200,{ok:true});}
        if(req.method==='GET')return send(res,200,frames.detail(parts[2]));
      }
      if(parts[0]==='frame-assets'&&parts.length===3&&req.method==='GET'){
        const version=store.get("SELECT * FROM frame_versions WHERE id=? AND status='ready'",parts[1]);if(!version)throw new HttpError(404,'Frame preview not found.');
        if(version.id==='included-v1')await frames.ensureIncludedPreviews();
        const variant=/^(?:colour-matrix\.jpg|colour-(?:W|U|B|R|G|C|M|WU|UB|BR|RG|GW|WB|UR|BG|RW|GU)-(?:normal|legendary)\.jpg|[a-z_]+\.(?:W|U|B|R|G|C|M|WU|UB|BR|RG|GW|WB|UR|BG|RW|GU)\.(?:normal|legendary)\.(?:plain|alias)\.png)$/.test(parts[2]);
        if(/^(adventure|prepare|saga)(\.frame)?\.png$/.test(parts[2])&&!fs.existsSync(path.join(version.directory,'previews',parts[2])))await frames.ensureVariant(version,parts[2]);
        if(variant)await frames.ensureVariant(version,parts[2]);
        if(!variant&&!/^real-art-(?:proofs|\d)\.jpg$/.test(parts[2])&&!['contact-sheet.jpg',...FRAME_LAYOUTS.flatMap(k=>[k+'.png',k+'.frame.png'])].includes(parts[2]))throw new HttpError(404,'Unknown frame preview.');
        const filename=path.join(version.directory,'previews',parts[2]);if(!inside(version.directory,filename))throw new HttpError(403,'Invalid frame preview path.');return file(res,filename);
      }
      if(parts[0]==='api' && parts[1]==='decks'){
        const deckId=parts[2],action=parts[3];
        if(!deckId && req.method==='GET')return send(res,200,store.listDecks());
        if(!deckId && req.method==='POST'){
          const data=await body(req),cards=parsed(data.decklist || '');if(data.style_revision_id)artStyles.revision(data.style_revision_id);if(data.guidelines_mode&&!['custom','structured'].includes(data.guidelines_mode))throw new HttpError(400,'Invalid guideline mode.');data.frame_set_id=data.frame_set_id||frames.defaultId();frames.snapshot(data.frame_set_id);const deck=store.createDeck(data,cards);
          const jobs=data.generate ? queue.enqueue(deck.id,{mode:'missing',include_history:data.include_history,use_reference_images:data.use_reference_images,isolate_generation:data.isolate_generation}) : [];
          notify();return send(res,201,{...store.deck(deck.id),queued:jobs.length});
        }
        const deck=getDeck(deckId);
        if(action==='art-sets'){
          if(!parts[4]&&req.method==='GET')return send(res,200,{sets:store.artSets.list(deckId),busy:store.artSets.busyReason(deckId)});
          if(!parts[4]&&req.method==='POST'){const set=store.artSets.create(deckId,await body(req));notify();return send(res,201,set);}
          if(parts[4]&&parts[5]==='activate'&&req.method==='POST'){await body(req);store.artSets.activate(deckId,parts[4]);notify();return send(res,200,store.deck(deckId));}
          if(parts[4]&&!parts[5]&&req.method==='PATCH'){const set=store.artSets.rename(deckId,parts[4],(await body(req)).name);notify();return send(res,200,set);}
        }
        if(action==='clear-automatic-artwork'&&req.method==='POST'){const result=store.clearAutomaticArtwork(deckId);notify();return send(res,200,result);}
        if(action==='guidelines'&&req.method==='GET')return send(res,200,artStyles.deckGuidelines(deckId));
        if(action==='guidelines'&&req.method==='PATCH')return send(res,200,artStyles.updateDeck(deckId,await body(req)));
        if(action==='populate-mtg-art'&&req.method==='POST')return send(res,202,official.populate(deckId,await body(req)));
        if(action==='swap-mtg-art'&&req.method==='POST')return send(res,202,official.swap(deckId,await body(req)));
        if(action==='frame-preview'&&req.method==='GET'){
          const frameSetId=url.searchParams.get('frame_set_id')||deck.frame_set_id;
          if(!parts[4])return send(res,200,framePreview.list(deck,frameSetId,url.searchParams.get('preview_session')||'',url.searchParams.get('preview_generation')||0));
          try{return file(res,await framePreview.image(deck,frameSetId,parts[4],{session:url.searchParams.get('preview_session')||'',expectedKey:url.searchParams.get('preview_key')}));}catch(e){throw e instanceof HttpError?e:new HttpError(400,e.message);}
        }
        if(action==='reframe'&&req.method==='POST'){
          const data=await body(req),selection=Array.isArray(data.card_ids)?data.card_ids:null;
          if(selection&&selection.some(cardId=>!deck.cards.some(c=>c.id===cardId)))throw new HttpError(400,'A selected card does not belong to this deck.');
          const jobs=[];for(const card of deck.cards.filter(c=>c.art_mode!=='official'&&c.active_version_id&&(!selection||selection.includes(c.id))))jobs.push(...queue.enqueue(deckId,{card_ids:[card.id],mode:'selected',type:'compose',instructions:'Apply the deck’s selected frame template set using existing artwork.'}));
          return send(res,202,{jobs,queued:jobs.length});
        }
        if(action==='variants' && req.method==='POST'){
          const data=await body(req),result=store.createVariants(deckId,data);
          const missing=result.ids.filter(cardId=>!store.get('SELECT active_version_id FROM cards WHERE id=?',cardId).active_version_id);
          const jobs=data.generate&&missing.length?queue.enqueue(deckId,{card_ids:missing,mode:'selected',include_history:data.include_history,use_reference_images:data.use_reference_images,isolate_generation:data.isolate_generation}):[];
          notify();return send(res,201,{...result,queued:jobs.length});
        }
        if(action==='cancel-generation' && req.method==='POST'){await body(req);return send(res,200,queue.cancelDeck(deckId));}
        if(action==='resolve' && req.method==='POST'){const data=await body(req);return send(res,200,await metadata.resolve(deckId,data.force===true));}
        if(['print-preview','print.pdf','print-history','cut-validation'].includes(action) && req.method==='POST'){
          const settings=selectArtworkFronts(await body(req)),resolved=printEntries(store,deck,settings);
          if(action==='cut-validation'){
            requireLocalProduction(req,url.origin,publicMode);
            return send(res,201,saveCutValidation(settings,resolved));
          }
          if(action==='print-preview')return send(res,200,await printPreview(settings,resolved));
          if(action==='print-history')return send(res,200,await printHistoryResponse(settings,resolved,resolved.title+' — '+deck.art_set.name,values=>printEntries(store,deck,values)));
          return await printPDF(res,settings,resolved,resolved.title+' — '+deck.art_set.name);
        }
        if(!action && req.method==='GET')return send(res,200,deck);
        if(!action && req.method==='PATCH'){const data=await body(req);if(data.frame_set_id!==undefined)frames.snapshot(data.frame_set_id);const result=store.updateDeck(deckId,data);notify();return send(res,200,result);}
        if(action==='duplicate' && req.method==='POST'){const result=store.duplicate(deckId);artStyles.copyDeckReferences(deckId,result.id);notify();return send(res,201,result);}
        if(action==='token-search'&&req.method==='GET'){
          return send(res,200,await official.searchTokens(url.searchParams.get('name'),{page:Number(url.searchParams.get('page')||1)}));
        }
        if(action==='tokens'&&req.method==='POST'){
          if(deck.archived)throw new HttpError(400,'Restore this deck before adding tokens.');
          const data=await body(req,ART_UPLOAD_BODY_LIMIT);
          if(data.art_image){
            const name=data.name,quantity=Number(data.quantity),type_line=data.type_line;
            const cardId=store.addCard(deckId,{name,quantity,section:'tokens',
              token_spec:{name,type_line,power:data.power,toughness:data.toughness}},{separate:true});
            try{await artworkLibrary.upload(cardId,{art_images:[data.art_image],mode:'direct'});}
            catch(error){store.removeCard(cardId);throw error;}
            notify();return send(res,201,{ids:[cardId],added:1,updated:0});
          }
          let cards;
          if(data.printing_id){
            const card=await official.printing(data.printing_id);
            if(!/\btoken\b/i.test(card.type_line||''))throw new HttpError(400,'Choose a token printing.');
            cards=[{name:card.name,quantity:Number(data.quantity),printing:{set:card.set,collector_number:card.collector_number}}];
          }else{
            cards=parsed(data.decklist??'');
            if(!cards.length)throw new HttpError(400,'Enter at least one token.');
            const resolved=new Map();
            for(const row of cards)if(!row.printing){
              if(!resolved.has(row.name)){
                const match=await official.searchTokens(row.name,{exact:true});
                if(match.cards.length!==1||match.has_more)throw new HttpError(400,
                  'Choose an exact printing for '+row.name+' in Scryfall search or specify its set and collector number.');
                resolved.set(row.name,match.cards[0]);
              }
              const card=resolved.get(row.name);
              row.printing={set:card.set,collector_number:card.collector_number};
            }
          }
          const result=store.transaction(()=>store.importCards(deckId,cards.map(row=>({...row,section:'tokens'})),{deduplicate:false}));
          notify();return send(res,201,result);
        }
        if(action==='cards' && req.method==='POST'){
          const data=await body(req),cards=data.decklist!=null?parsed(data.decklist):[data];
          const result=store.transaction(()=>store.importCards(deckId,cards,{deduplicate:data.deduplicate!==false}));
          notify();return send(res,201,result);
        }
        if(action==='replace-cards' && req.method==='POST'){
          const data=await body(req),cards=parsed(data.decklist??''),options={keepTokens:data.keep_tokens!==false};
          if(!data.apply)return send(res,200,store.planReplacement(deckId,cards,options));
          if(deck.archived)throw new HttpError(400,'Restore this deck before replacing its card list.');
          const busy=store.planReplacement(deckId,cards,options).removed.filter(c=>queue.isCardActive(c.id));
          if(busy.length)throw new HttpError(409,`Wait for ${busy.map(c=>c.name).join(', ')} to stop generating before removing ${busy.length===1?'it':'them'}.`);
          const result=store.replaceCards(deckId,cards,options);notify();return send(res,200,result);
        }
        if(action==='generate' && req.method==='POST'){const jobs=queue.enqueue(deckId,await body(req));return send(res,202,{jobs,queued:jobs.length});}
        if(action==='decklist.txt' && req.method==='GET'){
          res.writeHead(200,{'Content-Type':'text/plain; charset=utf-8','Content-Disposition':'attachment; filename="decklist.txt"'});return res.end(exportDecklist(deck.cards));
        }
        if(action==='export.zip' && req.method==='GET'){
          const originals=deck.cards.filter(c=>c.active_version_id).map(c=>store.get('SELECT * FROM versions WHERE id=?',c.active_version_id));
          const versions=await Promise.all(originals.map(version=>borders.version(version)));
          for(const version of versions)if(!isAssetPath(version.image_path))throw new HttpError(400,'An image is outside the project library.');
          const directory=path.join(store.directory,'exports');fs.mkdirSync(directory,{recursive:true});const exportId=id();
          const input=path.join(directory,exportId+'.json'),output=path.join(directory,exportId+'.zip');
          fs.writeFileSync(input,JSON.stringify({deck,decklist:exportDecklist(deck.cards),versions}));
          await run(runner.python,[path.join(root,'studio/export_deck.py'),input,output],{timeout:120000});
          return file(res,output,deck.name+'-'+deck.art_set.name+'.zip');
        }
      }
      if(parts[0]==='api' && parts[1]==='cards' && parts[2]){
        const card=getCard(parts[2]);
        if(parts[3]==='official-printings'&&req.method==='GET')return send(res,200,await official.catalog(card.id,{page:url.searchParams.get('page')||1,unique:url.searchParams.get('unique')||'prints',language:url.searchParams.get('language')||'en',prefer:url.searchParams.get('prefer')||'',treatment:url.searchParams.get('treatment')||'any'}));
        if(parts[3]==='reconstruct'&&req.method==='POST')return send(res,201,await reconstruction.create(card.id,await body(req,45*1024*1024)));
        if(parts[3]==='official-printing'&&req.method==='POST'){const data=await body(req);return send(res,201,await official.select(card.id,data.printing_id,{quality:data.quality}));}
        if(parts[3]==='retry-official-import'&&req.method==='POST'){await body(req);return send(res,200,official.retryImport(card.id));}
        if(parts[3]==='cancel-mtg-art-swap'&&req.method==='POST'){await body(req);return send(res,200,official.cancelSwap(card.id));}
        if(parts[3]==='use-custom-art'&&req.method==='POST'){await body(req);return send(res,200,official.useCustom(card.id));}
        if(parts[3]==='artwork-sources'&&req.method==='GET')return send(res,200,artworkLibrary.sources(card.id));
        if(parts[3]==='upload-artwork'&&req.method==='POST')return send(res,201,await artworkLibrary.upload(card.id,await body(req,ART_UPLOAD_BODY_LIMIT)));
        if(parts[3]==='reuse-artwork'&&req.method==='POST')return send(res,201,await artworkLibrary.reuse(card.id,(await body(req)).source_version_id));
        if(parts.length===3 && req.method==='GET')return send(res,200,{...card,token_spec:JSON.parse(card.token_spec),customization:JSON.parse(card.customization),metadata:JSON.parse(card.metadata),roles:JSON.parse(card.roles),versions:store.versions(card.id),active_art_set_id:store.deck(card.deck_id).active_art_set_id,jobs:store.jobs(card.deck_id).filter(j=>j.card_id===card.id&&(!j.art_set_id||j.art_set_id===store.deck(card.deck_id).active_art_set_id))});
        if(parts[3]==='customize' && req.method==='POST'){
          const data=await body(req);
          if(data.apply){
            if(!card.active_version_id)throw new HttpError(400,'Generate this card before applying appearance changes.');
            if(store.get("SELECT id FROM jobs WHERE card_id=? AND status IN ('queued','running')",card.id))throw new HttpError(409,'Wait for this card’s current job to finish, or save the controls for a later version.');
            if(getDeck(card.deck_id).archived)throw new HttpError(400,'Restore this deck before creating a new version.');
          }
          store.updateCard(card.id,{customization:data.customization});
          const jobs=data.apply?queue.enqueue(card.deck_id,{card_ids:[card.id],mode:'selected',type:'compose',instructions:'Apply saved appearance controls using current artwork.'}):[];
          notify();return send(res,200,{ok:true,queued:jobs.length,jobs});
        }
        if(parts.length===3 && req.method==='PATCH'){store.updateCard(card.id,await body(req));notify();return send(res,200,{ok:true});}
        if(parts.length===3 && req.method==='DELETE'){
          if(queue.isCardActive(card.id))throw new HttpError(409,'Wait for this card’s cancelled process to stop before removing it.');
          store.removeCard(card.id);notify();return send(res,200,{ok:true});
        }
        if(parts[3]==='swap' && req.method==='POST'){
          const data=await body(req);if(getDeck(card.deck_id).archived)throw new HttpError(400,'Restore this deck before swapping cards.');
          const result=store.swapCard(card.id,data);
          const jobs=data.generate&&!result.has_art?queue.enqueue(card.deck_id,{card_ids:[result.id],mode:'selected',include_history:data.include_history===true,use_reference_images:data.use_reference_images!==false,isolate_generation:data.isolate_generation!==false}):[];
          notify();return send(res,200,{...result,queued:jobs.length});
        }
        if(parts[3]==='revise' && req.method==='POST'){
          const data=await body(req);const jobs=queue.enqueue(card.deck_id,{card_ids:[card.id],mode:'selected',type:'revise',instructions:data.instructions,include_history:data.include_history,use_reference_images:data.use_reference_images,isolate_generation:data.isolate_generation});return send(res,202,{jobs,queued:jobs.length});
        }
      }
      if(parts[0]==='api' && parts[1]==='versions' && parts[2] && parts[3]==='activate' && req.method==='POST'){
        const version=store.get('SELECT * FROM versions WHERE id=?',parts[2]);if(!version)throw new HttpError(404,'Version not found.');
        if(version.source_type==='official')official.writable(version.card_id);
        store.activate(version.card_id,version.id);notify();return send(res,200,{ok:true});
      }
      if(parts[0]==='api' && parts[1]==='jobs'){
        if(!parts[2] && req.method==='GET')return send(res,200,store.jobs(url.searchParams.get('deck') || undefined));
        const job=store.get('SELECT * FROM jobs WHERE id=?',parts[2]);if(!job)throw new HttpError(404,'Job not found.');
        if(parts[3]==='events' && req.method==='GET')return send(res,200,store.events(job.id,Math.max(0,Number(url.searchParams.get('after')) || 0)));
        if(parts[3]==='cancel' && req.method==='POST'){queue.cancel(job.id);return send(res,200,{ok:true});}
        if(!parts[3]&&req.method==='GET'){let saved={};try{saved=JSON.parse(fs.readFileSync(path.join(job.directory,'request.json'),'utf8'));}catch{}return send(res,200,{...job,generation_options:{include_history:saved.include_history!==false,use_reference_images:saved.use_reference_images!==false,isolate_generation:saved.isolate_generation===true}});}
        if(parts[3]==='retry' && req.method==='POST')return send(res,202,{jobs:queue.retry(job.id,await body(req))});
      }
      if(parts[0]==='official-printing-images'&&parts.length===4&&req.method==='GET')return file(res,await official.image(parts[1],parts[2],parts[3]),url.searchParams.has('download')?`scryfall-${parts[1]}-${parts[2]}.${parts[3]==='png'?'png':'jpg'}`:undefined);
      if(parts[0]==='assets' && parts.length===3 && req.method==='GET'){
        const version=store.get('SELECT * FROM versions WHERE id=?',parts[1]);if(!version)throw new HttpError(404,'Card version not found.');
        const field={image:'image_path',thumb:'image_path',frame:'frame_path',report:'report_path'}[parts[2]];
        const back=JSON.parse(version.faces_json||'[]').find(f=>f.label==='back');
        let filename=field?version[field]:['back-image','back-thumb'].includes(parts[2])?back?.image_path:parts[2]==='back-frame'?back?.frame_path:null;
        if(!filename || !fs.existsSync(filename))throw new HttpError(404,'Artifact not found.');
        if(!isAssetPath(filename))throw new HttpError(403,'Artifact is outside the library.');
        const originalName=path.basename(filename);if(['image','frame','back-image','back-frame','thumb','back-thumb'].includes(parts[2]))filename=await borders.image(version,{back:parts[2].startsWith('back-'),frame:parts[2].endsWith('frame'),thumbnail:parts[2].endsWith('thumb')});
        return file(res,filename,url.searchParams.has('download') ? originalName : undefined);
      }
      if(req.method==='GET' && ['/','/app.js','/official-printings.js','/print-studio.js','/print-cut.js','/guided-cut.js','/guided-cut.css','/production-settings.js','/analysis.js','/scenes.js','/frame-editor.js','/style-studio.js','/chat.js','/chat.css','/style.css'].includes(url.pathname))return file(res,path.join(root,'studio/public',url.pathname==='/'?'index.html':url.pathname.slice(1)));
      throw new HttpError(404,'Not found.');
    } catch(e){if(!res.headersSent)send(res,e.status || 400,{error:e.message || 'Request failed.',...(e.details?{details:e.details}:{})});else res.end();}
  });
  return {server,store,queue,quality,frames,artStyles,chat,async listen(port=Number(process.env.PORT || 4317)){
    await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(port,'127.0.0.1',resolve);});store.recoverRunning();production.recover();frames.recoverRunning();artStyles.recoverRunning();chat.recover();official.schedule();queue.schedule();frames.schedule();artStyles.schedule();return `http://127.0.0.1:${(server.address()?.port || 4317)}`;
  },async close(){await production.close();await quality.close();await official.close();for(const client of clients)client.end();clients.clear();queue.close();frames.close();artStyles.close();chat.close();while(queue.active||frames.active||artStyles.active||chat.active.size)await new Promise(r=>setTimeout(r,20));await new Promise(resolve=>{const timeout=setTimeout(()=>{server.closeAllConnections();resolve();},5000);server.close(()=>{clearTimeout(timeout);resolve();});server.closeIdleConnections?.();});server.closeAllConnections();store.close();}};
}

if(process.argv[1] && path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  const app=createStudio();
  try {const url=await app.listen();console.log(`\n  Card Studio\n  ${url}\n\n  Decks and job history: ${app.store.directory}\n  Press Ctrl+C to stop.\n`);}
  catch(e){console.error(`Cannot start Studio: ${e.message}`);process.exitCode=1;app.store.close();}
  let stopping=false;for(const signal of ['SIGINT','SIGTERM'])process.on(signal,async()=>{if(stopping)return;stopping=true;await app.close();process.exit(0);});
}
