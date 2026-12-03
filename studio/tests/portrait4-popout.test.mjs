import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import fs from 'node:fs';
import test from 'node:test';
import {setTimeout as delay} from 'node:timers/promises';
import {checkPopOutSheetPaths,cutPolyline,makeWidePopOutJob,planCut} from '../print-cut.mjs';
import {PortraitProtocol} from '../portrait4.mjs';
import {POP_OUT_PROFILE,WIDE_POP_OUT_PROFILE,REVERSE_POP_OUT_PROFILE,TOP_ROW_SPEED2_POP_OUT_PROFILE,compilePopOutPaths,popOutDrawFrame} from '../portrait4-popout.mjs';

const evidence=JSON.parse(fs.readFileSync(new URL('../../tests/fixtures/portrait4-popout-frida.json',import.meta.url)));
const bytesFor=item=>Buffer.from(item.hex.replaceAll(' ',''),'hex');
const transfer=sequence=>bytesFor(evidence.transfers.find(item=>item.sequence===sequence));
const wideEvidence=JSON.parse(fs.readFileSync(new URL('../../tests/fixtures/portrait4-wide-popout-frida.json',import.meta.url)));
const wideTransfer=sequence=>bytesFor(wideEvidence.transfers.find(item=>item.sequence===sequence));
const frame=(...records)=>Buffer.from(records.join('\x03')+'\x03','ascii');
const status=value=>[Buffer.from([27,5]),[frame(value)]];
const firmware=[frame('FG'),[transfer(6)]];
const points=cutPolyline({x:22,y:22,w:63,h:88},2.5).map(([x,y])=>[Math.round(y*20),Math.round(x*20)]);
const job={profile:POP_OUT_PROFILE.id,firmware:POP_OUT_PROFILE.firmware,tool:POP_OUT_PROFILE.tool,paths:[points]};

function records(packets){
  const bytes=Buffer.concat(packets),result=[];
  assert.equal(bytes.at(-1),3);
  let start=0;
  for(let i=0;i<bytes.length;i++)if(bytes[i]===3){result.push(bytes.subarray(start,i));start=i+1;}
  return result;
}

function deltas(record){
  const width=record[2]===49?2:3,result=[];
  for(let i=3;i<record.length;i+=width){
    const [a,b,c]=record.subarray(i,i+width);
    if(width===2)result.push([a-144,b-144]);
    else{
      const index=a-32+(b-32)*224+(c-32)*224*224;
      result.push([index%3352-1676,Math.floor(index/3352)-1676]);
    }
  }
  return result;
}

function transcript(expected,overrides={}){
  const packets=[];
  const signal=new AbortController();
  const protocol=new PortraitProtocol({
    async write(bytes){
      const next=expected.shift();
      assert.ok(next,`Unexpected USB write ${bytes.toString('hex')}`);
      assert.deepEqual(bytes,next[0]);
      packets.push(...next[1]);
    },
    async read(){if(packets.length)return packets.shift();await delay(1);return null;}
  },signal.signal,{replyMs:100,scanMs:160,pollMs:1,moveMs:100,popOutMoveMs:100,...overrides});
  return {protocol,signal,done:()=>assert.equal(expected.length,0)};
}

const start=()=>[firmware,status('0'),[transfer(1152),[]],[transfer(1154),[]],[transfer(1156),[]]];
const registered=()=>[...start(),[Buffer.from([27,5]),[Buffer.from('1\x03  '),Buffer.from('  0\x03')]],status('0'),status('0')];
const toolSetup=()=>[status('0'),[Buffer.from([27,21]),[frame(' 2, 0')]],
  [transfer(1228),[]],[transfer(1234),[]],[transfer(1236),[]],status('0')];

test('binary encoding round-trips every captured relative draw record',()=>{
  const captured=evidence.transfers.filter(t=>t.direction==='out'&&t.sequence>=1246&&t.sequence<=1314);
  const draw=records(captured.map(bytesFor)).filter(token=>token.subarray(0,2).equals(Buffer.from('BE')));
  assert.equal(draw.length,191);
  for(const token of draw)assert.deepEqual(popOutDrawFrame(deltas(token)),Buffer.concat([token,Buffer.from([3])]));
});

test('full-size contours use closed 63 x 88 mm rounded paths and 2 mm retaining sections',()=>{
  const packets=compilePopOutPaths(job.paths),commands=records(packets);
  assert.ok(packets.every(packet=>packet.length<=128&&packet.at(-1)===3));
  assert.equal(commands.filter(t=>t[0]===77).length,1);
  const startPoint=commands.find(t=>t[0]===77).toString('ascii').slice(1).split(',').map(Number);
  let point=startPoint,retaining=false;
  const trace=[point],tabs=[];
  for(const token of commands){
    if(token.subarray(0,2).equals(Buffer.from('ZF'))){
      retaining=token.toString('ascii')==='ZF95,1';
      if(retaining)tabs.push(0);
    }else if(token[0]===66){
      for(const [feed,carriage] of deltas(token)){
        point=[point[0]+feed,point[1]+carriage];trace.push(point);
        if(retaining)tabs[tabs.length-1]+=Math.hypot(feed,carriage);
      }
    }
  }
  assert.deepEqual(point,startPoint);
  const feed=trace.map(p=>p[0]),carriage=trace.map(p=>p[1]);
  assert.equal(Math.max(...feed)-Math.min(...feed),1760);
  assert.equal(Math.max(...carriage)-Math.min(...carriage),1260);
  assert.equal(tabs.length,13);
  assert.ok(tabs.every(length=>Math.abs(length-40)<2));
  assert.ok(trace.filter(([y,x])=>y>440&&y<490&&x>440&&x<490).length>1);
});

test('saved partial sheet preflight compiles only actual paths and rejects out-of-bounds or duplicate paths',()=>{
  const input={cut_media_handling:'matless-popout',cut_layout:'custom',cut_capacity:2,
    cut_placements:[{x:40,y:45,rotation:0},{x:110,y:45,rotation:0}]};
  const plan=planCut(input,[{id:'test',name:'Test card',quantity:1,image_path:'fixture.png'}]);
  assert.equal(checkPopOutSheetPaths(plan,1).paths,1);
  assert.throws(()=>compilePopOutPaths([points,points]),/overlap/);
  assert.throws(()=>compilePopOutPaths([points.map(([y,x])=>[y+4700,x])]),/envelope/);
  assert.throws(()=>compilePopOutPaths([points.slice(0,-1)]),/close/);
});

const wideInput={cut_media_handling:'matless-popout',cut_registration:'manual',cut_inset:10,cut_arm:10};
function widePlan(quantity){
  const profile=WIDE_POP_OUT_PROFILE;
  return {...planCut({...wideInput,cut_layout:'custom',cut_capacity:7,cut_placements:profile.slots},
    [{id:'test',name:'Test card',quantity}],[],{popOutWide:true}),diagnostic:profile.diagnostic};
}

test('captured wide frame fits seven full-size cards, preserves marks, and checks every saved trim',()=>{
  const profile=WIDE_POP_OUT_PROFILE,device='1'.repeat(32);
  const trial=planCut({...wideInput,cut_layout:'8'},[],[],{popOutWide:true,allowAlternative:true});
  assert.equal(trial.maximum_trial,7);
  assert.equal(trial.unavailable,true);
  const plan=widePlan(7),marks=plan.pages[0].marks;
  assert.deepEqual(marks[0],{x:10,y:10,w:5.5,h:5.5});
  assert.equal(marks[2].x+marks[2].w/2-10,profile.span[1]/20);
  assert.equal(marks[4].y+marks[4].h/2-10,profile.span[0]/20);
  const full=makeWidePopOutJob(plan,1,device);
  const partial=makeWidePopOutJob(widePlan(2),1,device);
  assert.deepEqual(partial.paths,full.paths.slice(0,2));
  for(const [index,path] of full.paths.entries()){
    const extents=path[0].map((_,axis)=>Math.max(...path.map(point=>point[axis]))-Math.min(...path.map(point=>point[axis])));
    assert.deepEqual(extents,index<3?[1760,1260]:[1260,1760]);
    assert.ok(path.every(point=>point.every((coordinate,axis)=>coordinate>=10&&coordinate<=profile.bounds[axis]-10)));
  }
  assert.throws(()=>compilePopOutPaths(full.paths),/envelope/);
  plan.sheets[0].sheet_trims[0].x+=1;
  assert.throws(()=>makeWidePopOutJob(plan,1,device),/match/);
});

test('wide native session sends the captured registration and work boundary and recognizes the padded result',async()=>{
  const profile=WIDE_POP_OUT_PROFILE,job=makeWidePopOutJob(widePlan(7),1,'1'.repeat(32));
  const packets=compilePopOutPaths(job.paths,profile);
  const setup=[[frame('FG'),[wideTransfer(22)]],status('0'),...[1732,1734,1736].map(s=>[wideTransfer(s),[]])];
  const replies=[...setup,[Buffer.from([27,5]),[wideTransfer(1798),wideTransfer(1802)]],status('0'),status('0'),
    [Buffer.from([27,21]),[frame(' 2, 0')]],...[1804,1810,1812].map(s=>[wideTransfer(s),[]]),status('0'),
    ...packets.map(packet=>[packet,[]]),status('1'),status('0'),[wideTransfer(2016),[]],status('0'),
    [wideTransfer(2022),[]],status('0'),[wideTransfer(2032),[]],status('1'),status('0')];
  const {protocol,done}=transcript(replies);
  assert.equal(await protocol.registerPopOut(job),true);
  assert.deepEqual(await protocol.cutPopOut(job),{observed:true});
  await assert.rejects(protocol.cutPopOut(job),/successful optical/);
  done();
});

test('reverse order changes only complete contour order on an unmodified full proof',()=>{
  const plan=widePlan(7),device='1'.repeat(32);
  const original=makeWidePopOutJob(plan,1,device);
  const reverse=makeWidePopOutJob(plan,1,device,{reverse:true});
  assert.equal(reverse.protocol,REVERSE_POP_OUT_PROFILE.id);
  assert.equal(reverse.signature,original.signature);
  assert.deepEqual(reverse.paths,original.paths.toReversed());
  const originalBlocks=original.paths.map(path=>Buffer.concat(compilePopOutPaths([path],WIDE_POP_OUT_PROFILE)));
  assert.deepEqual(Buffer.concat(compilePopOutPaths(reverse.paths,REVERSE_POP_OUT_PROFILE)),Buffer.concat(originalBlocks.toReversed()));
  assert.throws(()=>makeWidePopOutJob(widePlan(6),1,device,{reverse:true}),/original supervised wide/);
  assert.throws(()=>makeWidePopOutJob(plan,2,device,{reverse:true}),/original supervised wide/);
});

test('the speed-2 trial uses only the approved full proof and preserves every contour and bridge byte',()=>{
  const plan=widePlan(7),device='1'.repeat(32),selection={order:'top-row-speed2'};
  const original=makeWidePopOutJob(plan,1,device);
  const trial=makeWidePopOutJob(plan,1,device,selection);
  const profile=TOP_ROW_SPEED2_POP_OUT_PROFILE;
  const order=[7,6,5,4,1,2,3];
  assert.equal(trial.protocol,profile.id);
  assert.equal(trial.signature,original.signature);
  assert.deepEqual(trial.tool,{...original.tool,speed:2});
  assert.equal(original.tool.speed,3);
  assert.deepEqual(trial.paths,order.map(card=>original.paths[card-1]));
  const originalBlocks=original.paths.map(path=>Buffer.concat(compilePopOutPaths([path],WIDE_POP_OUT_PROFILE)));
  assert.deepEqual(Buffer.concat(compilePopOutPaths(trial.paths,profile)),Buffer.concat(order.map(card=>originalBlocks[card-1])));
  assert.throws(()=>makeWidePopOutJob(widePlan(6),1,device,selection),/original supervised wide/);
  assert.throws(()=>makeWidePopOutJob(plan,2,device,selection),/original supervised wide/);
  plan.pages[0].cards[0].rotation=90;
  assert.throws(()=>makeWidePopOutJob(plan,1,device,selection),/must match/);
});

test('speed 2 is set twice in the captured Pop Out setup order, after registration and before drawing',async()=>{
  const profile=TOP_ROW_SPEED2_POP_OUT_PROFILE;
  const job=makeWidePopOutJob(widePlan(7),1,'1'.repeat(32),{order:'top-row-speed2'});
  const setup=[[frame('FG'),[wideTransfer(22)]],status('0'),...[1732,1734,1736].map(s=>[wideTransfer(s),[]])];
  const register=[...setup,[Buffer.from([27,5]),[wideTransfer(1798),wideTransfer(1802)]],status('0')];
  const draw=compilePopOutPaths(job.paths,profile).map(packet=>[packet,[]]);
  const replies=[...register,status('0'),[Buffer.from([27,21]),[frame(' 2, 0')]], [wideTransfer(1804),[]],
    [frame('!2','FC0','FE0,0','FF1,0,0','FF1,1,0','FX20,TJ3'),[]],[frame('!2','FC18','TF5,1'),[]],
    status('0'),...draw,status('1'),status('0'),[wideTransfer(2016),[]],status('0'),
    [wideTransfer(2022),[]],status('0'),[wideTransfer(2032),[]],status('1'),status('0')];
  const {protocol,done}=transcript(replies);
  await assert.rejects(protocol.registerPopOut({...job,tool:{...job.tool,speed:3}}),/captured.*profile/);
  assert.equal(await protocol.registerPopOut(job),true);
  assert.deepEqual(await protocol.cutPopOut(job),{observed:true});
  await assert.rejects(protocol.cutPopOut(job),/successful optical/);
  done();
  const scan=transcript([...register]);
  assert.equal(await scan.protocol.registerPopOut(job,true),true);
  await assert.rejects(scan.protocol.cutPopOut(job),/successful optical/);
  scan.done();
});

test('the compiled Windows USB gate accepts each approved prefix without a connected cutter',
  {skip:process.platform!=='win32'||!process.env.CARD_STUDIO_PORTRAIT_HELPER},()=>{
    for(let count=1;count<=7;count++){
      const job=makeWidePopOutJob(widePlan(count),1,'1'.repeat(32));
      const encoded=Buffer.concat(compilePopOutPaths(job.paths,WIDE_POP_OUT_PROFILE)).toString('base64');
      const run=spawnSync(process.env.CARD_STUDIO_PORTRAIT_HELPER,['self-test-popout-wide'],
        {input:encoded+'\n',encoding:'utf8',timeout:5000,windowsHide:true});
      assert.equal(run.status,0,run.error?.message??run.stdout);
      assert.equal(run.stdout.trim(),'OK');
    }
    const reversed=makeWidePopOutJob(widePlan(7),1,'1'.repeat(32),{reverse:true});
    const encoded=Buffer.concat(compilePopOutPaths(reversed.paths,REVERSE_POP_OUT_PROFILE)).toString('base64');
    const run=spawnSync(process.env.CARD_STUDIO_PORTRAIT_HELPER,['self-test-popout-wide-reverse'],
      {input:encoded+'\n',encoding:'utf8',timeout:5000,windowsHide:true});
    assert.equal(run.status,0,run.error?.message??run.stdout);
    assert.equal(run.stdout.trim(),'OK');
    const trial=makeWidePopOutJob(widePlan(7),1,'1'.repeat(32),{order:'top-row-speed2'});
    const speed2=Buffer.concat(compilePopOutPaths(trial.paths,TOP_ROW_SPEED2_POP_OUT_PROFILE)).toString('base64');
    const result=spawnSync(process.env.CARD_STUDIO_PORTRAIT_HELPER,['self-test-popout-wide-top-row-speed2'],
      {input:speed2+'\n',encoding:'utf8',timeout:5000,windowsHide:true});
    assert.equal(result.status,0,result.error?.message??result.stdout);
    assert.equal(result.stdout.trim(),'OK');
    const unauthorized=spawnSync(process.env.CARD_STUDIO_PORTRAIT_HELPER,['bench-popout-wide-top-row-speed2-cut','1'.repeat(32)],
      {env:{...process.env,CARD_STUDIO_POPOUT_BENCH_CHILD:''},encoding:'utf8',timeout:5000,windowsHide:true});
    assert.equal(unauthorized.status,1,unauthorized.error?.message??unauthorized.stdout);
    const denial=Buffer.from(unauthorized.stdout.trim().slice(4),'base64').toString('utf8');
    assert.match(denial,/supervised local Card Studio session/);
  });

test('pipe probe ignores unsolicited bare startup status and keeps the actual firmware and readiness',async()=>{
  const {protocol,done}=transcript([[frame('FG'),[Buffer.concat([frame('2'),transfer(6),frame('2')])]],status('2')]);
  assert.deepEqual(await protocol.probePopOut(),{firmware:POP_OUT_PROFILE.firmware,status:'unloaded'});
  done();
});

test('captures separate optical success and status, queues once, and waits for motion before cleanup',async()=>{
  const packets=compilePopOutPaths(job.paths);
  const expected=[...registered(),...toolSetup(),...packets.map(packet=>[packet,[]]),status('1'),status('0'),
    [transfer(1988),[]],status('0'),[transfer(1998),[]],status('0'),[transfer(2008),[]],status('1'),status('0')];
  const {protocol,done}=transcript(expected);
  assert.equal(await protocol.registerPopOut(job),true);
  await assert.rejects(protocol.cutPopOut({...job}),/successful optical/);
  assert.deepEqual(await protocol.cutPopOut(job),{observed:true});
  await assert.rejects(protocol.cutPopOut(job),/successful optical/);
  done();
});

test('missing or failed registration, cancellation, scan-only, and uncertain movement never authorize extra writes',async()=>{
  const failed=transcript([...start(),[Buffer.from([27,5]),[frame('    1','0')]]]);
  assert.equal(await failed.protocol.registerPopOut(job),false);
  await assert.rejects(failed.protocol.cutPopOut(job),/successful optical/);
  failed.done();

  const ambiguous=transcript([...start(),[Buffer.from([27,5]),[frame('0','   0')]]]);
  await assert.rejects(ambiguous.protocol.registerPopOut(job),/registration reply/);
  await assert.rejects(ambiguous.protocol.cutPopOut(job),/successful optical/);
  ambiguous.done();

  const scan=transcript(registered());
  assert.equal(await scan.protocol.registerPopOut(job,true),true);
  await assert.rejects(scan.protocol.cutPopOut(job),/successful optical/);
  scan.done();

  const noMotion=transcript([...registered(),...toolSetup(),...compilePopOutPaths(job.paths).map(packet=>[packet,[]]),status('0')]);
  assert.equal(await noMotion.protocol.registerPopOut(job),true);
  assert.deepEqual(await noMotion.protocol.cutPopOut(job),{observed:false});
  await assert.rejects(noMotion.protocol.cutPopOut(job),/successful optical/);
  noMotion.done();

  const cancelled=transcript([]);
  cancelled.signal.abort();
  await assert.rejects(cancelled.protocol.registerPopOut(job),{name:'AbortError'});
  cancelled.done();
});
