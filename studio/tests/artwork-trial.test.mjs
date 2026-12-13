import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {execFileSync,spawnSync} from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {setTimeout as delay} from 'node:timers/promises';
import {createStudio} from '../server.mjs';
import {makeWidePopOutJob,planCut} from '../print-cut.mjs';
import {PortraitProtocol} from '../portrait4.mjs';
import {compilePopOutPaths,REVERSE_POP_OUT_PROFILE} from '../portrait4-popout.mjs';
import {ProductionSettings} from '../production-settings.mjs';

const settings={production_mode:'cut',cut_artwork_trial:true,download_mode:'link'};
const device='1'.repeat(32),firmware=REVERSE_POP_OUT_PROFILE.firmware;
const digest=job=>createHash('sha256').update(Buffer.concat(compilePopOutPaths(job.paths,REVERSE_POP_OUT_PROFILE))).digest('hex');
const reverseHash='fe1189139acc5f9059049d6f559a9cf0051ca4f177c94e6cbdc1baf418dbf96c';

test('artwork settings cannot change the historical cutting stream, density, or slot order',()=>{
  const entries=[{name:'Card',quantity:7}];
  for(const method of ['auto','edge','mirror','off']){
    const plan=planCut({...settings,cut_artwork_method:method,cut_artwork_enlarge:true,face_mode:'duplex',
      cut_native:true,cut_landscape:true,paper:'A4',cut_layout:'9',cut_radius:1,cut_native_speed:1},entries);
    assert.equal(plan.face_mode,'fronts');
    assert.equal(plan.pages.length,1);
    assert.equal(plan.compensation.method,method);
    assert.equal(digest(makeWidePopOutJob(plan,1,device,{order:'reverse'})),reverseHash);
    assert.throws(()=>makeWidePopOutJob(plan,1,device),/supervised wide/);
    plan.pages[0].cards[0].trim.x+=.05;
    assert.throws(()=>makeWidePopOutJob(plan,1,device,{order:'reverse'}),/match the approved/);
  }
  assert.throws(()=>planCut(settings,[{name:'Card',quantity:6}]),/exactly seven/);
});

test('reverse artwork job reproduces the complete historical command stream offline',async()=>{
  const job=makeWidePopOutJob(planCut(settings,[{name:'Card',quantity:7}]),1,device,{order:'reverse'});
  const draw=compilePopOutPaths(job.paths,REVERSE_POP_OUT_PROFILE);
  const enq=Buffer.from([27,5]), tool=Buffer.from([27,21]);
  const reply=text=>Buffer.from(text+'\x03','ascii'), writes=[];
  let pending, scanning=false, acknowledged=false, moved=false, packets=0;
  const protocol=new PortraitProtocol({
    async write(bytes){
      writes.push(bytes);
      if(bytes.equals(reply('FG')))pending=reply('Portrait 4 V1.05    ');
      else if(bytes.equals(tool))pending=reply(' 2, 0');
      else if(bytes.includes(Buffer.from('TB123')))scanning=true;
      else if(bytes.equals(enq)){
        if(scanning&&!acknowledged){acknowledged=true;pending=Buffer.concat([reply('    0'),reply('0')]);}
        else if(packets===draw.length&&!moved){moved=true;pending=reply('1');}
        else pending=reply('0');
      }else if(draw[packets]?.equals(bytes))packets++;
    },
    async read(){const bytes=pending;pending=undefined;return bytes;},
  },new AbortController().signal,{pollMs:1});
  assert.equal(await protocol.registerPopOut(job),true);
  assert.deepEqual(await protocol.cutPopOut(job),{observed:true});
  assert.equal(packets,draw.length);
  const deterministic=writes.filter(bytes=>!bytes.equals(enq)&&!bytes.equals(tool));
  assert.equal(createHash('sha256').update(Buffer.concat(deterministic)).digest('hex'),
    'bd6fbe929415636563534eec9c926d1a2b65fb59babe44101b0ba4fa63db2ab1');
});

test('production carries the same seven slots through large jobs and cuts only occupied slots',()=>{
  const baseline=planCut(settings,[{name:'Card',quantity:7}]);
  const historical=makeWidePopOutJob(baseline,1,device,{order:'reverse'});
  const production={...settings,cut_artwork_production:true,cut_artwork_enlarge:true,cut_artwork_method:'off'};
  for(const quantity of [7,8,10,14,15,70,100,1000]){
    const plan=planCut(production,[{name:'Card',quantity}]);
    assert.equal(plan.pages.length,Math.ceil(quantity/7));
    assert.deepEqual(plan.compensation,{method:'auto',enlarge:false});
    assert.deepEqual(plan.sheets[0],baseline.sheets[0]);
    assert.deepEqual(plan.pages[0],baseline.pages[0]);
    for(const sheet of plan.sheets){
      const count=Math.min(7,quantity-(sheet.number-1)*7);
      const job=makeWidePopOutJob(plan,sheet.number,device,{order:'reverse'});
      assert.deepEqual(job.paths,historical.paths.slice(-count));
    }
  }
  for(let count=1;count<=7;count++){
    const plan=planCut(production,[{name:'Card',quantity:count}]);
    const job=makeWidePopOutJob(plan,1,device,{order:'reverse'});
    assert.deepEqual(job.paths,historical.paths.slice(-count));
    if(process.env.CARD_STUDIO_PORTRAIT_HELPER){
      const input=Buffer.concat(compilePopOutPaths(job.paths,REVERSE_POP_OUT_PROFILE)).toString('base64')+'\n';
      const result=spawnSync(process.env.CARD_STUDIO_PORTRAIT_HELPER,['self-test-popout-wide-reverse'],
        {input,encoding:'utf8',timeout:5000,windowsHide:true});
      assert.equal(result.status,0,result.error?.message??result.stdout);
      assert.equal(result.stdout.trim(),'OK');
    }
  }
});

test('imported artwork renders, previews, queues to Epson and cuts only through the supervised reverse gate',async()=>{
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),'card-studio-artwork-'));
  const printer={name:'Epson ET-2900 fixture',driver:'Fixture'};
  const passes=[],prints=[];
  let failRegistration=false,failPrinting=false,connected=true,holdCut=false,interruptBeforeCut=false;
  let cuts=0;
  const options={library:directory,seed:false,accessEnvironment:{},
    listPrinters:async()=>[printer],
    submitPrint:async(config,filename,member)=>{
      assert.equal(config.color,'color');
      assert.equal(config.quality,'high');
      assert.equal(config.queue,printer.name);
      assert.ok(member.offset>0&&fs.existsSync(filename));
      if(failPrinting)throw Error('Fixture Epson disconnected during submission.');
      prints.push(config);
      return {status:'submitted',document:config.name};
    },
    nativeCutter:{available:true,
      discover:async()=>({devices:[]}),
      discoverPopOut:async()=>connected?[{id:device}]:[],
      probePopOut:async id=>({device:id,firmware,status:'unloaded'}),
      sessionPopOut:async(job,mode,signal,run)=>{
        if(interruptBeforeCut)throw Error('The USB input reader disconnected.');
        if(job.paths.length===7)assert.equal(digest(job),reverseHash);
        passes.push([mode,job.paths.length]);
        return run({registerPopOut:async()=>!failRegistration,cutPopOut:async()=>{
          if(holdCut)await delay(60000,null,{signal});
          cuts++;
          return {observed:true};
        }});
      }},
  };
  let app=createStudio(options);
  try{
    const origin=await app.listen(0);
    const {token}=await (await fetch(origin+'/api/bootstrap')).json();
    const headers={'X-Studio-Token':token,'Content-Type':'application/json',Origin:origin,'Sec-Fetch-Site':'same-origin'};
    async function post(route,body,status=200){
      const r=await fetch(origin+'/api/'+route,{method:'POST',headers,body:JSON.stringify(body)});
      const json=await r.json();
      assert.equal(r.status,status,JSON.stringify(json));
      return json;
    }
    const source=path.join(directory,'original.png');
    execFileSync(process.env.CARDFORGE_PYTHON||process.env.PYTHON||'python3',
      ['-c','from PIL import Image,ImageDraw;import sys;i=Image.new("RGB",(630,880),(15,15,15));ImageDraw.Draw(i).rectangle((28,28,600,851),fill="gold");i.save(sys.argv[1])',source],{windowsHide:true});
    const image='data:image/png;base64,'+fs.readFileSync(source,'base64');
    const imported=await post('print-imports',{name:'Imported card',front:image,back:image},201);
    const tray=await post('print-tray',{items:[{import_id:imported.id,quantity:7}]},201);
    assert.ok(tray.items[0].back_preview);
    await post('production/hardware',{queue:printer.name,confirmDriver:true});
    const request={...settings,face_mode:'backs',cut_printer:printer.name};
    const preview=await post('print/preview',request);
    assert.equal(preview.pages[0].cards.every(card=>card.face==='front'),true);
    const prepared=await post('print/pdf',{...request,cut_preview_signature:preview.signature});
    const batch=prepared.batch_id,native='production/native/'+batch+'/1',sheet='production/sheet/'+batch+'/1';
    const inspection='production/artwork-inspection/'+batch+'/1';
    const read=async()=>await (await fetch(origin+'/api/production/batch/'+batch)).json();
    const detail=await read();
    assert.equal(detail.artworkTrial,true);
    assert.equal((await post('production/artwork-batches',{}))[0].id,batch);
    await post(inspection,{confirm:true,result:'accepted'},400);
    assert.deepEqual(detail.artwork.methods,Array(7).fill('black'));
    assert.equal(detail.popOutBench,false);
    assert.equal(prints.length,0);
    const pdf=await fetch(origin+prepared.pages[0].view_url);
    assert.match(pdf.headers.get('content-type'),/^application\/pdf/);
    assert.equal(Buffer.from(await pdf.arrayBuffer()).subarray(0,5).toString(),'%PDF-');
    await post('production/print/'+batch+'/1',{side:'front',confirm:true});
    await post(sheet,{action:'printed',confirm:true});
    await post(sheet,{action:'loaded',confirm:true});
    const confirm={confirm:true,matlessSetup:true,wideClearance:true};
    await post(native,{...confirm,mode:'scan'},409);
    await post('production/popout-probe',{device});
    await post('production/popout-bench',{device,confirm:true});
    await post(native,{...confirm,mode:'trial'},400);
    await post(native,{...confirm,mode:'scan'},202);
    async function waitFor(state){
      for(let i=0;i<60;i++){if((await read()).sheets[0].state===state)return;await delay(10);}
      assert.fail('Did not reach '+state);
    }
    await waitFor('native-registered');
    await post(native,{...confirm,mode:'trial',wideClearance:false},400);
    await post(native,{...confirm,mode:'cut'},400);
    await post(native,{...confirm,mode:'trial'},202);
    await waitFor('native-await-inspection');
    await post(native,{...confirm,mode:'trial'},400);
    await post(inspection,{confirm:false,result:'accepted'},400);
    await post(inspection,{confirm:true,result:'accepted',notes:'Operator accepted appearance.'});
    assert.equal((await read()).sheets[0].state,'completed-operator');
    assert.equal(app.store.get("SELECT COUNT(*) AS n FROM cut_validations").n,0);
    assert.deepEqual({...app.store.get("SELECT status,measured_error FROM cut_native_jobs WHERE mode='trial' AND batch_id=?",batch)},
      {status:'artwork-accepted',measured_error:null});
    await post(inspection,{confirm:true,result:'accepted'},400);
    assert.deepEqual(passes,[['scan',7],['trial',7]]);
    assert.equal(prints.length,1);

    const fixturePreset=Buffer.alloc(100,2).toString('base64');
    const driver=new ProductionSettings(app.store).saveDriverPreset('koala-matless',printer,fixturePreset);
    const preset=driver.materials['koala-matless'].driverPreset;
    const job=await post('print/pdf',{...settings,cut_artwork_production:true,
      items:[{id:tray.items[0].id,quantity:9}],cut_printer:printer.name,artwork_material:'koala-260',
      cut_printer_settings:JSON.stringify([printer.driver,'Premium Photo Paper Glossy','high','color',false,100,false,preset])});
    const cut=sheetNumber=>'production/artwork-cut/'+job.batch_id+'/'+sheetNumber;
    const print=sheetNumber=>'production/print/'+job.batch_id+'/'+sheetNumber;
    const inspect=sheetNumber=>'production/artwork-inspection/'+job.batch_id+'/'+sheetNumber;
    const readJob=async()=>await (await fetch(origin+'/api/production/batch/'+job.batch_id)).json();
    const waitForSheet=async(number,state)=>{
      for(let i=0;i<60;i++){if((await readJob()).sheets[number-1].state===state)return;await delay(10);}
      assert.fail('Sheet did not reach '+state);
    };
    const jobDetail=await readJob();
    assert.equal(jobDetail.artworkProduction,true);
    assert.equal(jobDetail.reversePopOut,true);
    assert.equal(jobDetail.popOutOrder,'reverse-depth5-force12-card-two-left8-speed4');
    assert.equal(jobDetail.artworkPrinter,printer.name);
    assert.deepEqual(jobDetail.sheets.map(s=>s.cards.length),[7,2]);
    assert.equal((await post('production/artwork-hardware',{checkEmpty:true})).cutter,'ready');
    await post(cut(1),{confirm:true},400);
    const printing={side:'front',confirm:true};
    await post(cut(2),{confirm:true},400);
    await post(print(2),printing);
    assert.equal(prints.at(-1).driverSettings,fixturePreset);
    await post(print(2),printing,400);
    await post(cut(2),{confirm:false},400);
    await post(cut(2),{confirm:true},202);
    await waitForSheet(2,'native-await-inspection');
    assert.equal((await readJob()).sheets[0].state,'export-ready');
    await post(cut(2),{confirm:true},400);
    await post(inspect(2),{confirm:true,result:'accepted'});
    await post(print(1),printing);
    failRegistration=true;
    await post(cut(1),{confirm:true},202);
    await waitForSheet(1,'inspection-required');
    assert.equal(cuts,2);
    await post(cut(1),{confirm:true},400);
    await post('production/artwork-retry-registration/'+job.batch_id+'/1',{confirm:true});
    failRegistration=false;
    await post(cut(1),{confirm:true},202);
    await waitForSheet(1,'native-await-inspection');
    await post(cut(1),{confirm:true},400);
    await post(inspect(1),{confirm:true,result:'accepted'});
    assert.deepEqual(passes.slice(-3),[['trial',2],['trial',7],['trial',7]]);
    assert.equal(cuts,3);

    const recovery=await post('print/pdf',{...settings,cut_artwork_production:true,
      items:[{id:tray.items[0].id,quantity:3}],cut_printer:printer.name,
      cut_printer_settings:JSON.stringify([printer.driver,'Premium Photo Paper Glossy','high','color',false,100,false,preset])});
    const recoveryPrint='production/print/'+recovery.batch_id+'/1';
    const recoveryCut='production/artwork-cut/'+recovery.batch_id+'/1';
    const readRecovery=async()=>await (await fetch(origin+'/api/production/batch/'+recovery.batch_id)).json();
    failPrinting=true;
    await post(recoveryPrint,printing,400);
    assert.equal((await readRecovery()).sheets[0].printed_front,'uncertain');
    await post(recoveryCut,{confirm:true},400);
    failPrinting=false;
    await post(recoveryPrint,printing,400);
    await post(recoveryPrint,{...printing,confirmRetry:true});
    connected=false;
    await post(recoveryCut,{confirm:true},409);
    assert.equal((await readRecovery()).sheets[0].state,'export-ready');
    connected=true;
    const retry='production/artwork-retry-registration/'+recovery.batch_id+'/1';
    interruptBeforeCut=true;
    await post(recoveryCut,{confirm:true},202);
    for(let i=0;i<40&&(await readRecovery()).sheets[0].state!=='inspection-required';i++)await delay(10);
    assert.equal((await readRecovery()).sheets[0].retry_before_cut,true);
    await post(retry,{confirm:true},400);
    await post(retry,{confirm:true,uncut:true});
    assert.equal((await readRecovery()).sheets[0].state,'printed-confirmed');
    interruptBeforeCut=false;
    holdCut=true;
    await post(recoveryCut,{confirm:true},202);
    await post(recoveryCut,{confirm:true},400);
    await post('production/native-cancel/'+recovery.batch_id+'/1',{confirm:true});
    for(let i=0;i<40&&(await readRecovery()).sheets[0].state!=='inspection-required';i++)await delay(10);
    assert.equal((await readRecovery()).sheets[0].native_status,'interrupted');
    assert.equal((await readRecovery()).sheets[0].retry_before_cut,false);
    await post(retry,{confirm:true,uncut:true},400);
    assert.equal(cuts,3);

    const archived=Buffer.from(await (await fetch(origin+job.pages[1].view_url)).arrayBuffer());
    await app.close();
    app=createStudio(options);
    const reopened=await app.listen(0);
    const saved=await (await fetch(reopened+'/api/production/batch/'+job.batch_id)).json();
    assert.deepEqual(saved.sheets.map(s=>s.state),['completed-operator','completed-operator']);
    assert.equal(saved.artworkPrinter,printer.name);
    assert.deepEqual(Buffer.from(await (await fetch(reopened+job.pages[1].view_url)).arrayBuffer()),archived);
    const interrupted=await (await fetch(reopened+'/api/production/batch/'+recovery.batch_id)).json();
    assert.equal(interrupted.sheets[0].state,'inspection-required');
    const nextToken=(await (await fetch(reopened+'/api/bootstrap')).json()).token;
    const skipped=await fetch(reopened+'/api/production/artwork-skip/'+recovery.batch_id+'/1',{
      method:'POST',headers:{...headers,'X-Studio-Token':nextToken,Origin:reopened},body:JSON.stringify({confirm:true}),
    });
    assert.equal(skipped.status,200);
    assert.equal((await skipped.json()).sheets[0].state,'skipped');
    const removed=await fetch(reopened+'/api/production/remove-artwork-history/'+recovery.batch_id,{
      method:'POST',headers:{...headers,'X-Studio-Token':nextToken,Origin:reopened},body:JSON.stringify({confirm:true}),
    });
    assert.equal(removed.status,200);
    const remaining=await removed.json();
    assert.ok(remaining.some(entry=>entry.id===job.batch_id));
    assert.ok(!remaining.some(entry=>entry.id===recovery.batch_id));
    assert.equal((await fetch(reopened+'/api/production/batch/'+recovery.batch_id)).status,200);
    fs.appendFileSync(path.join(directory,'exports',job.batch_id+'.zip'),'damaged');
    assert.equal((await fetch(reopened+'/api/production/batch/'+job.batch_id)).status,409);
    assert.equal(cuts,3);
  }finally{
    await app.close();
    fs.rmSync(directory,{recursive:true,force:true});
  }
});
