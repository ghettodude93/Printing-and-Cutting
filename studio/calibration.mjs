import fs from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {fingerprint,planCut} from './print-cut.mjs';
import {artifactHash} from './production.mjs';
import {isMatless,MATLESS_POP_OUT,MATLESS_PROTOCOL_PENDING} from './cut-media.mjs';
import {POP_OUT_PROFILE,WIDE_POP_OUT_PROFILE,widePopOutProfile} from './portrait4-popout.mjs';

const types={scale:'Printer scale',registration:'Optical registration',single:'Single-card cut',
  layout:'Multi-card cut',duplex:'Duplex alignment',maximum:'Maximum cards per sheet','popout-specimen':'Supervised Pop Out specimen',
  [WIDE_POP_OUT_PROFILE.diagnostic]:'Supervised seven-card Pop Out trial'};
export const isPopOutCalibration=kind=>kind==='popout-specimen'||kind===WIDE_POP_OUT_PROFILE.diagnostic;
export function profileSettings(preferences,id=preferences.productionMaterial){
  const profile=preferences.materials[id];
  if(!profile)throw Error('Choose a saved material profile.');
  const {cutter,queue,printerDriver}=preferences;
  return {...profile,...(profile.bladeMode==='manual'?{cut_native_depth:undefined}:{}),
    paper:profile.cut_paper??'Letter',cut_registration:profile.cut_registration??'auto',
    duplex_edge:profile.duplex_edge??'long',cut_printer:queue||profile.cut_printer||'Epson ET-2900',
    cut_printer_settings:profile.cut_printer_settings||
      JSON.stringify([printerDriver,profile.media,profile.driverQuality,profile.color,profile.bidirectional,100,false,profile.driverPreset]),
    cut_sku:profile.cut_sku??'',cut_calibration_ref:profile.cut_calibration_ref??'',
    ...(cutter?{cut_native:true,cut_cutter:cutter.id,cut_firmware:cutter.firmware,cut_driver:'Windows USBPRINT',
      cut_tool_settings:`AutoBlade depth ${profile.bladeMode==='manual'?'manual':profile.cut_native_depth??'manual'}, force ${profile.cut_native_force??'20'}, speed ${profile.cut_native_speed??'3'}, ${profile.cut_native_passes??'1'} pass, overcut off`}:{cut_native:false})};
}

export class Calibration {
  constructor(store,production,preferences,render){
    Object.assign(this,{store,production,preferences,render});
    this.directory=path.join(store.directory,'exports');
    this.pending=new Map();
    store.db.exec(`
      CREATE TABLE IF NOT EXISTS calibration_artifacts(id TEXT PRIMARY KEY,revision_hash TEXT UNIQUE NOT NULL,
        kind TEXT NOT NULL,material TEXT NOT NULL,created TEXT NOT NULL,artifact_hash TEXT NOT NULL,archived INTEGER NOT NULL DEFAULT 0);
      CREATE TABLE IF NOT EXISTS calibration_measurements(id TEXT PRIMARY KEY,artifact_id TEXT NOT NULL
        REFERENCES calibration_artifacts(id),created TEXT NOT NULL,evidence TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS calibration_runs(id TEXT PRIMARY KEY,artifact_id TEXT NOT NULL
        REFERENCES calibration_artifacts(id));
    `);
  }
  row(id){
    const row=this.store.get('SELECT * FROM calibration_artifacts WHERE id=?',id);
    if(!row)throw Error('Calibration artifact is unavailable.');
    return row;
  }
  history(){
    return this.store.all(`SELECT a.*,(SELECT count(*) FROM calibration_measurements m WHERE m.artifact_id=a.id) AS attempts
      FROM calibration_artifacts a WHERE a.archived=0 ORDER BY a.created DESC LIMIT 30`);
  }
  artifactForRun(id){
    return this.store.get('SELECT artifact_id FROM calibration_runs WHERE id=?',id)?.artifact_id??id;
  }
  run(id,saved,createNew,order='forward'){
    const row=this.row(id);
    const profile=widePopOutProfile(order);
    if(isMatless(saved.plan)&&!(isPopOutCalibration(row.kind)&&saved.plan.diagnostic===row.kind))throw Error(MATLESS_PROTOCOL_PENDING);
    if(profile.sequence&&(row.kind!==WIDE_POP_OUT_PROFILE.diagnostic||saved.plan.diagnostic!==row.kind||
      saved.plan.count!==WIDE_POP_OUT_PROFILE.slots.length||saved.plan.sheets.length!==1))
      throw Error('The comparison order requires a fresh copy of the complete seven-card Pop Out proof.');
    if(!createNew&&!profile.sequence){
      const existing=this.store.get(`SELECT r.id FROM calibration_runs r JOIN cut_batches b ON b.id=r.id
        WHERE r.artifact_id=? AND COALESCE(json_extract(b.scope,'$.reversePopOut'),0)=0
        AND COALESCE(json_extract(b.scope,'$.popOutOrder'),'forward')='forward' ORDER BY r.rowid DESC LIMIT 1`,id);
      if(existing)return existing.id;
    }
    const run=randomUUID();
    this.store.transaction(()=>{
      const scope={kind:'calibration',artifact:id,...(profile.sequence?{popOutOrder:order}:{})};
      this.production.register(run,saved.deck_name,scope,saved.plan,row.artifact_hash,saved.pages,{inTransaction:true});
      this.store.run('INSERT INTO calibration_runs VALUES(?,?)',run,id);
    },{immediate:true});
    return run;
  }
  async prepare(request){
    const {kind}=request;
    if(!Object.hasOwn(types,kind))throw Error('Choose a calibration test.');
    const popOutSpecimen=kind==='popout-specimen',popOutWide=kind===WIDE_POP_OUT_PROFILE.diagnostic;
    const current=this.preferences.read(),material=isPopOutCalibration(kind)?'koala-matless':request.material??current.calibrationMaterial;
    const settings={...profileSettings(current,material),face_mode:kind==='duplex'||(request.duplex===true&&['layout','maximum'].includes(kind))?'duplex':'fronts',packaging:'per_page'};
    if(isPopOutCalibration(kind)){
      const {x,y,radius}=POP_OUT_PROFILE.specimen;
      Object.assign(settings,{paper:'Letter',cut_landscape:false,cut_native:false,cut_layout:'custom',cut_capacity:1,
        cut_registration:'manual',cut_preset:'authentic',cut_radius:radius,cut_bleed:0,cut_orientation:'upright',
        cut_media_handling:MATLESS_POP_OUT,cut_material:'Koala double-sided glossy inkjet cardstock',
        cut_mat:'No cutting mat',cut_tool:'AutoBlade',cut_tool_settings:'Depth 5, force 20, speed 3, 1 pass, overcut and cross cut off',
        cut_placements:[{x,y,rotation:0}]});
      if(popOutWide)Object.assign(settings,{cut_capacity:WIDE_POP_OUT_PROFILE.slots.length,cut_bleed:.5,cut_gap:1,
        cut_inset:10,cut_arm:10,cut_stroke:.5,cut_orientation:'mixed',cut_placements:WIDE_POP_OUT_PROFILE.slots});
    }else if(kind==='scale'||kind==='duplex'){
      settings.cut_layout='custom';settings.cut_capacity=1;
      if(kind==='scale')settings.cut_calibration=true;
      else settings.cut_duplex_proof=true;
    }else if(kind==='registration'||kind==='single'){
      Object.assign(settings,{cut_layout:'custom',cut_capacity:1,cut_registration:'manual',cut_inset:15.9,cut_arm:20,cut_stroke:.5});
    }else{
      settings.cut_layout=kind==='maximum'?'auto':String(request.capacity??'6');
      if(settings.cut_layout==='custom')settings.cut_capacity=Number(request.customCapacity);
    }
    const proof=kind==='scale'||kind==='duplex',validations=this.production.validations();
    const summary=planCut(settings,[],validations,{allowAlternative:true,popOutSpecimen,popOutWide});
    if(summary.unavailable)return {plan:summary};
    const count=proof?0:request.parts===undefined?summary.capacity:Number(request.parts);
    if(!Number.isInteger(count)||count<0||count>summary.capacity||(!proof&&!count))throw Error('Enter a position count within the selected capacity.');
    const entries=count?[{id:'diagnostic',name:'Diagnostic target',quantity:count}]:[];
    const plan={...planCut(settings,entries,validations,{popOutSpecimen,popOutWide}),diagnostic:kind};
    if(kind==='registration'){
      // The optical-only sheet still carries the immutable frame and mat path.
      // The hardware entry point accepts only a scan for this artifact.
      plan.pages[0].cards=[];
    }
    const revision=fingerprint({renderer:popOutWide?2:1,kind,material,plan:{...plan,validation:null}});
    if(this.pending.has(revision))return this.pending.get(revision);
    const previous=this.store.get('SELECT id FROM calibration_artifacts WHERE revision_hash=?',revision);
    if(previous){
      this.store.run('UPDATE calibration_artifacts SET archived=0 WHERE id=?',previous.id);
      return this.result(previous.id);
    }
    const work=this.create(revision,kind,material,plan,entries);
    this.pending.set(revision,work);
    try{return await work;}finally{this.pending.delete(revision);}
  }
  async create(revision,kind,material,plan,entries){
    const id=randomUUID();
    const source=path.join(this.directory,id+'.json'),output=path.join(this.directory,id+'.zip');
    fs.mkdirSync(this.directory,{recursive:true});
    const saved={deck_name:types[kind],download_name:'Card-Studio-'+kind+'.zip',entries,plan};
    try{
      fs.writeFileSync(source,JSON.stringify(saved),{flag:'wx'});
      saved.pages=await this.render(source,output);
      const digest=await artifactHash(output);
      fs.writeFileSync(source,JSON.stringify(saved));
      this.store.run('INSERT INTO calibration_artifacts(id,revision_hash,kind,material,created,artifact_hash) VALUES(?,?,?,?,?,?)',
        id,revision,kind,material,new Date().toISOString(),digest);
    }catch(error){for(const name of [source,output])fs.rmSync(name,{force:true});throw error;}
    return this.result(id);
  }
  result(id){
    const row=this.row(id);
    const saved=JSON.parse(fs.readFileSync(path.join(this.directory,id+'.json'),'utf8'));
    return {id,kind:row.kind,material:row.material,label:types[row.kind],plan:saved.plan,
      pages:saved.pages.map(p=>({...p,view_url:`/api/calibration/pdf/${id}/${p.number}`,download_url:`/api/calibration/pdf/${id}/${p.number}?download=1`})),
      measurements:this.store.all('SELECT created,evidence FROM calibration_measurements WHERE artifact_id=? ORDER BY created DESC',id)
        .map(({created,evidence})=>({created,...JSON.parse(evidence)}))};
  }
  record(id,request){
    const row=this.row(id),allowed={scale:['width','height'],registration:[],duplex:['alignment'],
      single:['width','height','trim'],layout:['trim'],maximum:['trim'],'popout-specimen':['width','height','trim'],
      [WIDE_POP_OUT_PROFILE.diagnostic]:['width','height','trim']}[row.kind];
    const data={};
    for(const field of allowed){
      if(request[field]===''||request[field]===undefined)continue;
      const n=Number(request[field]);
      if(!Number.isFinite(n)||(field==='width'||field==='height'?n<=0:n<0)||n>400)throw Error('Enter valid measurements in millimetres.');
      data[field]=n;
    }
    for(const field of ['registered','throughCut'])if(typeof request[field]==='boolean')data[field]=request[field];
    const {plan}=this.result(id);
    if(isMatless(plan)){
      for(const field of ['fedCleanly','retained','releasedCleanly'])if(typeof request[field]==='boolean')data[field]=request[field];
    }
    if(!Object.keys(data).length)throw Error('Record a measurement or a test result first.');
    if(isMatless(plan))data.evidenceSource=request.evidenceSource==='silhouette-studio'?'silhouette-studio':'operator-observation';
    data.notes=typeof request.notes==='string'?request.notes.slice(0,240):'';
    data.config={signature:plan.signature,material:row.material,cutter:plan.profile.cutter,firmware:plan.profile.firmware,
      ...(isMatless(plan)?{mediaHandling:plan.media_handling}:{}),
      registration:plan.registration_profile,tool:plan.settings.native??null,printer:plan.profile.printer,app:'Card Studio Production'};
    this.store.run('INSERT INTO calibration_measurements VALUES(?,?,?,?)',randomUUID(),id,new Date().toISOString(),JSON.stringify(data));
    return this.result(id);
  }
  archive(id){
    this.row(id);
    this.store.run('UPDATE calibration_artifacts SET archived=1 WHERE id=?',id);
    return this.history();
  }
}
