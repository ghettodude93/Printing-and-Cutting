import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {setTimeout as delay} from 'node:timers/promises';
import {Store} from '../store.mjs';
import {Production} from '../production.mjs';
import {planCut,simulationJob} from '../print-cut.mjs';
import {PortraitProtocol,ReplyFrames,makeNativeJob,nativeTool} from '../portrait4.mjs';

// GPGL frames derived from the cited Sangala source and the space-padded
// Inkscape registration implementation. Firmware is a synthetic fixture.
const cutter='8d2fa7600602ff157cde26811464757d';
const firmware='Portrait 4 V9.99';
const settings={cut_layout:'custom',cut_capacity:1,cut_native:true,cut_cutter:cutter,
  cut_firmware:firmware,cut_sku:'Test paper',cut_mat:'Test mat',cut_tool:'Test blade',
  cut_driver:'Test driver',cut_printer_settings:'100%',cut_tool_settings:'Test force and speed',
  cut_calibration_ref:'Test proof'};
const fixture=(overrides={})=>planCut({...settings,...overrides},[
  {id:'specific-version',name:'Synthetic test card',quantity:1,image_path:'fixture.png'}
]);
const jobFor=plan=>makeNativeJob(plan,1,simulationJob(plan,1));
const end='\x03';
const fg=['FG'+end,[firmware+'   '+end]];
const status=value=>['\x1b\x05',[value+end]];
const framed=value=>value.split('|').join(end)+end;
const start=[fg,status('0'),['\x1b\x04',[]],fg,[framed('TG11|FN0|TB50,0|\\0,0|Z6096,4318'),[]]];
const tools=[framed('FX10,1|TJ0|!4,1|FC0,1,1|FE0,1|FF1,0,1|FF1,1,1|FX10,1|TJ3|FC18,1,1'),[]];
const scan=(responses,span='4952,3682')=>[status('0'),[framed('TB50,0|TB99|TB52,2|TB51,400|TB53,10|TB55,1'),[]],
  [framed('TB123,'+span+',118,-482'),responses]];

function transcript(steps,controller=new AbortController()){
  const packets=[],writes=[];
  const line={
    async write(bytes){
      const text=bytes.toString('ascii');
      writes.push(text);
      const [expected,replies]=steps.shift()??[];
      assert.equal(text,expected);
      packets.push(...replies.map(s=>Buffer.from(s)));
    },
    async read(){
      if(packets.length)return packets.shift();
      await delay(1,undefined,{signal:controller.signal});
      return null;
    }
  };
  // The timer between motion polls can be delayed by the Windows test runner.
  // Use the native movement deadline when testing the reply sequence.
  return {protocol:new PortraitProtocol(line,controller.signal,{replyMs:80,scanMs:80,pollMs:1}),
    together:()=>assert.equal(steps.length,0),writes};
}

test('ETX framing supports fragmented and coalesced frames without trimming registration whitespace',()=>{
  const reader=new ReplyFrames();
  reader.push(Buffer.from('   '));
  assert.equal(reader.next(),undefined);
  reader.push(Buffer.from(' 0\x030\x031'));
  assert.equal(reader.next(),'    0');
  assert.equal(reader.next(),'0');
  assert.equal(reader.pending,true);
  reader.push(Buffer.from('\x03'));
  assert.equal(reader.next(),'1');
  assert.equal(reader.pending,false);
  assert.throws(()=>reader.push(Buffer.from([255])),/framing/);
});

test('native serialization uses the immutable mat paths, 20 units/mm, Y first and one origin subtraction',()=>{
  const plan=fixture({cut_preset:'custom',cut_width:63,cut_height:88,cut_radius:0,cut_placements:[{x:45,y:55,rotation:0}]});
  const job=jobFor(plan);
  assert.equal(job.device,cutter);
  assert.deepEqual(job.span,[4952,3682]);
  assert.deepEqual(job.paths[0],['M782,582','D782,1842','D2542,1842','D2542,582','D782,582','M782,582']);
  const landscape=jobFor(fixture({paper:'A4',cut_landscape:true}));
  assert.deepEqual(landscape.span,[5304,3564]);
  assert.ok(landscape.paths[0].filter(c=>c.startsWith('D')).length>24);
  const invalid=simulationJob(plan,1);
  invalid.paths[0][1]=[1,1];
  assert.throws(()=>makeNativeJob(plan,1,invalid),/registration frame/);
  const duplicate=simulationJob(plan,1);
  duplicate.paths.push(duplicate.paths[0]);
  assert.throws(()=>makeNativeJob(plan,1,duplicate),/overlap/);
  assert.throws(()=>jobFor(fixture({cut_inset:10})),/native bench registration profile/);
  assert.throws(()=>nativeTool({force:21}),/force/);
});

test('non-motion probe issues only FG and ENQ and rejects an incompatible firmware identity',async()=>{
  const link=transcript([fg,status('2')]);
  assert.equal(await link.protocol.firmware(),firmware);
  assert.equal(await link.protocol.status(),'unloaded');
  link.together();
  const bad=transcript([['FG'+end,['CAMEO 4 V1.05'+end]]]);
  await assert.rejects(bad.protocol.firmware(),/firmware/);
});

test('registration-only is source-framed and never authorizes cutting even on acknowledgement',async()=>{
  const job=jobFor(fixture());
  const link=transcript([...start,...scan(['  ','  0'+end])]);
  assert.equal(await link.protocol.register(job,true),true);
  await assert.rejects(link.protocol.cut(job),/Successful optical/);
  link.together();
  assert.equal(link.writes.some(line=>line.includes('FX')||line.includes('TF')),false);
});

test('compact registration uses supported length and thickness with paper-specific Portrait offsets',async()=>{
  const job=jobFor(fixture({cut_inset:10,cut_arm:10}));
  assert.equal(job.compact,true);
  assert.deepEqual(job.span,[5188,3918]);
  assert.deepEqual(jobFor(fixture({paper:'A4',cut_inset:10,cut_arm:10})).span,[5540,3800]);
  const link=transcript([...start,status('0'),[framed('TB50,0|TB99|TB52,2|TB51,200|TB53,10|TB55,1'),[]],
    [framed('TB123,5188,3918,0,-600'),['    0'+end]]]);
  assert.equal(await link.protocol.register(job,true),true);
  link.together();
});

test('AutoBlade bench serializes a slot-one depth command after a recognized tool and requires a motion transition',async()=>{
  const v105='Portrait 4 V1.05',job={firmware:v105,tool:{depth:5}},readVersion=['FG'+end,[v105+end]];
  const setup=[readVersion,status('0'),['\x1b\x04',[]],readVersion,start.at(-1),status('0')];
  const tool=value=>['\x1b\x15',[value+end]];
  const depth=['TF5,1'+end,[]];
  const success=transcript([...setup,tool(' 2, 0'),depth,status('1'),status('0')]);
  assert.deepEqual(await success.protocol.checkBlade(job),{commandedDepth:5,depthReadback:false});
  success.together();
  const wrongTool=transcript([...setup,tool('0')]);
  await assert.rejects(wrongTool.protocol.checkBlade(job),/identify an AutoBlade/);
  wrongTool.together();
  const idle=transcript([...setup,tool('2'),depth,status('0')]);
  await assert.rejects(idle.protocol.checkBlade(job),/did not report blade adjustment movement/);
  idle.together();
  const stuck=transcript([status('1')]);
  await assert.rejects(stuck.protocol.waitReady(true,0),/did not return to ready/);
  stuck.together();
  const mismatch=transcript([fg]);
  await assert.rejects(mismatch.protocol.checkBlade(job),/differs/);
  assert.throws(()=>nativeTool({depth:11}),/1–10/);
});

test('AutoBlade command completes before registration and a depth failure blocks optical scan and cutting',async()=>{
  const v105='Portrait 4 V1.05',readVersion=['FG'+end,[v105+end]];
  const job=jobFor(fixture({cut_firmware:v105,cut_native_depth:5}));
  const sequence=[readVersion,status('0'),['\x1b\x04',[]],readVersion,start.at(-1),tools,status('0'),
    ['\x1b\x15',['2'+end]],['TF5,1'+end,[]]];
  const confirmed=transcript([...sequence,status('1'),status('0'),...scan(['    0'+end])]);
  assert.equal(await confirmed.protocol.register(job),true);
  confirmed.together();
  const unconfirmed=transcript([...sequence,status('0')]);
  await assert.rejects(unconfirmed.protocol.register(job),/adjustment movement/);
  await assert.rejects(unconfirmed.protocol.cut(job),/Successful optical/);
  unconfirmed.together();
});

test('registration distinguishes padded acknowledgement, bad marks, bare idle and unexpected extra framing',async()=>{
  const job=jobFor(fixture());
  for(const [replies,match] of [
    [['    1'+end],null],
    [['0'+end],/Ambiguous/],
    [['    0'+end+'0'+end],/Ambiguous/],
    [[],/timed out/]
  ]){
    const link=transcript([...start,tools,...scan(replies)]);
    if(match)await assert.rejects(link.protocol.register(job),match);
    else assert.equal(await link.protocol.register(job),false);
    await assert.rejects(link.protocol.cut(job),/Successful optical/);
    link.together();
  }
});

test('native cutting requires acknowledged scan, preserves command bytes and demands moving-to-ready',async()=>{
  const job=jobFor(fixture({cut_radius:0}));
  for(const statusFrames of [[status('1'),status('0')],[status('0')]]){
    const link=transcript([...start,tools,...scan(['    0'+end]),status('0'),
      [framed(job.paths[0].join('|')),[]],...statusFrames]);
    assert.equal(await link.protocol.register(job),true);
    assert.equal((await link.protocol.cut(job)).observed,statusFrames.length===2);
    await assert.rejects(link.protocol.cut(job),/Successful optical/);
    link.together();
  }
});

test('protocol rejects unknown status and propagates a disconnect or explicit cancellation',async()=>{
  const unknown=transcript([status('3')]);
  await assert.rejects(unknown.protocol.status(),/Unexpected/);
  const controller=new AbortController();
  const disconnected=new PortraitProtocol({
    write:async()=>{},read:async()=>{throw Error('USB disconnected');}
  },controller.signal);
  await assert.rejects(disconnected.status(),/disconnected/);
  const link=transcript([['FG'+end,[]]],controller);
  const read=link.protocol.firmware();
  controller.abort();
  await assert.rejects(read,{name:'AbortError'});
});

test('native queue claims, bench gates, measured qualification, validated layouts and cancellation survive separate attempts',async()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'portrait-native-'));
  const store=new Store(dir);
  let count=0,defer=false,bad=false;
  const driver={available:true,bench:true,session:async(device,signal,work)=>{
    assert.equal(device,cutter);
    return work({register:async()=>{
      if(defer)await delay(10000,undefined,{signal});
      return !bad;
    },cut:async()=>{count++;return {observed:true};}});
  }};
  const p=new Production(store,driver),plan=fixture(),job=jobFor(plan);
  function ready(batchPlan=plan){
    const id=randomUUID();
    p.register(id,'Trial',{kind:'fixture'},batchPlan,'fixture-hash');
    p.change(id,1,{action:'printed',confirm:true});
    p.change(id,1,{action:'loaded',confirm:true});
    return id;
  }
  async function native(id,mode){
    p.beginNative(id,1,{mode,confirm:true},job);
    await p.activeNative?.done;
    return p.detail(id).sheets[0];
  }
  const evidence={physical:true,without_tape:true,trials:3,trim_error:.2,alignment_error:.2,notes:'Measured three distinct results'};
  try{
    const first=ready(),second=ready();
    const compactPlan=fixture({cut_inset:10,cut_arm:10}),compact=jobFor(compactPlan),compactBatch=ready(compactPlan);
    assert.throws(()=>p.beginNative(compactBatch,1,{mode:'scan',confirm:true},compact),/standard-mark trial/);
    assert.throws(()=>p.beginNative(first,1,{mode:'cut',confirm:true},job),/exact layout/);
    assert.throws(()=>p.beginNative(first,1,{mode:'trial',confirm:true},job),/registration-only/);
    driver.bench=false;
    assert.throws(()=>p.beginNative(first,1,{mode:'scan',confirm:true},job),/bench gate/);
    driver.bench=true;
    bad=true;
    assert.equal((await native(second,'scan')).state,'inspection-required');
    assert.equal(count,0);
    bad=false;
    assert.equal((await native(first,'scan')).state,'native-registered');
    assert.equal(count,0);
    assert.equal((await native(first,'trial')).state,'native-await-inspection');
    assert.throws(()=>p.beginNative(first,1,{mode:'trial',confirm:true},job),/exact sheet/);
    const measure=id=>p.measureNative(id,1,{confirm:true,trimError:.1,notes:'Measured all edges and inspected complete cut'});
    measure(first);
    assert.equal(p.nativeQualified(job),true);
    assert.throws(()=>p.saveValidation(plan,evidence),/native results/);
    for(const _ of [1,2]){
      const id=ready();
      assert.equal((await native(id,'trial')).state,'native-await-inspection');
      measure(id);
    }
    assert.equal(p.saveValidation(plan,evidence).native,true);
    assert.throws(()=>p.beginNative(compactBatch,1,{mode:'cut',confirm:true},compact),/exact layout/);
    driver.bench=false;
    const production=ready();
    assert.equal((await native(production,'cut')).state,'native-await-inspection');
    assert.equal(p.measureNative(production,1,{confirm:true}).sheets[0].state,'completed-operator');
    const cancelled=ready();
    defer=true;
    p.beginNative(cancelled,1,{mode:'cut',confirm:true},job);
    assert.throws(()=>p.beginNative(ready(),'1',{mode:'cut',confirm:true},job),/operation|finish/);
    const running=p.activeNative.done;
    p.cancelNative(cancelled,1,true);
    await running;
    assert.equal(p.detail(cancelled).sheets[0].state,'inspection-required');
    assert.equal(count,4);
    store.run("UPDATE cut_sheets SET state='native-cutting' WHERE batch_id=?",second);
    p.recover();
    assert.equal(p.detail(second).sheets[0].state,'inspection-required');
  }finally{await p.close();store.close();fs.rmSync(dir,{recursive:true,force:true});}
});
