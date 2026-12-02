import {pythonExecutable as testPython} from '../python-runtime.mjs';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {planCut,roundedPath,simulationJob,trialEvidence} from '../print-cut.mjs';
import {planPrint} from '../printing.mjs';
import {Production,requireLocalProduction} from '../production.mjs';
import {createStudio} from '../server.mjs';
import {Store} from '../store.mjs';

const entries=(quantity=13)=>[{id:'version-1',card_id:'card-1',name:'Synthetic card',quantity,
  image_path:'front.png',back_path:'back.png'}];
const compact={cut_preset:'custom',cut_width:50,cut_height:70,cut_radius:2.75};
const profile={cut_sku:'Test SKU',cut_printer_settings:'Test 100%',cut_cutter:'Test serial',
  cut_firmware:'Test firmware',cut_driver:'Test driver',cut_mat:'Test mat',cut_tool:'Test blade',
  cut_tool_settings:'Measured settings',cut_calibration_ref:'Measurements A'};
const evidence={physical:true,without_tape:true,trials:3,trim_error:.2,alignment_error:.25,notes:'Test fixture measurements'};

function temporary(t){
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'card-studio-cut-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  return dir;
}

test('standard defaults and original grid remain independent of cutting presets',()=>{
  const std=planPrint({cut_preset:'authentic',cut_layout:'9'},12);
  assert.deepEqual([std.paper,std.card_width,std.card_height,std.gap,std.bleed,std.quality],['A4',63.5,88.9,2,0,'full']);
  for(const [preset,expected] of [['authentic',[63,88,2.5]],['traditional',[63.5,88.9,3]]]){
    const p=planCut({cut_preset:preset},entries());
    assert.deepEqual([p.card_width,p.card_height,p.radius],expected);
  }
});

test('explicit layouts preserve target, exact bleed and clearance, produce partial sheets and reject infeasible requests',()=>{
  for(const n of [6,7,8,9]){
    const settings={...compact,cut_layout:String(n),cut_gap:1.25};
    const p=planCut(settings,entries(n+1));
    assert.equal(p.capacity,n);
    assert.deepEqual(p.sheets.map(sheet=>sheet.paths.length),[n,1]);
    assert.deepEqual(p,planCut(settings,entries(n+1)));
    const place=p.pages[0].cards;
    const width=r=>r.x+r.w,height=r=>r.y+r.h;
    for(const [i,c] of place.entries()){
      const r=c.bleed;
      assert.equal(Math.round(100*(r.w-c.trim.w)),100);
      assert.equal(c.trim.x-r.x,.5);
      assert.ok(c.trim.x>=p.cuttable.x&&c.trim.y>=p.cuttable.y);
      for(const z of p.exclusions)assert.ok(width(r)<=z.x+1e-8||width(z)<=r.x+1e-8||height(r)<=z.y+1e-8||height(z)<=r.y+1e-8);
      for(const d of place.slice(0,i).map(c=>c.bleed))assert.ok(Math.max(r.x-width(d),d.x-width(r),r.y-height(d),d.y-height(r))>=1.25-1e-8);
    }
  }
  assert.throws(()=>planCut({cut_layout:'9'},entries()),/cannot fit/);
  assert.throws(()=>planCut({...compact,cut_layout:'10'},entries()),/supported layout/);
  assert.throws(()=>planCut({...compact,cut_radius:50},entries()),/Corner radius/);
  const dense=planCut({cut_inset:10,cut_arm:10,cut_layout:'8'},entries());
  assert.equal(dense.capacity,8);
  assert.equal(dense.validation,null);
});

test('automatic marks search 6 through 9 on each paper and distinguish the alternative from printable work',()=>{
  const expectations={Letter:[6,7,8,8],A4:[6,7,7,7]};
  for(const [paper,counts] of Object.entries(expectations)){
    for(let requested=6;requested<=9;requested++){
      const settings={paper,cut_layout:String(requested),cut_registration:'auto',face_mode:'duplex'};
      const p=planCut(settings,entries(100),[],{allowAlternative:true});
      assert.equal(p.capacity,counts[requested-6]);
      assert.equal(p.unavailable,p.capacity!==requested);
      assert.equal(p.validation,null);
      assert.equal(p.registration_profile,requested===6?'Standard marks':'Compact marks');
      assert.ok(p.native_geometry);
      assert.equal(p.card_width,63);
      assert.equal(p.card_height,88);
      if(p.unavailable)assert.throws(()=>planCut(settings,entries(100)),/cannot fit/);
      else{
        const trial=planCut({...settings,cut_trial:true},entries(100));
        assert.deepEqual(trial.selected_pages,[1,2,3,4,5,6]);
        assert.equal(trial.signature,p.signature);
      }
      for(const page of p.pages.slice(0,2)){
        const bounds=page.cards.map(c=>c.bleed);
        for(let i=0;i<bounds.length;i++)for(const a of bounds.slice(i+1)){
          const b=bounds[i];
          assert.ok(Math.max(a.x-b.x-b.w,b.x-a.x-a.w,a.y-b.y-b.h,b.y-a.y-a.h)>=p.gap-1e-6);
        }
      }
    }
  }
  assert.equal(planCut({...compact,cut_layout:'9',cut_registration:'auto'},entries()).capacity,9);
});

test('Automatic prefers a saved measured layout to a higher-density trial and retains Phase 2 signatures',()=>{
  const old=planCut({cut_layout:'6'},entries());
  const options={cut_registration:'auto',cut_layout:'auto'};
  assert.equal(planCut(options,entries()).capacity,8);
  const record={paper:'Letter',capacity:6,signature:old.signature};
  const measured=planCut(options,entries(),[record]);
  assert.equal(measured.signature,old.signature);
  assert.equal(measured.maximum_validated,6);
  assert.equal(measured.maximum_trial,8);
  const compactPlan=planCut({...options,cut_layout:'8'},entries());
  assert.equal(planCut(options,entries(),[record,{paper:'Letter',capacity:8,signature:compactPlan.signature,
    slots:compactPlan.slots}]).signature,compactPlan.signature);
});

test('custom positions validate geometry and can win Automatic after matching independent evidence',()=>{
  const cut_placements=[{x:44,y:45,rotation:0},{x:120,y:45,rotation:0}];
  const settings={...profile,cut_layout:'custom',cut_capacity:2,cut_placements};
  const p=planCut(settings,entries());
  const record={signature:p.signature,paper:p.paper,capacity:p.capacity,custom_placements:p.custom_placements};
  assert.equal(planCut({...settings,cut_layout:'auto'},entries(),[record]).capacity,2);
  assert.equal(planCut({...settings,cut_layout:'auto',cut_gap:2},entries(),[record]).validation,null);
  assert.throws(()=>planCut({...settings,cut_placements:[cut_placements[0],cut_placements[0]]},entries()),/empty gap/);
  assert.throws(()=>planCut({...settings,cut_placements:[{x:2,y:2,rotation:0},cut_placements[1]]},entries()),/boundary/);
});

test('Automatic selects highest validated capacity, ignores higher feasible candidates and fingerprints changed settings',()=>{
  const settings={...profile,...compact};
  const cut6=planCut({...settings,cut_layout:'6'},entries());
  const cut8=planCut({...settings,cut_layout:'8'},entries());
  const records=[cut6,cut8].map(p=>({signature:p.signature,capacity:p.capacity,paper:p.paper}));
  assert.equal(planCut({...settings,cut_layout:'auto'},entries(),records).capacity,8);
  const changed=planCut({...settings,cut_layout:'8',cut_sku:'different'},entries(),records);
  assert.equal(changed.stale,true);
  assert.equal(changed.validation,null);
  assert.throws(()=>trialEvidence({...evidence,physical:false}),/Confirm real/);
  assert.throws(()=>trialEvidence({...evidence,trials:1}),/between 3/);
});

test('duplex pairs each position for both flip edges, two paper orientations and a partial sheet',()=>{
  for(const paper of ['Letter','A4'])for(const cut_landscape of [false,true])for(const duplex_edge of ['short','long']){
    const p=planCut({paper,cut_landscape,duplex_edge,face_mode:'duplex',page_range:'2,4,6',
      cut_duplex_x:.3,cut_duplex_y:-.7},entries());
    assert.deepEqual(p.pages.map(x=>x.marks.length),[5,0,5,0,5,0]);
    assert.deepEqual(p.sheets.map(s=>[s.front,s.back,s.paths.length]),[[1,2,6],[3,4,6],[5,6,1]]);
    const flipX=(p.height>=p.width)===(duplex_edge==='long');
    for(const [i,{trim,rotation}] of p.pages[0].cards.entries()){
      const back=p.pages[1].cards[i];
      assert.ok(Math.abs(back.trim.x-((flipX?p.width-trim.x-trim.w:trim.x)+.3))<.001);
      assert.ok(Math.abs(back.trim.y-((flipX?trim.y:p.height-trim.y-trim.h)-.7))<.001);
      assert.equal(back.rotation,(360-rotation)%360);
    }
  }
  const separate=planCut({face_mode:'separate'},entries(4));
  assert.equal(separate.count,8);
  assert.deepEqual(separate.pages[0].cards.map(c=>c.face),['front','back','front','back','front','back']);
  assert.equal(planCut({face_mode:'backs'},entries()).pages[0].cards[0].face,'back');
  const shape=roundedPath({x:4,y:5,w:63,h:88},2.5);
  assert.equal(shape.filter(([code])=>code==='A').length,4);
  assert.deepEqual(shape.at(-1),['Z']);
  assert.equal(roundedPath({x:4,y:5,w:63,h:88},0).length,5);
  const rotated=planCut({cut_landscape:true,cut_calibration:true,cut_duplex_proof:true,face_mode:'duplex'},entries(1));
  assert.ok(rotated.pages[2].proof.box.w===100&&rotated.pages[2].proof.box.h===100);
  assert.deepEqual(rotated.pages.slice(3).map(page=>page.proof.crosses.length),[5,5]);
  const {paths,registration}=simulationJob(rotated,1);
  assert.equal(paths.length,1);
  const points=paths[0];
  assert.deepEqual(points[0],points.at(-1));
  assert.ok(points.length>20);
  assert.ok(points.every(([x,y])=>x>=0&&x<=registration.mat_width&&y>=0&&y<=registration.mat_height));
});

test('queue migrations preserve existing data and failures cannot emit a simulated cut or a validated profile',async t=>{
  const dir=temporary(t),store=new Store(dir);
  const deck=store.createDeck({name:'Existing library'},[{name:'Fixture',quantity:1}]);
  const service=new Production(store),id=randomUUID(),scope={kind:'deck',deck_id:deck.id};
  const plan=planCut({...profile,packaging:'per_page'},entries(1));
  service.register(id,deck.name,scope,plan,'mock-hash');
  assert.throws(()=>service.change(id,1,{action:'loaded',confirm:true}),/unavailable/);
  service.change(id,1,{action:'printed',confirm:true});
  service.change(id,1,{action:'loaded',confirm:true});
  let cuts=0;
  const fail={ready:async()=>true,register:async()=>false,cut:async()=>cuts++};
  const result=await service.simulate(id,1,{confirm:true},fail);
  assert.equal(cuts,0);
  assert.equal(result.sheets[0].sim_status,'simulation registration failed');
  assert.equal(result.sheets[0].state,'ready-to-cut');
  assert.equal(service.validations().length,0);
  assert.throws(()=>service.saveValidation(plan,{...evidence,physical:false}),/Confirm real/);
  const saved=service.saveValidation(plan,evidence);
  assert.equal(saved.kind,'operator-attested');
  await assert.rejects(service.simulate(id,1,{confirm:true,device:'anything'}),/Confirm/);
  const pending=service.simulate(id,1,{confirm:true,outcome:'disconnect'});
  await assert.rejects(service.simulate(id,1,{confirm:true}),/Another cutter/);
  assert.throws(()=>service.change(id,1,{action:'skip',confirm:true}),/finish/);
  assert.equal((await pending).sheets[0].sim_status,'simulation interrupted');
  await service.simulate(id,1,{confirm:true});
  await assert.rejects(service.simulate(id,1,{confirm:true}),/already/);
  store.run("UPDATE cut_sheets SET sim_status='simulating cut'");
  store.close();
  const restored=new Store(dir);
  try{
    const production=new Production(restored);production.recover();
    assert.equal(restored.deck(deck.id).name,deck.name);
    assert.equal(production.detail(id).sheets[0].sim_status,'simulation interrupted');
    assert.equal(production.validations().length,1);
  }finally{restored.close();}
});

test('production mutations require a same-origin loopback browser and reject forwarding',()=>{
  const origin='http://127.0.0.1:4317',headers={origin,'sec-fetch-site':'same-origin'};
  const req={socket:{remoteAddress:'127.0.0.1'},headers};
  assert.doesNotThrow(()=>requireLocalProduction(req,origin,false));
  for(const [r,publicMode] of [
    [req,true],[{...req,socket:{remoteAddress:'203.0.113.1'}},false],
    [{...req,headers:{...headers,'x-forwarded-host':'test'}},false],[{...req,headers:{}},false],
    [{...req,headers:{...headers,origin:'https://example.invalid'}},false]
  ])assert.throws(()=>requireLocalProduction(r,origin,publicMode),{status:403});
});

test('HTTP uses the same saved print artifact for production reprints and keeps standard exports independent',async t=>{
  const python=testPython();
  const directory=temporary(t),image=path.join(directory,'front.png');
  execFileSync(python,['-c','from PIL import Image; import sys; Image.new("RGB", (100,140), "blue").save(sys.argv[1])',image]);
  const app=createStudio({library:directory,seed:false,runner:{python},accessEnvironment:{},status:{available:false}});
  try{
    const address=await app.listen(0);
    const deck=app.store.createDeck({name:'Fixture'},[{name:'Fixture',quantity:7}]);
    app.store.addVersion(deck.cards[0].id,{image_path:image,summary:{name:'Fixture'}});
    const {token}=await(await fetch(address+'/api/bootstrap')).json();
    const url='/api/decks/'+deck.id+'/';
    const post=(route,body,headers={})=>fetch(address+route,{method:'POST',
      headers:{'Content-Type':'application/json','X-Studio-Token':token,Origin:address,'Sec-Fetch-Site':'same-origin',...headers},
      body:JSON.stringify(body)});
    const settings={production_mode:'cut',packaging:'per_page',download_mode:'link',page_range:'1'};
    const preview=await(await post(url+'print-preview',settings)).json();
    assert.equal(preview.mode,'cut');
    assert.equal(preview.pages[0].cards.length,6);
    const exported=await post(url+'print.pdf',settings);
    assert.equal(exported.status,200,exported.ok?'':await exported.text());
    const batch=await exported.json();
    const get=route=>fetch(address+route);
    assert.match(batch.pages[0].view_url,/pages\/1\?view=1/);
    const bytes=Buffer.from(await(await get(batch.pages[0].view_url)).arrayBuffer());
    assert.equal(bytes.subarray(0,4).toString(),'%PDF');
    assert.match(bytes.toString('latin1'),/\/MediaBox\s*\[\s*0 0 612 792\s*\]/);
    assert.match(await(await get('/api/production/paths/'+batch.batch_id+'/1')).text(),/<path d="M/);
    assert.equal((await post('/api/production/sheet/'+batch.batch_id+'/1',{action:'printed',confirm:true},{Origin:'https://cross-origin.invalid'})).status,403);
    const reprint=await post('/api/production/sheet/'+batch.batch_id+'/1',{action:'reprint',confirm:true});
    assert.equal(reprint.status,200);
    assert.deepEqual(Buffer.from(await(await get(batch.pages[0].view_url)).arrayBuffer()),bytes);
    const std=await(await post(url+'print-preview',{})).json();
    assert.deepEqual([std.card_width,std.card_height,std.saved_export],[63.5,88.9,null]);
    assert.equal((await post(url+'cut-validation',{...settings,evidence, ...profile},{'Sec-Fetch-Site':'same-site'})).status,403);
    const proof=await post(url+'print.pdf',{...settings,page_range:'3',cut_calibration:true});
    assert.equal(proof.status,200);
    assert.match((await proof.json()).pages[0].name,/-calibration\.pdf$/);
    const edit=path.join(directory,'exports',batch.batch_id+'.zip');
    fs.appendFileSync(edit,Buffer.from('test corruption'));
    assert.equal((await post('/api/production/sheet/'+batch.batch_id+'/1',{action:'reprint',confirm:true})).status,409);
    assert.equal((await get(batch.pages[0].view_url)).status,409);
  }finally{await app.close();}
});
