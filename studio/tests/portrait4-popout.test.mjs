import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import fs from 'node:fs';
import test from 'node:test';
import {setTimeout as delay} from 'node:timers/promises';
import {checkPopOutSheetPaths,cutPolyline,makeWidePopOutJob,planCut} from '../print-cut.mjs';
import {PortraitProtocol} from '../portrait4.mjs';
import {POP_OUT_PROFILE,WIDE_POP_OUT_PROFILE,REVERSE_POP_OUT_PROFILE,TOP_ROW_SPEED2_POP_OUT_PROFILE,compilePopOutPaths,popOutDrawFrame,popOutProfile,widePopOutProfile} from '../portrait4-popout.mjs';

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

for(const [depth,force] of [[4,21],[4,23],[4,25],[4,28],[5,15],[5,12],[5,10]])test(`260 GSM depth ${depth} force ${force} preserves the historical contours and sets the expected tool values`,async()=>{
  const plan=widePlan(7),device='1'.repeat(32);
  const baseline=makeWidePopOutJob(plan,1,device,{order:'reverse-depth4'});
  const job=makeWidePopOutJob(plan,1,device,{order:`reverse-depth${depth}-force${force}`});
  assert.deepEqual(job.tool,{...baseline.tool,depth,force});
  const packets=compilePopOutPaths(job.paths,REVERSE_POP_OUT_PROFILE);
  const bytes=Buffer.concat(packets);
  assert.equal(bytes.length,3503);
  assert.equal(createHash('sha256').update(bytes).digest('hex'),'fe1189139acc5f9059049d6f559a9cf0051ca4f177c94e6cbdc1baf418dbf96c');
  const setup=[[frame('FG'),[wideTransfer(22)]],status('0'),...[1732,1734,1736].map(s=>[wideTransfer(s),[]])];
  const register=[...setup,[Buffer.from([27,5]),[wideTransfer(1798),wideTransfer(1802)]],status('0')];
  const {protocol,done}=transcript([...register,status('0'),[Buffer.from([27,21]),[frame(' 2, 0')]],
    [frame('\\0,0','Z4888,3918',`FX${force},TJ0`),[]],
    [frame('!3','FC0','FE0,0','FF1,0,0','FF1,1,0',`FX${force},TJ3`),[]],[frame('!3','FC18',`TF${depth},1`),[]],
    status('0'),...packets.map(packet=>[packet,[]]),status('1'),status('0'),[wideTransfer(2016),[]],status('0'),
    [wideTransfer(2022),[]],status('0'),[wideTransfer(2032),[]],status('1'),status('0')]);
  assert.equal(await protocol.registerPopOut(job),true);
  assert.deepEqual(await protocol.cutPopOut(job),{observed:true});
  done();
  if(process.platform==='win32'&&process.env.CARD_STUDIO_PORTRAIT_HELPER){
    const result=spawnSync(process.env.CARD_STUDIO_PORTRAIT_HELPER,[`self-test-popout-wide-reverse-depth${depth}-force${force}`],
      {input:bytes.toString('base64')+'\n',encoding:'utf8',timeout:5000,windowsHide:true});
    assert.equal(result.status,0,result.stderr+' '+result.stdout);
  }
});

for(const [suffix,hash] of [
  ['bridge3','97170c42163bb0e8ba916a4ab1b3a50d9fb3fffb403b3488007f6222f0157d29'],
  ['left-bridge4','e7857085f17e7fe3bf4dd60282eeae3517bf5b5ff78906d567a9110e6e4c4d49'],
  ['left-top-bridge4','092ec98372fc10b916a7547cbfcff347e0dcc7e1b1fff24848fa31be878a6561'],
  ['final-three-bridge4','0e06c6e7e710c8397a12c028fcc48445c128ce90c27278a1b168e127239cb306'],
  ['final-three-bridge5','10d7beb89c85314c4e2033ff4da3e9bed6a85f6f469f65d7900e261091a171fe'],
  ['final-three-bridge55','92d8ee91367903141e88c69217d6baf55185a01ded5c60472b26be6ae5b77715'],
  ['final-three-bridge6','38cd68ae28384025a8ffba5966f73b5caf72b2dd558e84e3cdac619fac4f043e'],
  ['final-three-bridge7','c3dcfde0e36dd21b47c5a2dab93aeb1ae0afe23bbdfac4743c030fcf558c385d'],
  ['card-two-left8','943c65270968e467449c7672aaf1cfcdbfde4c2e777da48e1d620fff6dd3b09f'],
])test(`${suffix} retains thirteen centred intervals and the original contour bounds on every card`,()=>{
  const plan=widePlan(7),device='1'.repeat(32),order='reverse-depth5-force12-'+suffix;
  const baseline=makeWidePopOutJob(plan,1,device,{order:'reverse-depth5-force12'});
  const trial=makeWidePopOutJob(plan,1,device,{order});
  assert.deepEqual(trial.paths,baseline.paths);
  assert.deepEqual(trial.tool,baseline.tool);
  const inspect=packets=>{
    const cards=[];
    let card,point,travel=0,start=null;
    for(const record of records(packets)){
      const command=record.toString('ascii');
      if(command==='ZF95,1')start={travel,point};
      else if(command==='ZF127,1'&&start!==null){
        card.bridges.push({centre:(start.travel+travel)/2,length:travel-start.travel,endpoints:[start.point,point]});
        start=null;
      }else if(record[0]===77){
        point=command.slice(1).split(',').map(Number);travel=0;
        card={points:[point],bridges:[]};cards.push(card);
      }else if(record[0]===66){
        for(const [feed,carriage] of deltas(record)){
          travel+=Math.hypot(feed,carriage);
          point=[point[0]+feed,point[1]+carriage];
          card.points.push(point);
        }
      }
    }
    return cards;
  };
  const packets=compilePopOutPaths(trial.paths,popOutProfile(trial.profile));
  const old=inspect(compilePopOutPaths(baseline.paths,popOutProfile(baseline.profile)));
  const cards=inspect(packets);
  const finalThree=suffix==='final-three-bridge4';
  const productionProfile=widePopOutProfile('reverse-depth5-force12-left-top-bridge4');
  const production=inspect(compilePopOutPaths(trial.paths,productionProfile));
  const added=[];
  const left8=suffix==='card-two-left8';
  const sevenMm=left8?inspect(compilePopOutPaths(trial.paths,widePopOutProfile('reverse-depth5-force12-final-three-bridge7'))):null;
  const widerFive=['final-three-bridge5','final-three-bridge55','final-three-bridge6','final-three-bridge7'].includes(suffix);
  const targetWidth=suffix==='final-three-bridge7'?140:suffix==='final-three-bridge6'?120:suffix==='final-three-bridge55'?110:100;
  const fourMm=widerFive?inspect(compilePopOutPaths(trial.paths,widePopOutProfile('reverse-depth5-force12-final-three-bridge4'))):null;
  assert.equal(cards.length,7);
  for(const [i,card] of cards.entries()){
    assert.equal(card.bridges.length,13);
    assert.deepEqual(card.points[0],old[i].points[0]);
    assert.deepEqual(card.points.at(-1),card.points[0]);
    assert.ok(trial.paths[i].every(([y,x])=>card.points.some(([a,b])=>a===y&&b===x)));
    for(const [n,bridge] of card.bridges.entries()){
      if(left8){
        const before=sevenMm[i].bridges[n];
        const left=Math.min(...trial.paths[i].map(p=>p[1]));
        if(i===5&&before.endpoints.every(p=>p[1]===left)&&before.length===140){
          assert.equal(bridge.length,160);
          assert.equal(bridge.centre,before.centre);
          assert.ok(bridge.endpoints.every(p=>p[1]===left));
          added.push(n);
        }else assert.deepEqual(bridge,before);
        continue;
      }
      if(widerFive){
        const before=fourMm[i].bridges[n], [a,b]=before.endpoints;
        const fixed=a[0]===b[0]?0:1, along=1-fixed;
        const straight=trial.paths[i].filter(p=>p[fixed]===a[fixed]).map(p=>p[along]);
        const widen=i>=4&&before.length===80&&
          Math.min(a[along],b[along])-(targetWidth-80)/2>=Math.min(...straight)&&
          Math.max(a[along],b[along])+(targetWidth-80)/2<=Math.max(...straight);
        if(widen){
          assert.equal(bridge.length,targetWidth);
          assert.equal(bridge.centre,before.centre);
          assert.ok(bridge.endpoints.every(p=>p[fixed]===a[fixed]));
          added.push([i,n]);
        }else assert.deepEqual(bridge,before);
        continue;
      }
      if(finalThree){
        const before=production[i].bridges[n];
        const [a,b]=before.endpoints;
        const path=trial.paths[i];
        const bottom=Math.max(...path.map(p=>p[0])),right=Math.max(...path.map(p=>p[1]));
        const isBottom=a[0]===bottom&&b[0]===bottom;
        const isRight=a[1]===right&&b[1]===right;
        const along=isBottom?1:0;
        const straight=path.filter(p=>p[1-along]===(isBottom?bottom:right)).map(p=>p[along]);
        const widen=i>=4&&(isBottom||isRight)&&
          Math.min(a[along],b[along])-10>=Math.min(...straight)&&
          Math.max(a[along],b[along])+10<=Math.max(...straight);
        if(widen){
          assert.equal(bridge.length,80);
          assert.equal(bridge.centre,before.centre);
          assert.ok(bridge.endpoints.every(p=>p[1-along]===(isBottom?bottom:right)));
          added.push([i,n,isBottom?'bottom':'right']);
        }else assert.deepEqual(bridge,before);
        continue;
      }
      const left=suffix==='left-bridge4'?i>=4&&[8,9,10].includes(n+1):
        suffix==='left-top-bridge4'&&(i<4?[8,9]:[8,9,10]).includes(n+1);
      const top=suffix==='left-top-bridge4'&&(i<4?[10,11,12,13]:[12,13]).includes(n+1);
      const wider=left||top;
      assert.ok(Math.abs(bridge.length-(wider?80:60))<2);
      if(wider){
        const axis=top?0:1;
        const edge=Math.min(...trial.paths[i].map(point=>point[axis]));
        assert.ok(bridge.endpoints.every(point=>point[axis]===edge));
      }
      assert.ok(Math.abs(bridge.centre-old[i].bridges[n].centre)<2);
    }
  }
  if(left8)assert.equal(added.length,3);
  if(widerFive)assert.deepEqual([4,5,6].map(i=>added.filter(entry=>entry[0]===i).length),[10,10,10]);
  if(finalThree){
    assert.equal(added.filter(entry=>entry[2]==='bottom').length,6);
    assert.equal(added.filter(entry=>entry[2]==='right').length,9);
  }
  const bytes=Buffer.concat(packets);
  assert.equal(bytes.length,left8||targetWidth>=120?3516:3486);
  assert.equal(createHash('sha256').update(bytes).digest('hex'),hash);
  if(process.platform==='win32'&&process.env.CARD_STUDIO_PORTRAIT_HELPER){
    const result=spawnSync(process.env.CARD_STUDIO_PORTRAIT_HELPER,['self-test-popout-wide-'+order],
      {input:bytes.toString('base64')+'\n',encoding:'utf8',timeout:5000,windowsHide:true});
    assert.equal(result.status,0,result.stderr+' '+result.stdout);
    if(widerFive){
      const changed=Buffer.from(bytes);
      changed[40]^=1;
      const rejected=spawnSync(process.env.CARD_STUDIO_PORTRAIT_HELPER,['self-test-popout-wide-'+order],
        {input:changed.toString('base64')+'\n',encoding:'utf8',timeout:5000,windowsHide:true});
      assert.notEqual(rejected.status,0);
    }
  }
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

test('Koala 260 production uses the card 2 left-edge override for every occupied prefix',()=>{
  const order='reverse-depth5-force12-card-two-left8-speed4',profile=widePopOutProfile(order);
  for(let count=1;count<=7;count++){
    const plan=planCut({cut_artwork_trial:true,cut_artwork_production:true,artwork_material:'koala-260'},
      [{image_path:'fixture.png',quantity:count}],[]);
    assert.deepEqual(plan.material_profile,{id:'koala-260',revision:7});
    assert.deepEqual(plan.compensation,{method:'auto',bleed_mm:.5,enlarge:false});
    assert.throws(()=>makeWidePopOutJob(plan,1,'1'.repeat(32),{order:'reverse'}),/supervised wide/);
    const job=makeWidePopOutJob(plan,1,'1'.repeat(32),{order});
    assert.equal(job.tool.force,12);
    assert.equal(job.tool.speed,4);
    assert.equal(job.paths.length,count);
    const bytes=Buffer.concat(compilePopOutPaths(job.paths,profile));
    assert.equal(bytes.length,498*count+10*Math.min(count,3));
    if(process.platform==='win32'&&process.env.CARD_STUDIO_PORTRAIT_HELPER){
      const verify=drawing=>spawnSync(process.env.CARD_STUDIO_PORTRAIT_HELPER,['self-test-popout-wide-'+order],
        {input:drawing.toString('base64')+'\n',encoding:'utf8',timeout:5000,windowsHide:true});
      assert.equal(verify(bytes).status,0);
      bytes[40]^=1;
      assert.notEqual(verify(bytes).status,0);
    }
  }
});
