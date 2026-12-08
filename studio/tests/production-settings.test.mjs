import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {ProductionSettings} from '../production-settings.mjs';
import {Store} from '../store.mjs';
import {createStudio} from '../server.mjs';
import {setTimeout as delay} from 'node:timers/promises';

const cutter='0123456789abcdef0123456789abcdef';
const firmware='Portrait 4 V1.05';
const printer={name:'Fixture ET-2900',driver:'Fixture Epson driver'};
const localDirectory=()=>fs.mkdtempSync(path.join(os.tmpdir(),'card-studio-production-'));

test('production settings restore durable defaults, import browser profiles once and preserve device trust on restart',()=>{
  const dir=localDirectory();
  let store=new Store(dir);
  try{
    let config=new ProductionSettings(store);
    const p=config.read();
    assert.deepEqual(Object.values(p.materials['koala-glossy']).slice(5,9),['5','20','3','1']);
    assert.equal(p.calibrationMaterial,'plain-paper');
    config.migrate({mode:'cut',active:'My old stock',profiles:[{name:'My old stock',settings:{cut_native_force:'13',cut_gap:'2'}}]});
    config.trust({device:cutter,firmware});
    config.checkedBlade({device:cutter,firmware});
    config.setPrinter(printer,true);
    store.close();store=new Store(dir);
    config=new ProductionSettings(store);
    let state=config.read();
    assert.equal(state.productionMode,'cut');
    assert.equal(state.productionMaterial,'koala-260');
    const imported=Object.keys(state.materials).find(id=>state.materials[id].name==='My old stock');
    assert.equal(state.materials[imported].cut_native_force,'13');
    assert.equal(state.queue,printer.name);
    assert.deepEqual(state.cutter,{id:cutter,firmware,bladeChecked:true});
    assert.equal(config.migrate({mode:'standard'}).productionMode,'cut');
    assert.throws(()=>config.update({revision:0,sides:'duplex'}),/changed/);
    state=config.update({revision:state.revision,profile:{id:imported,name:'Renamed paper',cut_native_depth:'11'}});
    assert.equal(state.materials[imported].cut_native_depth,undefined);
    config.trust({device:cutter,firmware:'Portrait 4 V1.06'});
    assert.equal(config.read().cutter.bladeChecked,false);
    store.run("UPDATE settings SET value='invalid' WHERE key='production_preferences'");
    assert.equal(config.read().unreadable,true);
    assert.throws(()=>config.setPrinter(printer),/backup/);
  }finally{store.close();fs.rmSync(dir,{recursive:true,force:true});}
});

test('empty-library calibration is low-ink, deduplicated and independent of production; printing is explicit and tracked by page',async()=>{
  const dir=localDirectory(),submissions=[];
  const pipeDevice='1'.repeat(32);
  const supervised=[];
  const nativeCutter={available:true,bench:false,discover:async()=>({devices:[{id:cutter,model:'Portrait 4'}]}),
    discoverPopOut:async()=>[{id:pipeDevice,model:'Portrait 4'}],
    probePopOut:async(id,signal)=>{
      assert.equal(id,pipeDevice);
      signal.throwIfAborted();
      return {device:id,firmware,status:'unloaded'};
    },
    sessionPopOut:async(job,mode,signal,run)=>{
      assert.equal(job.device,pipeDevice);
      assert.equal(job.paths.length,job.protocol.startsWith('portrait4-v105-letter-popout-wide')?7:1);
      if(job.protocol.endsWith('-reverse'))assert.deepEqual(job.paths[0][0],[3618,3858]);
      signal.throwIfAborted(); supervised.push(mode);
      return run({registerPopOut:async(_job,scanOnly)=>scanOnly===(mode==='scan'),cutPopOut:async()=>({observed:true})});
    },
    session:async(id,_signal,work)=>{
      assert.equal(id,cutter);
      return work({firmware:async()=>firmware,status:async()=>'ready',
        checkBlade:async job=>({commandedDepth:job.tool.depth,depthReadback:false}),
        register:async()=>true,cut:async()=>({observed:true})});
    }};
  const app=createStudio({library:dir,seed:false,accessEnvironment:{},nativeCutter,listPrinters:async()=>[printer],
    submitPrint:async(config,filename,member)=>{
      submissions.push(config);
      assert.equal(config.queue,printer.name);
      assert.equal(config.width,215.9);
      assert.equal(config.color,'grayscale');
      assert.ok(member.size>0&&fs.existsSync(filename));
      return {status:'submitted',document:config.name};
    }});
  try{
    const origin=await app.listen(0);
    const {token}=await (await fetch(origin+'/api/bootstrap')).json();
    async function post(route,body={},expected=200){
      const response=await fetch(origin+'/api/'+route,{method:'POST',
        headers:{'X-Studio-Token':token,'Content-Type':'application/json',Origin:origin,'Sec-Fetch-Site':'same-origin'},
        body:JSON.stringify(body)});
      const data=await response.json();
      assert.equal(response.status,expected,JSON.stringify(data));
      return data;
    }
    const found=await post('production/hardware');
    assert.equal(found.saved.queue,printer.name);
    assert.equal(found.saved.printerConfirmed,false);
    await post('production/hardware',{queue:printer.name,confirmDriver:true});
    assert.equal((await post('production/popout-devices')).devices[0].id,pipeDevice);
    assert.equal((await post('production/popout-probe',{device:pipeDevice})).status,'unloaded');
    await post('production/trust',{device:pipeDevice,confirm:true},400);
    const untrusted=await fetch(origin+'/api/production/popout-probe',{method:'POST',
      headers:{'X-Studio-Token':token,'Content-Type':'application/json',Origin:origin},
      body:JSON.stringify({device:pipeDevice})});
    assert.equal(untrusted.status,403);
    await post('production/probe',{device:cutter});
    await post('production/trust',{device:cutter,confirm:true});
    assert.equal((await post('production/blade-test',{depth:2,confirm:true})).depthReadback,false);
    assert.equal((await post('production/blade-observed',{depth:2,confirm:true})).cutter.bladeChecked,true);
    const [scale,same]=await Promise.all([post('calibration/prepare',{kind:'scale'}),post('calibration/prepare',{kind:'scale'})]);
    assert.equal(scale.id,same.id);
    assert.equal(scale.plan.pages[0].proof.box.w,100);
    assert.equal(scale.measurements.length,0);
    assert.equal(app.store.get('SELECT count(*) AS count FROM cut_batches').count,0);
    const pdf=await fetch(origin+scale.pages[0].view_url);
    assert.equal(pdf.headers.get('content-type'),'application/pdf');
    assert.equal(Buffer.from(await pdf.arrayBuffer()).subarray(0,5).toString(),'%PDF-');
    assert.equal(submissions.length,0);
    await post('calibration/print/'+scale.id+'/1',{confirm:true});
    const blocked=await post('calibration/print/'+scale.id+'/1',{confirm:true},400);
    assert.match(blocked.error,/previous print attempt/);
    assert.equal(submissions.length,1);
    assert.equal((await post('calibration/measure/'+scale.id,{width:'99.95',height:'100.03'})).measurements[0].width,99.95);
    const duplex=await post('calibration/prepare',{kind:'duplex'});
    assert.equal(duplex.pages.length,2);
    assert.match((await post('calibration/print/'+duplex.id+'/2',{confirm:true},400)).error,/first side/);
    await post('calibration/print/'+duplex.id+'/1',{confirm:true});
    await post('calibration/print/'+duplex.id+'/2',{confirm:true});
    const single=await post('calibration/prepare',{kind:'single'});
    assert.equal(single.plan.pages[0].cards.length,1);
    assert.equal(single.plan.diagnostic,'single');
    assert.equal(single.plan.settings.native.depth,2);
    const first=await post('calibration/test/'+single.id);
    const repeat=await post('calibration/test/'+single.id);
    const another=await post('calibration/test/'+single.id,{newAttempt:true});
    assert.equal(first.batch_id,repeat.batch_id);
    assert.notEqual(first.batch_id,another.batch_id);
    const record=await (await fetch(origin+'/api/production/batch/'+another.batch_id)).json();
    assert.equal(record.calibrationKind,'single');
    assert.equal(record.nativeBench,true);
    const registration=await post('calibration/prepare',{kind:'registration'});
    assert.equal(registration.plan.pages[0].cards.length,0);
    const optical=await post('calibration/test/'+registration.id);
    assert.match((await post('production/native/'+optical.batch_id+'/1',{mode:'trial',confirm:true},409)).error,/registration only/);
    const specimen=await post('calibration/prepare',{kind:'popout-specimen'});
    const marks=specimen.plan.pages[0].marks;
    assert.deepEqual(marks[0],{x:15.5,y:15,w:5.5,h:5.5});
    assert.equal(marks[2].x+marks[2].w/2,199.65);
    assert.equal(marks[4].y+marks[4].h/2,253.5);
    const {batch_id:run}=await post('calibration/test/'+specimen.id);
    const native='production/native/'+run+'/1',sheet='production/sheet/'+run+'/1';
    const confirm={confirm:true,matlessSetup:true};
    await post(sheet,{action:'printed',confirm:true});
    await post(sheet,{action:'loaded',confirm:true});
    await post(native,{...confirm,mode:'scan'},409);
    await post('production/popout-bench',{device:pipeDevice,confirm:true});
    await post(native,{...confirm,mode:'cut'},400);
    await post(native,{...confirm,mode:'trial'},400);
    await post(native,{mode:'scan',confirm:true},400);
    async function waitFor(state,batchId=run){
      for(let i=0;i<30;i++){
        const result=await (await fetch(origin+'/api/production/batch/'+batchId)).json();
        if(result.sheets[0].state===state)return;
        await delay(10);
      }
      assert.fail('The supervised bench did not reach '+state);
    }
    await post(native,{...confirm,mode:'scan'},202);
    await waitFor('native-registered');
    await post(native,{...confirm,mode:'trial'},202);
    await waitFor('native-await-inspection');
    await post(native,{...confirm,mode:'trial'},400);
    const inspected=await post('production/native-inspect/'+run+'/1',{confirm:true,width:63,height:88,trimError:.1,
      retained:false,throughCut:true,releasedCleanly:true,safeFeed:true,notes:'Clean card detached before unloading in the fixture.'});
    assert.equal(inspected.sheets[0].state,'inspection-required');
    assert.deepEqual(supervised,['scan','trial']);
    assert.equal(app.store.get("SELECT status FROM cut_native_jobs WHERE batch_id=? AND mode='trial'",run).status,'bench-review');
    await post('calibration/qualify/'+specimen.id,{},409);
    const wide=await post('calibration/prepare',{kind:'popout-wide-sheet'});
    assert.equal(wide.plan.pages[0].cards.length,7);
    const {batch_id:wideRun}=await post('calibration/test/'+wide.id);
    const wideNative='production/native/'+wideRun+'/1',wideSheet='production/sheet/'+wideRun+'/1';
    await post(wideSheet,{action:'printed',confirm:true});
    await post(wideSheet,{action:'loaded',confirm:true});
    await post(wideNative,{...confirm,wideClearance:true,mode:'trial'},400);
    await post(wideNative,{...confirm,mode:'scan'},202);
    await waitFor('native-registered',wideRun);
    assert.match((await post(wideNative,{...confirm,mode:'trial'},400)).error,/both pinch rollers/);
    await post(wideNative,{...confirm,wideClearance:true,mode:'cut'},400);
    await post(wideNative,{...confirm,wideClearance:true,mode:'trial'},202);
    await waitFor('native-await-inspection',wideRun);
    assert.deepEqual(supervised,['scan','trial','scan','trial']);
    assert.equal(app.store.get("SELECT path_count FROM cut_native_jobs WHERE batch_id=? AND mode='trial'",wideRun).path_count,7);
    await post('calibration/qualify/'+wide.id,{},409);
    const partial=await post('calibration/prepare',{kind:'popout-wide-sheet',parts:6});
    await post('calibration/test/'+partial.id,{reversePopOut:true},400);
    const {batch_id:reverseRun}=await post('calibration/test/'+wide.id,{reversePopOut:true});
    assert.notEqual(reverseRun,wideRun);
    assert.equal((await post('calibration/test/'+wide.id)).batch_id,wideRun);
    const reversed=await (await fetch(origin+'/api/production/batch/'+reverseRun)).json();
    assert.equal(reversed.reversePopOut,true);
    const reverseNative='production/native/'+reverseRun+'/1',reverseSheet='production/sheet/'+reverseRun+'/1';
    await post(reverseSheet,{action:'printed',confirm:true});
    await post(reverseSheet,{action:'loaded',confirm:true});
    await post(reverseNative,{...confirm,wideClearance:true,mode:'trial'},400);
    await post(reverseNative,{...confirm,mode:'scan'},202);
    await waitFor('native-registered',reverseRun);
    await post(reverseNative,{...confirm,wideClearance:true,mode:'trial'},202);
    await waitFor('native-await-inspection',reverseRun);
    assert.deepEqual(supervised,['scan','trial','scan','trial','scan','trial']);
    assert.equal(app.store.get("SELECT protocol FROM cut_native_jobs WHERE batch_id=? AND mode='trial'",reverseRun).protocol,
      'portrait4-v105-letter-popout-wide-reverse');
    const selection={popOutOrder:'top-row-speed2'};
    await post('calibration/test/'+partial.id,selection,400);
    await post('calibration/test/'+specimen.id,selection,400);
    await post('calibration/test/'+wide.id,{popOutOrder:'unsupported'},400);
    const {batch_id:speed2Run}=await post('calibration/test/'+wide.id,selection);
    assert.notEqual(speed2Run,wideRun);
    assert.notEqual(speed2Run,reverseRun);
    assert.equal((await post('calibration/test/'+wide.id)).batch_id,wideRun);
    const trial=await (await fetch(origin+'/api/production/batch/'+speed2Run)).json();
    assert.equal(trial.popOutOrder,'top-row-speed2');
    const speed2Native='production/native/'+speed2Run+'/1',speed2Sheet='production/sheet/'+speed2Run+'/1';
    await post(speed2Sheet,{action:'printed',confirm:true});
    await post(speed2Sheet,{action:'loaded',confirm:true});
    // A successful registration on a prior speed-3 attempt cannot authorize this copy.
    await post(speed2Native,{...confirm,wideClearance:true,mode:'trial'},400);
    await post(speed2Native,{...confirm,mode:'scan'},202);
    await waitFor('native-registered',speed2Run);
    await post(speed2Native,{...confirm,mode:'trial'},400);
    await post(speed2Native,{...confirm,wideClearance:true,mode:'cut'},400);
    await post(speed2Native,{...confirm,wideClearance:true,mode:'trial'},202);
    await waitFor('native-await-inspection',speed2Run);
    await post(speed2Native,{...confirm,wideClearance:true,mode:'trial'},400);
    assert.deepEqual(supervised,['scan','trial','scan','trial','scan','trial','scan','trial']);
    assert.equal(app.store.get("SELECT protocol FROM cut_native_jobs WHERE batch_id=? AND mode='trial'",speed2Run).protocol,
      'portrait4-v105-letter-popout-wide-top-row-speed2');
    await post('calibration/qualify/'+wide.id,{},409);
    await post('calibration/archive/'+scale.id);
    assert.equal((await post('calibration/history')).some(a=>a.id===scale.id),false);
  }finally{await app.close();fs.rmSync(dir,{recursive:true,force:true});}
});

test('Koala preference upgrade runs once and preserves a deliberate material and bleed choice',()=>{
  const dir=localDirectory(),store=new Store(dir);
  try{
    const config=new ProductionSettings(store);
    const old={...config.read(),version:1,revision:4,productionMaterial:'koala-matless',
      queue:printer.name,printerDriver:printer.driver,artworkBleed:{'koala-260':2.5}};
    delete old.materialMigration;
    store.run('INSERT INTO settings(key,value) VALUES(?,?)','production_preferences',JSON.stringify(old));
    const upgraded=config.read();
    assert.equal(upgraded.revision,5);
    assert.equal(upgraded.queue,printer.name);
    assert.equal(upgraded.productionMaterial,'koala-260');
    assert.deepEqual(upgraded.artworkBleed,{});
    assert.equal(upgraded.materials['koala-matless'].cut_native_force,'20');
    assert.equal(upgraded.materials['koala-260'].cut_native_force,'12');
    config.update({revision:5,productionMaterial:'koala-matless',artworkBleedMaterial:'koala-260',artworkBleed:.8});
    const reopened=new ProductionSettings(store).read();
    assert.equal(reopened.productionMaterial,'koala-matless');
    assert.equal(reopened.artworkBleed['koala-260'],.8);
    assert.throws(()=>config.update({revision:6,artworkBleedMaterial:'koala-260',artworkBleed:.55}),/increments/);
    config.update({revision:6,artworkBleedMaterial:'koala-260',artworkBleed:null});
    assert.deepEqual(config.read().artworkBleed,{});
  }finally{store.close();fs.rmSync(dir,{recursive:true,force:true});}
});
