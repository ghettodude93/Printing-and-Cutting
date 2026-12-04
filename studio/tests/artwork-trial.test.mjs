import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {setTimeout as delay} from 'node:timers/promises';
import {createStudio} from '../server.mjs';
import {makeWidePopOutJob,planCut} from '../print-cut.mjs';
import {PortraitProtocol} from '../portrait4.mjs';
import {compilePopOutPaths,REVERSE_POP_OUT_PROFILE} from '../portrait4-popout.mjs';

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

test('imported artwork renders, previews, queues to Epson and cuts only through the supervised reverse gate',async()=>{
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),'card-studio-artwork-'));
  const printer={name:'Epson ET-2900 fixture',driver:'Fixture'};
  const passes=[],prints=[];
  const app=createStudio({library:directory,seed:false,accessEnvironment:{},
    listPrinters:async()=>[printer],
    submitPrint:async(config,filename,member)=>{
      assert.equal(config.color,'color');
      assert.equal(config.quality,'high');
      assert.equal(config.queue,printer.name);
      assert.ok(member.offset>0&&fs.existsSync(filename));
      prints.push(config);
      return {status:'submitted',document:config.name};
    },
    nativeCutter:{available:true,
      discover:async()=>({devices:[]}),
      probePopOut:async id=>({device:id,firmware,status:'unloaded'}),
      sessionPopOut:async(job,mode,_signal,run)=>{
        assert.equal(digest(job),reverseHash);
        passes.push(mode);
        return run({registerPopOut:async()=>true,cutPopOut:async()=>({observed:true})});
      }},
  });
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
    const read=async()=>await (await fetch(origin+'/api/production/batch/'+batch)).json();
    const detail=await read();
    assert.equal(detail.artworkTrial,true);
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
    assert.deepEqual(passes,['scan','trial']);
    assert.equal(prints.length,1);
  }finally{
    await app.close();
    fs.rmSync(directory,{recursive:true,force:true});
  }
});
