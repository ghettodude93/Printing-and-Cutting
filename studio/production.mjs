import {createHash} from 'node:crypto';
import {createReadStream} from 'node:fs';
import {fingerprint,trialEvidence} from './print-cut.mjs';
import {isDeviceId,PORTRAIT_PROTOCOL} from './portrait4.mjs';
import {MATLESS_PROTOCOL_PENDING,isMatless} from './cut-media.mjs';
import {POP_OUT_PROFILE,isArtworkOrder,isArtworkProtocol,WIDE_POP_OUT_PROFILE,popOutProfile,savedPopOutOrder,widePopOutProfile} from './portrait4-popout.mjs';

const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const at = () => new Date().toISOString();
const simulatedDevice = 'portrait-4-simulation';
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
  constructor(store,native=null,preferences=null){
    this.store=store;
    this.native=native;
    this.preferences=preferences;
    this.locked=false;
    this.activeNative=null;
    this.probeAbort=null;
    this.closing=false;
    store.db.exec(`
      CREATE TABLE IF NOT EXISTS cut_validations(signature TEXT PRIMARY KEY,data TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS cut_batches(id TEXT PRIMARY KEY,label TEXT NOT NULL,created_at TEXT NOT NULL,
        scope TEXT NOT NULL, layout_hash TEXT NOT NULL,artifact_hash TEXT NOT NULL,capacity INTEGER NOT NULL,validation TEXT);
      CREATE TABLE IF NOT EXISTS cut_sheets(batch_id TEXT NOT NULL REFERENCES cut_batches(id),number INTEGER NOT NULL,
        front INTEGER NOT NULL,back INTEGER,front_output INTEGER,back_output INTEGER,state TEXT NOT NULL,
        changed_at TEXT NOT NULL,sim_status TEXT,PRIMARY KEY(batch_id,number));
      CREATE TABLE IF NOT EXISTS cut_events(event_id INTEGER PRIMARY KEY,batch_id TEXT NOT NULL,number INTEGER NOT NULL,
        event TEXT NOT NULL,time TEXT NOT NULL,detail TEXT);
      CREATE TABLE IF NOT EXISTS cut_native_jobs(id INTEGER PRIMARY KEY,batch_id TEXT NOT NULL,number INTEGER NOT NULL,
        signature TEXT NOT NULL,device TEXT NOT NULL,firmware TEXT NOT NULL,protocol TEXT NOT NULL,mode TEXT NOT NULL,
        path_count INTEGER NOT NULL,status TEXT NOT NULL,detail TEXT,measured_error REAL,changed_at TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS cut_native_sheet ON cut_native_jobs(batch_id,number,id);
      CREATE INDEX IF NOT EXISTS cut_native_evidence ON cut_native_jobs(signature,status);
      CREATE TABLE IF NOT EXISTS cut_removed_history(batch_id TEXT PRIMARY KEY REFERENCES cut_batches(id));
    `);
  }

  validations(){return this.store.all('SELECT data FROM cut_validations').map(row=>JSON.parse(row.data));}

  saveValidation(plan,evidence,{guided=false}={}){
    if(isMatless(plan))throw Error(MATLESS_PROTOCOL_PENDING);
    const {profile}=plan;
    const required=['material','printer','printer_settings','cutter','firmware','mat','tool','tool_settings'];
    if(!guided)required.push('sku','driver','calibration');
    for(const field of required){
      if(!profile[field])throw Error('Record the actual '+field.replaceAll('_',' ')+' before saving validation.');
    }
    const record={...trialEvidence(evidence),signature:plan.signature,paper:plan.paper,capacity:plan.capacity,
      settings:plan.settings,slots:plan.slots,custom_placements:plan.custom_placements,date:at()};
    if(plan.settings.native){
      const {count}=this.store.get(`SELECT count(*) AS count FROM
        (SELECT DISTINCT batch_id,number FROM cut_native_jobs WHERE signature=? AND status='measured'
          AND protocol=? AND path_count>=?)`,plan.signature,PORTRAIT_PROTOCOL,plan.capacity);
      if(count<record.trials)throw Error('Record measured native results for the requested number of full trial sheets with this exact layout.');
      record.native=true;
    }
    this.store.run('INSERT INTO cut_validations(signature,data) VALUES(?,?) ON CONFLICT(signature) DO UPDATE SET data=excluded.data',
      record.signature,JSON.stringify(record));
    return record;
  }

  register(id,label,scope,plan,digest,archivePages=null,{inTransaction=false}={}){
    const pages=plan.selected_pages??plan.pages.map(p=>p.number);
    const position=new Map(pages.map((n,i)=>[n,i+1]));
    const add=()=>{
      this.store.run('INSERT INTO cut_batches VALUES(?,?,?,?,?,?,?,?)',
        id,label,at(),JSON.stringify(scope),fingerprint({plan,archivePages}),digest,plan.capacity,
        plan.validation?JSON.stringify(plan.validation):null);
      for(const {number,front,back} of plan.sheets){
        const first=position.get(front)??null, reverse=position.get(back)??null;
        if(first===null&&reverse===null)continue;
        this.store.run('INSERT INTO cut_sheets VALUES(?,?,?,?,?,?,?,?,?)',id,number,front,back,first,reverse,
          first!==null&&(back===null||reverse!==null)?'export-ready':'partial-export',at(),null);
      }
    };
    if(inTransaction)add();else this.store.transaction(add,{immediate:true});
  }

  list(scope){
    return this.store.all("SELECT id,label,created_at,capacity,validation FROM cut_batches WHERE json_extract(scope,'$.kind') IS NOT 'calibration' ORDER BY (scope=?) DESC,created_at DESC,id DESC LIMIT 30",
      JSON.stringify(scope)).map(b=>({...b,validation:b.validation?JSON.parse(b.validation).kind:null}));
  }

  listArtwork(){
    return this.store.all(`SELECT b.id,b.label,b.created_at,s.state FROM cut_batches b
      JOIN cut_sheets s ON s.batch_id=b.id AND s.number=1
      WHERE json_extract(b.scope,'$.artworkTrial')=1 AND json_extract(b.scope,'$.popOutOrder') IN ('reverse','reverse-depth5-force12-left-top-bridge4','reverse-depth5-force12-final-three-bridge5','reverse-depth5-force12-final-three-bridge55','reverse-depth5-force12-final-three-bridge6','reverse-depth5-force12-final-three-bridge7','reverse-depth5-force12-card-two-left8','reverse-depth5-force12-card-two-left8-speed4')
      AND NOT EXISTS (SELECT 1 FROM cut_removed_history r WHERE r.batch_id=b.id)
      ORDER BY b.created_at DESC,b.id DESC LIMIT 30`);
  }

  removeArtworkHistory(id){
    const scope=JSON.parse(this.batch(id).scope);
    if(scope.artworkTrial!==true||!isArtworkOrder(scope.popOutOrder))throw Error('Choose a saved artwork job.');
    if(this.store.get("SELECT 1 FROM cut_sheets WHERE batch_id=? AND state IN ('native-registering','native-cutting')",id))
      throw Error('Wait for the cutter to stop before removing this saved job.');
    this.store.run('INSERT OR IGNORE INTO cut_removed_history VALUES(?)',id);
    return this.listArtwork();
  }

  batch(id){
    if(typeof id!=='string'||!uuid.test(id))throw Error('Unknown production batch.');
    const row=this.store.get('SELECT * FROM cut_batches WHERE id=?',id);
    if(!row)throw Error('Unknown production batch.');
    return row;
  }

  detail(id){
    const {scope,validation,...batch}=this.batch(id);
    const popOutOrder=savedPopOutOrder(JSON.parse(scope));
    return {...batch,popOutOrder,reversePopOut:isArtworkOrder(popOutOrder),
      validation:validation?JSON.parse(validation).kind:null,nativeBench:this.native?.bench===true,
      nativeAvailable:this.native?.available===true,
      sheets:this.store.all(`SELECT s.number,s.front,s.back,s.front_output,s.back_output,s.state,s.changed_at,s.sim_status,
        (SELECT j.mode FROM cut_native_jobs j WHERE j.batch_id=s.batch_id AND j.number=s.number ORDER BY j.id DESC LIMIT 1) AS native_mode,
        (SELECT j.status FROM cut_native_jobs j WHERE j.batch_id=s.batch_id AND j.number=s.number ORDER BY j.id DESC LIMIT 1) AS native_status,
        (SELECT j.detail FROM cut_native_jobs j WHERE j.batch_id=s.batch_id AND j.number=s.number ORDER BY j.id DESC LIMIT 1) AS native_detail
        FROM cut_sheets s WHERE batch_id=? ORDER BY number`,id).map(sheet=>({
          ...sheet,retry_before_cut:sheet.state==='inspection-required'&&sheet.native_status==='interrupted'&&
            this.interruptedBeforeCut(id,sheet.number)
        }))};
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
    if(this.locked||this.activeNative)throw Error('Wait for the current cutter operation to finish.');
    const transitions={printed:{from:['export-ready','reprinted'],to:'printed-confirmed'},
      loaded:{from:['printed-confirmed'],to:'ready-to-cut'},skip:{from:['export-ready','printed-confirmed','ready-to-cut','reprinted'],to:'skipped'},
      inspected:{from:['ready-to-cut'],to:'completed-operator'},
      uncertain:{from:['ready-to-cut','native-await-inspection'],to:'inspection-required'},
      reprint:{from:['printed-confirmed','ready-to-cut','native-registered','skipped','export-ready','inspection-required'],to:'reprinted'}};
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
    this.store.transaction(()=>{
      this.store.run("UPDATE cut_sheets SET sim_status='simulation interrupted' WHERE sim_status IN ('simulating registration','simulating cut')");
      this.store.run("UPDATE cut_sheets SET state='inspection-required',changed_at=? WHERE state IN ('native-registering','native-cutting')",at());
      this.store.run("UPDATE cut_native_jobs SET status='interrupted',detail='Card Studio restarted during native motion. Inspect the sheet and cutter.',changed_at=? WHERE status IN ('registering','cutting')",at());
    },{immediate:true});
  }

  async probe(device,{popOut=false}={}){
    if(this.closing||!isDeviceId(device)||!this.native?.available)throw Error('Select an available Portrait 4 interface.');
    if(this.activeNative||this.probeAbort||this.locked)throw Error('A cutter operation is already running.');
    const abort=new AbortController();
    this.probeAbort=abort;
    try{
      if(popOut){
        this.lastPopOutProbe=null;
        const result=await this.native.probePopOut(device,abort.signal);
        this.lastPopOutProbe={...result,time:Date.now()};
        return result;
      }
      return await this.native.session(device,abort.signal,async protocol=>{
        const firmware=await protocol.firmware(),status=await protocol.status();
        this.lastProbe={device,firmware,status};
        return this.lastProbe;
      });
    }finally{this.probeAbort=null;}
  }

  enablePopOutBench({device,confirm}){
    const probe=this.lastPopOutProbe;
    if(this.closing||this.activeNative||this.probeAbort||this.locked)throw Error('Wait for the current cutter operation to finish.');
    if(confirm!==true||!this.native?.available||!this.native.sessionPopOut||!isDeviceId(device)||probe?.device!==device||
      probe.firmware!==POP_OUT_PROFILE.firmware||probe.status!=='unloaded'||Date.now()-probe.time>300000)
      throw Error('Check the unloaded Portrait 4 V1.05 over the Pop Out USB connection before authorizing this test session.');
    this.popOutBench={device,firmware:probe.firmware};
    return {enabled:true};
  }

  enableBench({device,confirm}){
    if(confirm!==true||!this.native?.available||!isDeviceId(device)||this.lastProbe?.device!==device)
      throw Error('Check the connected cutter before enabling a supervised session.');
    if(this.activeNative||this.probeAbort||this.locked)throw Error('Wait for the current operation to finish.');
    this.benchDevice=device;
    this.native.bench=true;
    return {enabled:true};
  }

  trustCutter({device,confirm}){
    if(confirm!==true||this.lastProbe?.device!==device||!isDeviceId(device))
      throw Error('Check the connected cutter before authorizing it.');
    if(this.activeNative||this.probeAbort||this.locked)throw Error('Wait for the current operation to finish.');
    return this.preferences.trust(this.lastProbe);
  }

  async testBlade({confirm,depth}){
    const trusted=this.preferences.read().cutter;
    if(confirm!==true||!trusted||!Number.isInteger(depth)||depth<1||depth>10)
      throw Error('Select an authorized cutter and confirm the bench adjustment.');
    if(!this.native?.available||this.activeNative||this.probeAbort||this.locked||this.closing)
      throw Error('The cutter is unavailable or another operation is active.');
    const abort=new AbortController();
    this.probeAbort=abort;this.bladeTest=null;
    try{
      const result=await this.native.session(trusted.id,abort.signal,protocol=>
        protocol.checkBlade({firmware:trusted.firmware,tool:{depth}}));
      this.bladeTest={device:trusted.id,firmware:trusted.firmware,depth};
      return result;
    }finally{this.probeAbort=null;}
  }

  recordBlade({depth,confirm}){
    if(confirm!==true||!this.bladeTest||depth!==this.bladeTest.depth)
      throw Error('Confirm the physical indicator matches the commanded depth.');
    const next=this.preferences.checkedBlade(this.bladeTest);
    this.bladeTest=null;
    return next;
  }

  nativeQualified(job){
    return Boolean(this.store.get(`SELECT 1 FROM cut_native_jobs WHERE device=? AND firmware=?
      AND protocol=? AND status='measured' AND mode='trial' AND path_count=1 LIMIT 1`,job.device,job.firmware,PORTRAIT_PROTOCOL));
  }

  startArtwork(id,n,{confirm},job,{submitted=false}={}){
    return this.beginNative(id,n,{confirm,mode:'trial',matlessSetup:true,wideClearance:true},job,
      {artworkRun:true,submitted});
  }

  beginNative(id,n,request,job,{artworkRun=false,submitted=false}={}){
    const popOut=popOutProfile(job.protocol),wide=Boolean(popOut?.slots);
    if(isMatless(job)&&!popOut)throw Error(MATLESS_PROTOCOL_PENDING);
    const {confirm,mode,manualDepth,loadAndCut,matlessSetup,wideClearance}=request;
    if(this.closing||!this.native?.available)throw Error('The native Portrait 4 connection is unavailable.');
    if(confirm!==true||!['scan','trial','cut'].includes(mode))throw Error('Confirm the loaded sheet and requested native operation.');
    if(popOut){
      const savedProfile=widePopOutProfile(savedPopOutOrder(JSON.parse(this.batch(id).scope)));
      if((wide&&popOut!==savedProfile)||(!wide&&savedProfile!==WIDE_POP_OUT_PROFILE))
        throw Error('The native cut order must match the saved calibration attempt.');
    }
    const trusted=this.preferences?.read().cutter;
    if(artworkRun&&(!isArtworkOrder(savedPopOutOrder(JSON.parse(this.batch(id).scope)))||mode!=='trial'))
      throw Error('Use the saved reverse-order artwork profile.');
    if(popOut&&(mode==='cut'||!['scan','trial'].includes(mode)||matlessSetup!==true||
      this.popOutBench?.device!==job.device||this.popOutBench?.firmware!==job.firmware||
      job.paths.length<1||job.paths.length>(wide?WIDE_POP_OUT_PROFILE.slots.length:1)||
      (!artworkRun&&popOut.sequence&&job.paths.length!==WIDE_POP_OUT_PROFILE.slots.length)))
      throw Error('Use a supervised Pop Out session and confirm the loaded Letter specimen and cutter setup.');
    if(wide&&mode==='trial'&&wideClearance!==true)
      throw Error('Confirm the seven-card proof clears both pinch rollers and the cutting channel before fitting the blade.');
    if(!popOut&&trusted&&(trusted.id!==job.device||trusted.firmware!==job.firmware))
      throw Error('Reauthorize the saved cutter in Settings after a device or firmware change.');
    if(!popOut&&mode!=='cut'&&!trusted){
      if(!this.native.bench)throw Error('Trial motion requires locally enabling the Portrait 4 bench gate.');
      if(this.benchDevice&&this.benchDevice!==job.device)throw Error('Enable a supervised session for the cutter assigned to this batch.');
    }
    if(!popOut&&mode!=='scan'&&this.preferences&&!this.native.bench&&!trusted)
      throw Error('Authorize the cutter in Settings before moving the blade.');
    if(!popOut&&mode!=='scan'&&job.tool.depth!==undefined&&!trusted?.bladeChecked)
      throw Error('Confirm the physical AutoBlade indicator in Calibration before cutting.');
    if(!popOut&&mode!=='scan'&&job.tool.depth===undefined&&trusted&&manualDepth!==true)
      throw Error('Confirm the manually set blade depth for this saved batch.');
    if(this.activeNative||this.probeAbort||this.locked)throw Error('A cutter operation is already running.');
    const qualified=!popOut&&this.nativeQualified(job);
    if(job.compact&&!qualified)throw Error('Qualify the cutter on a standard-mark trial sheet before using compact registration marks.');
    if(mode==='trial'&&!qualified&&((!wide&&job.paths.length!==1)||job.tool.passes!==1))
      throw Error('Qualify the cutter first with one card and a single-pass trial.');
    if(mode==='cut'&&(!qualified||!this.validations().some(r=>r.native===true&&r.signature===job.signature)))
      throw Error('Production cutting requires a measured cutter qualification and native validation for this exact layout.');
    const attempt=this.store.transaction(()=>{
      const sheet=this.sheet(id,n);
      const combined=artworkRun?(sheet.state==='printed-confirmed'||
        submitted&&['export-ready','reprinted'].includes(sheet.state)):
        mode==='cut'&&loadAndCut===true&&sheet.state==='printed-confirmed';
      if(artworkRun&&!combined)throw Error('Confirm printing and loading this exact sheet first.');
      if(!combined&&!['ready-to-cut','native-registered'].includes(sheet.state))throw Error('Confirm printing and loading this exact sheet first.');
      if(mode==='trial'&&!qualified&&!artworkRun&&sheet.state!=='native-registered')
        throw Error('Run a successful registration-only scan on this sheet before the first test cut.');
      if(popOut&&mode==='trial'&&!artworkRun&&!this.store.get(`SELECT 1 FROM cut_native_jobs WHERE batch_id=? AND number=? AND device=?
        AND signature=? AND protocol=? AND mode='scan' AND status='registered' LIMIT 1`,id,n,job.device,job.signature,job.protocol))
        throw Error('Run a successful native scan on this specimen with the authorized cutter first.');
      if(this.store.get("SELECT 1 FROM cut_sheets WHERE state IN ('native-registering','native-cutting') LIMIT 1"))
        throw Error('Another physical cutter job is active in this library.');
      const result=this.store.run(`INSERT INTO cut_native_jobs(batch_id,number,signature,device,firmware,protocol,
        mode,path_count,status,changed_at) VALUES(?,?,?,?,?,?,?,?,?,?)`,id,n,job.signature,job.device,
        job.firmware,popOut?job.protocol:PORTRAIT_PROTOCOL,mode,job.paths.length,'registering',at());
      this.store.run("UPDATE cut_sheets SET state='native-registering',changed_at=? WHERE batch_id=? AND number=?",at(),id,n);
      if(combined)this.event(id,n,'loaded','Operator confirmed the exact printed sheet before cutting.');
      this.event(id,n,'native-registering',mode);
      return result.lastInsertRowid;
    },{immediate:true});
    const current={id,n,abort:new AbortController()};
    this.activeNative=current;
    const update=(state,status,detail)=>this.store.transaction(()=>{
      const sheet=this.sheet(id,n);
      if(!['native-registering','native-cutting'].includes(sheet.state))throw Error('The physical queue claim was lost.');
      this.store.run('UPDATE cut_sheets SET state=?,changed_at=? WHERE batch_id=? AND number=?',state,at(),id,n);
      this.store.run('UPDATE cut_native_jobs SET status=?,detail=?,changed_at=? WHERE id=?',status,detail,at(),attempt);
      this.event(id,n,state,detail);
    },{immediate:true});
    const timer=setTimeout(()=>current.abort.abort(Error('The native cutter job timed out.')),wide?330000:240000);
    current.done=(async()=>{
      try{
        const execute=async protocol=>{
          const registered=popOut?await protocol.registerPopOut(job,mode==='scan'):await protocol.register(job,mode==='scan',
            ()=>update('native-registering','registering',`Adjusting AutoBlade to depth ${job.tool.depth}.`),
            ()=>update('native-registering','registering','Searching for the optical registration marks.'));
          if(!registered)return 'failed';
          this.event(id,n,'native-registration-success');
          if(mode==='scan')return 'registered';
          current.abort.signal.throwIfAborted();
          update('native-cutting','cutting','Registration acknowledged. Cutting the saved sheet paths.');
          const cut=popOut?await protocol.cutPopOut(job):await protocol.cut(job,(index,pass)=>this.store.run('UPDATE cut_native_jobs SET detail=? WHERE id=?',
            `Controller returned to ready after path ${index}, pass ${pass}.`,attempt));
          return cut.observed?'inspect':'unconfirmed';
        };
        const result=popOut?await this.native.sessionPopOut(job,mode,current.abort.signal,execute):
          await this.native.session(job.device,current.abort.signal,execute);
        current.abort.signal.throwIfAborted();
        if(result==='registered')update('native-registered','registered','Optical registration acknowledged. No cut was issued.');
        else if(result==='failed')update('inspection-required','registration-failed','Registration failed. Inspect the sheet before retrying.');
        else if(result==='inspect')update('native-await-inspection','await-inspection','Controller reported motion then ready. Inspect the physical cuts before recording completion.');
        else update('inspection-required','unconfirmed','Motion was not observed for a command block. Remaining moves were withheld. Inspect the cutter and sheet.');
      }catch(error){
        const note=current.abort.signal.aborted?
          'Host operation cancelled or timed out. The cutter may continue executing queued motion. Inspect it before continuing.':
          String(error.message).slice(0,230)+' Inspect the cutter before continuing.';
        try{update('inspection-required','interrupted',note);}catch{/* Another process recovered this claim. */}
      }finally{clearTimeout(timer);this.activeNative=null;}
    })();
    return this.detail(id);
  }

  cancelNative(id,n,confirm){
    if(confirm!==true||this.activeNative?.id!==id||this.activeNative.n!==n)throw Error('This native operation is no longer active.');
    this.activeNative.abort.abort();
    return this.detail(id);
  }

  recordArtworkInspection(id,n,{confirm,result,notes=''}){
    if(this.activeNative||confirm!==true||!['accepted','needs-review'].includes(result)||
      typeof notes!=='string'||notes.length>240)
      throw Error('Confirm what you observed on the finished artwork sheet.');
    this.store.transaction(()=>{
      if(this.sheet(id,n).state!=='native-await-inspection')
        throw Error('This artwork sheet is no longer awaiting inspection.');
      const job=this.store.get(`SELECT id,protocol,status,mode,path_count FROM cut_native_jobs
        WHERE batch_id=? AND number=? ORDER BY id DESC LIMIT 1`,id,n);
      if(job?.status!=='await-inspection'||job.mode!=='trial'||job.path_count<1||job.path_count>7||!isArtworkProtocol(job.protocol))
        throw Error('No completed seven-card cutter run could be verified for this sheet.');
      const accepted=result==='accepted',detail=notes.trim()||
        (accepted?'Operator accepted the artwork result.':'Operator found an issue during artwork inspection.');
      this.store.run('UPDATE cut_native_jobs SET status=?,detail=?,changed_at=? WHERE id=?',
        accepted?'artwork-accepted':'artwork-review',detail,at(),job.id);
      this.store.run('UPDATE cut_sheets SET state=?,changed_at=? WHERE batch_id=? AND number=?',
        accepted?'completed-operator':'inspection-required',at(),id,n);
      this.event(id,n,accepted?'native-artwork-accepted':'native-artwork-review',detail);
    },{immediate:true});
    return this.detail(id);
  }

  interruptedBeforeCut(id,n){
    // The queue records this checkpoint before sending any cut commands.
    const events=this.store.all(`SELECT event,detail FROM cut_events WHERE batch_id=? AND number=?
      AND event_id >= (SELECT MAX(event_id) FROM cut_events WHERE batch_id=? AND number=? AND event='native-registering')
      ORDER BY event_id`,id,n,id,n);
    return events.length===2&&events[0].detail==='trial'&&events[1].event==='inspection-required';
  }

  retryArtworkRegistration(id,n,{confirm,uncut}){
    if(this.activeNative||this.probeAbort||confirm!==true)throw Error('Inspect the sheet before retrying registration.');
    this.store.transaction(()=>{
      const latest=this.store.get('SELECT status FROM cut_native_jobs WHERE batch_id=? AND number=? ORDER BY id DESC LIMIT 1',id,n);
      const interrupted=latest?.status==='interrupted'&&uncut===true&&this.interruptedBeforeCut(id,n);
      if(this.sheet(id,n).state!=='inspection-required'||!(latest?.status==='registration-failed'||interrupted))
        throw Error('Only an inspected, uncut sheet can be retried after a registration failure or an interruption before cutting.');
      this.store.run("UPDATE cut_sheets SET state='printed-confirmed',changed_at=? WHERE batch_id=? AND number=?",at(),id,n);
      this.event(id,n,'native-artwork-registration-retry','Operator inspected the uncut sheet.');
    },{immediate:true});
    return this.detail(id);
  }

  skipArtworkSheet(id,n,{confirm}){
    if(this.activeNative||confirm!==true)throw Error('Remove the inspected sheet before skipping it.');
    this.store.transaction(()=>{
      if(this.sheet(id,n).state!=='inspection-required')throw Error('Only a sheet awaiting inspection can be skipped here.');
      this.store.run("UPDATE cut_sheets SET state='skipped',changed_at=? WHERE batch_id=? AND number=?",at(),id,n);
      this.event(id,n,'native-artwork-skipped','Operator removed the sheet after inspection.');
    },{immediate:true});
    return this.detail(id);
  }

  measureNative(id,n,{confirm,trimError,notes,width,height,retained,throughCut,releasedCleanly,safeFeed}){
    if(this.activeNative||confirm!==true)throw Error('Confirm the physical inspection once the cutter stops.');
    this.store.transaction(()=>{
      if(this.sheet(id,n).state!=='native-await-inspection')throw Error('No native cut is awaiting physical inspection.');
      const job=this.store.get("SELECT id,mode,protocol FROM cut_native_jobs WHERE batch_id=? AND number=? AND status='await-inspection' ORDER BY id DESC LIMIT 1",id,n);
      if(!job)throw Error('Native attempt could not be verified.');
      if(popOutProfile(job.protocol)){
        const dimensions=[width,height,trimError],observations={retained,throughCut,releasedCleanly,safeFeed};
        if(!dimensions.every(value=>Number.isFinite(value)&&value>=0&&value<=300)||width===0||height===0||
          !Object.values(observations).every(value=>typeof value==='boolean')||typeof notes!=='string'||notes.length>240)
          throw Error('Record measured dimensions, trim error and a separate retention, cutting and feed observation.');
        const maxError=Math.max(trimError,Math.abs(width-63),Math.abs(height-88));
        const passed=maxError<=.250000001&&Object.values(observations).every(Boolean);
        const detail=JSON.stringify({width,height,trimError,...observations,notes});
        this.store.run('UPDATE cut_native_jobs SET status=?,measured_error=?,detail=?,changed_at=? WHERE id=?',
          passed?'bench-measured':'bench-review',maxError,detail,at(),job.id);
        this.store.run('UPDATE cut_sheets SET state=?,changed_at=? WHERE batch_id=? AND number=?',
          passed?'completed-operator':'inspection-required',at(),id,n);
        this.event(id,n,passed?'native-popout-bench-measured':'native-popout-bench-review',detail);
        return;
      }
      const trial=job.mode==='trial';
      if(trial&&(!Number.isFinite(trimError)||trimError<0||trimError>.25||
        typeof notes!=='string'||!notes.trim()||notes.length>240))throw Error('Enter the trial trim error (0–0.25 mm) and measurement notes.');
      const detail=trial?notes.trim():'Operator inspected the completed production cut.';
      this.store.run('UPDATE cut_native_jobs SET status=?,measured_error=?,detail=?,changed_at=? WHERE id=?',
        trial?'measured':'inspected',trial?trimError:null,detail,at(),job.id);
      this.store.run("UPDATE cut_sheets SET state='completed-operator',changed_at=? WHERE batch_id=? AND number=?",at(),id,n);
      this.event(id,n,trial?'native-inspection-measured':'native-inspection-confirmed',detail);
    },{immediate:true});
    return this.detail(id);
  }

  async close(){
    this.closing=true;
    this.probeAbort?.abort();
    const current=this.activeNative;
    if(current){current.abort.abort();await current.done;}
  }

  async simulate(id,n,{confirm,device=simulatedDevice,outcome='success'},transport=null,job=null){
    if(confirm!==true||device!==simulatedDevice||!['success','marks-missing','disconnect'].includes(outcome))throw Error('Confirm the requested Portrait 4 simulation.');
    if(this.locked||this.activeNative||this.probeAbort)throw Error('Another cutter operation is running.');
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
