import {createHash} from 'node:crypto';
import {execFile} from 'node:child_process';
import {createReadStream} from 'node:fs';
import path from 'node:path';
import {promisify} from 'node:util';
import {fingerprint,trialEvidence} from './print-cut.mjs';

const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const at = () => new Date().toISOString();
const simulatedDevice = 'portrait-4-simulation';
const run = promisify(execFile);
const commandDeadlineMs = 5000;

export function requireLocalProduction(req,origin,publicMode){
  const forwarded=Object.keys(req.headers).some(key=>key==='forwarded'||key.startsWith('x-forwarded-')||
    key.startsWith('cf-')||key==='via'||key==='x-real-ip');
  if(publicMode||!['127.0.0.1','::ffff:127.0.0.1','::1'].includes(req.socket?.remoteAddress)||
    !/^http:\/\/(?:127\.0\.0\.1|localhost):\d+$/.test(origin)||forwarded||
    req.headers.origin!==origin||req.headers['sec-fetch-site']!=='same-origin'){
    const error=Error('Production changes require the local Card Studio browser session.');error.status=403;throw error;
  }
}

export async function artifactHash(filename){
  const digest=createHash('sha256');
  for await(const chunk of createReadStream(filename))digest.update(chunk);
  return digest.digest('hex');
}

export class SimulationTransport{
  constructor(outcome='success'){this.outcome=outcome;}
  async ready(device){return device===simulatedDevice;}
  async register(){return this.outcome!=='marks-missing';}
  async cut(){
    if(this.outcome==='disconnect')throw Error('Simulated USB disconnect during cut.');
  }
}

export async function windowsPortraitStatus(){
  if(process.platform!=='win32')return {available:false,motion:false,message:'Windows USB diagnostics require Windows.'};
  // Only PnP inventory. The helper never opens the USB interface or sends motion.
  const script=`$ErrorActionPreference='Stop'
    $ids=@(Get-PnpDevice -PresentOnly -ErrorAction Stop | Where-Object InstanceId -Like 'USB\\VID_0B4D&PID_113F*' |
      Where-Object { $_.InstanceId -match '^USB\\\\VID_0B4D&PID_113F\\\\' } | Select-Object -ExpandProperty Status)
    ConvertTo-Json -Compress -InputObject $ids`;
  try{
    const powershell=path.join(process.env.SystemRoot||'C:\\Windows','System32','WindowsPowerShell','v1.0','powershell.exe');
    const {stdout}=await run(powershell,['-NoProfile','-NonInteractive','-Command',script],
      {windowsHide:true,timeout:10000,maxBuffer:12000});
    const statuses=JSON.parse(stdout);
    return {available:statuses.length>0,motion:false,devices:statuses.length,message:statuses.length
      ? 'Portrait 4 USB identity detected. Native registration and cutting require bench verification.'
      : 'No Portrait 4 USB identity detected. Connect it over USB and retry.'};
  }catch{
    return {available:false,motion:false,message:'Windows PnP inventory could not be queried. Check Device Manager for USB VID 0B4D / PID 113F.'};
  }
}

async function bounded(operation){
  const controller=new AbortController();
  let timer;
  try{
    return await Promise.race([Promise.resolve().then(()=>operation(controller.signal)),new Promise((_,reject)=>{
      timer=setTimeout(()=>{controller.abort();reject(Error('Device operation timed out. Inspect the sheet before retrying.'));},commandDeadlineMs);
    })]);
  }finally{clearTimeout(timer);}
}

export class Production{
  constructor(store){
    this.store=store;
    this.locked=false;
    store.db.exec(`
      CREATE TABLE IF NOT EXISTS cut_validations(signature TEXT PRIMARY KEY,data TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS cut_batches(id TEXT PRIMARY KEY,label TEXT NOT NULL,created_at TEXT NOT NULL,
        scope TEXT NOT NULL, layout_hash TEXT NOT NULL,artifact_hash TEXT NOT NULL,capacity INTEGER NOT NULL,validation TEXT);
      CREATE TABLE IF NOT EXISTS cut_sheets(batch_id TEXT NOT NULL REFERENCES cut_batches(id),number INTEGER NOT NULL,
        front INTEGER NOT NULL,back INTEGER,front_output INTEGER,back_output INTEGER,state TEXT NOT NULL,
        changed_at TEXT NOT NULL,sim_status TEXT,PRIMARY KEY(batch_id,number));
      CREATE TABLE IF NOT EXISTS cut_events(event_id INTEGER PRIMARY KEY,batch_id TEXT NOT NULL,number INTEGER NOT NULL,
        event TEXT NOT NULL,time TEXT NOT NULL,detail TEXT);
    `);
  }

  validations(){return this.store.all('SELECT data FROM cut_validations').map(row=>JSON.parse(row.data));}

  saveValidation(plan,evidence){
    const {profile}=plan;
    for(const field of ['material','sku','printer','printer_settings','cutter','firmware','driver','mat','tool','tool_settings','calibration']){
      if(!profile[field])throw Error('Record the actual '+field.replaceAll('_',' ')+' before saving validation.');
    }
    const record={...trialEvidence(evidence),signature:plan.signature,paper:plan.paper,capacity:plan.capacity,
      settings:plan.settings,custom_placements:plan.custom_placements,date:at()};
    this.store.run('INSERT INTO cut_validations(signature,data) VALUES(?,?) ON CONFLICT(signature) DO UPDATE SET data=excluded.data',
      record.signature,JSON.stringify(record));
    return record;
  }

  register(id,label,scope,plan,digest,archivePages=null){
    const pages=plan.selected_pages??plan.pages.map(p=>p.number);
    const position=new Map(pages.map((n,i)=>[n,i+1]));
    this.store.transaction(()=>{
      this.store.run('INSERT INTO cut_batches VALUES(?,?,?,?,?,?,?,?)',
        id,label,at(),JSON.stringify(scope),fingerprint({plan,archivePages}),digest,plan.capacity,
        plan.validation?JSON.stringify(plan.validation):null);
      for(const {number,front,back} of plan.sheets){
        const first=position.get(front)??null, reverse=position.get(back)??null;
        if(first===null&&reverse===null)continue;
        this.store.run('INSERT INTO cut_sheets VALUES(?,?,?,?,?,?,?,?,?)',id,number,front,back,first,reverse,
          first!==null&&(back===null||reverse!==null)?'export-ready':'partial-export',at(),null);
      }
    },{immediate:true});
  }

  list(scope){
    return this.store.all('SELECT id,label,created_at,capacity,validation FROM cut_batches ORDER BY (scope=?) DESC,created_at DESC,id DESC LIMIT 30',
      JSON.stringify(scope)).map(b=>({...b,validation:b.validation?JSON.parse(b.validation).kind:null}));
  }

  batch(id){
    if(typeof id!=='string'||!uuid.test(id))throw Error('Unknown production batch.');
    const row=this.store.get('SELECT * FROM cut_batches WHERE id=?',id);
    if(!row)throw Error('Unknown production batch.');
    return row;
  }

  detail(id){
    const {scope,validation,...batch}=this.batch(id);
    return {...batch,validation:validation?JSON.parse(validation).kind:null,
      sheets:this.store.all('SELECT number,front,back,front_output,back_output,state,changed_at,sim_status FROM cut_sheets WHERE batch_id=? ORDER BY number',id)};
  }

  sheet(id,number){
    this.batch(id);
    if(!Number.isSafeInteger(number)||number<1)throw Error('Unknown physical sheet.');
    const sheet=this.store.get('SELECT * FROM cut_sheets WHERE batch_id=? AND number=?',id,number);
    if(!sheet)throw Error('Unknown physical sheet.');
    return sheet;
  }

  event(id,n,event,detail=null){
    this.store.run('INSERT INTO cut_events(batch_id,number,event,time,detail) VALUES(?,?,?,?,?)',id,n,event,at(),detail);
  }

  change(id,n,{action,confirm}){
    if(this.locked)throw Error('Wait for the cutter simulation to finish.');
    const transitions={printed:{from:['export-ready','reprinted'],to:'printed-confirmed'},
      loaded:{from:['printed-confirmed'],to:'ready-to-cut'},skip:{from:['export-ready','printed-confirmed','ready-to-cut','reprinted'],to:'skipped'},
      inspected:{from:['ready-to-cut'],to:'completed-operator'},
      uncertain:{from:['ready-to-cut'],to:'inspection-required'},
      reprint:{from:['printed-confirmed','ready-to-cut','skipped','export-ready','inspection-required'],to:'reprinted'}};
    if(confirm!==true||typeof action!=='string'||!Object.hasOwn(transitions,action))throw Error('Confirm the requested sheet action.');
    this.store.transaction(()=>{
      const {state}=this.sheet(id,n);
      if(!transitions[action].from.includes(state))throw Error('This action is unavailable in the current sheet state.');
      this.store.run('UPDATE cut_sheets SET state=?,changed_at=?,sim_status=NULL WHERE batch_id=? AND number=?',
        transitions[action].to,at(),id,n);
      this.event(id,n,action);
    },{immediate:true});
    return this.detail(id);
  }

  recover(){
    this.store.run("UPDATE cut_sheets SET sim_status='simulation interrupted' WHERE sim_status IN ('simulating registration','simulating cut')");
  }

  async simulate(id,n,{confirm,device=simulatedDevice,outcome='success'},transport=null,job=null){
    if(confirm!==true||device!==simulatedDevice||!['success','marks-missing','disconnect'].includes(outcome))throw Error('Confirm the requested Portrait 4 simulation.');
    if(this.locked)throw Error('Another cutter simulation is running.');
    const sheet=this.sheet(id,n);
    if(sheet.state!=='ready-to-cut')throw Error('Confirm printing and loading this sheet before simulation.');
    if(sheet.sim_status?.startsWith('simulated cut complete'))throw Error('This sheet already has a completed simulation.');
    this.locked=true;
    transport??=new SimulationTransport(outcome);
    const update=(status,detail=null)=>this.store.transaction(()=>{
      this.store.run('UPDATE cut_sheets SET sim_status=? WHERE batch_id=? AND number=?',status,id,n);
      this.event(id,n,status,detail);
    },{immediate:true});
    try{
      if(!await bounded(signal=>transport.ready(device,signal)))throw Error('The simulated device is unavailable.');
      update('simulating registration');
      if(await bounded(signal=>transport.register(job?.registration,signal))){
        update('simulating cut');
        await bounded(signal=>transport.cut(job?.paths,signal));
        update('simulated cut complete');
      }else update('simulation registration failed');
    }catch(error){update('simulation interrupted',error.message);}
    finally{this.locked=false;}
    return this.detail(id);
  }
}
