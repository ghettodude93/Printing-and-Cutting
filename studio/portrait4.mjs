import path from 'node:path';
import fs from 'node:fs';
import {spawn,execFile} from 'node:child_process';
import {createInterface} from 'node:readline';
import {promisify} from 'node:util';
import {setTimeout as delay} from 'node:timers/promises';

export const PORTRAIT_PROTOCOL='portrait4-usbprint-type2-v1';
export const isDeviceId=value=>typeof value==='string'&&/^[a-f0-9]{32}$/.test(value);
const run=promisify(execFile);
const esc=Buffer.from([27,5]);
const init=Buffer.from([27,4]);
const mm=value=>Math.round(value*20);
const frame=(...commands)=>Buffer.from(commands.join('\x03')+'\x03','ascii');
const hasFirmware=value=>typeof value==='string'&&value.length<=72&&
  /^(?:(?:silhouette )?portrait\s*4[ ._-]+)?v?\d+(?:\.\d+)+(?:[ ._-][a-z0-9._-]+)*$/i.test(value);

export class ReplyFrames {
  #pending=[];
  #ready=[];
  push(packet){
    for(const byte of packet){
      if(byte===3){
        if(!this.#pending.length||this.#ready.length>=32)throw Error('Unexpected empty or oversized Portrait 4 response.');
        this.#ready.push(Buffer.from(this.#pending).toString('ascii'));
        this.#pending=[];
      }else{
        if(byte<32||byte>126||this.#pending.length>=128)throw Error('Invalid Portrait 4 response framing.');
        this.#pending.push(byte);
      }
    }
  }
  next(){return this.#ready.shift();}
  get pending(){return this.#ready.length>0||this.#pending.length>0;}
}

export function nativeTool({force=10,speed=4,passes=1}={}){
  if(!Number.isInteger(force)||force<1||force>20||!Number.isInteger(speed)||speed<1||speed>10||
    !Number.isInteger(passes)||passes<1||passes>2)throw Error('Portrait 4 force must be 1–20, speed 1–10 and passes 1–2.');
  return {force,speed,passes};
}

export function makeNativeJob(plan,sheetNumber,job){
  const reg=job.registration;
  // Keep the source-supported Type 2 mark geometry. A4 changes only the two
  // measured spans, and needs independent operator validation.
  const paper=plan.paper==='Letter'?[215.9,279.4,184.1,247.6]:plan.paper==='A4'?[210,297,178.2,265.2]:null;
  if(!paper||reg?.id!=='type-2-sangala-trial-v1'||reg.inset!==15.9||reg.arm!==20||reg.stroke!==.5||
    reg.square!==5||reg.mat_width!==paper[0]||reg.mat_height!==paper[1]||reg.span_x!==paper[2]||reg.span_y!==paper[3])
    throw Error('Use the native bench registration profile: Letter or A4, 15.9 mm inset, 20 mm arms and 0.5 mm strokes.');
  const device=plan.profile?.cutter,firmware=plan.profile?.firmware,profile=plan.settings.native;
  if(!isDeviceId(device)||!hasFirmware(firmware)||profile?.protocol!==PORTRAIT_PROTOCOL)
    throw Error('Probe the native cutter and save its USB identity, firmware and native tool profile before exporting this batch.');
  if(job.sheet!==sheetNumber||!Array.isArray(job.paths)||job.paths.length<1||job.paths.length>9)
    throw Error('The native bench supports one through nine actual cut paths on a sheet.');
  // Firmware makes the square mark the origin. Convert the immutable mat plan
  // to that origin once, then quantize to GPGL 0.05 mm steps in Y, X order.
  const occupied=[];
  const paths=job.paths.map(points=>{
    if(!Array.isArray(points)||points.length<5||points.length>150||
      points[0][0]!==points.at(-1)[0]||points[0][1]!==points.at(-1)[1])throw Error('Invalid closed cut path.');
    const coords=[];
    for(const point of points){
      if(!Array.isArray(point)||point.length!==2||!point.every(Number.isFinite))throw Error('Invalid cut coordinate.');
      const [x,y]=point;
      if(x<reg.inset||x>Math.round((reg.mat_width-reg.inset)*100)/100||
        y<reg.inset||y>Math.round((reg.mat_height-reg.inset)*100)/100)throw Error('A cut path exceeds the registration frame.');
      const key=[mm(y-reg.inset),mm(x-reg.inset)];
      if(!coords.length||key.join()!==coords.at(-1).join())coords.push(key);
    }
    const y=coords.map(p=>p[0]),x=coords.map(p=>p[1]);
    const span=[Math.min(...y),Math.max(...y),Math.min(...x),Math.max(...x)];
    if(coords.length<5||coords[0].join()!==coords.at(-1).join()||span[0]===span[1]||span[2]===span[3]||
      occupied.some(([a,b,c,d])=>span[0]<b&&a<span[1]&&span[2]<d&&c<span[3]))throw Error('Cut paths overlap or collapse at device precision.');
    occupied.push(span);
    return [`M${coords[0]}`,...coords.slice(1).map(p=>`D${p}`),`M${coords.at(-1)}`];
  });
  return {device,firmware,tool:nativeTool(profile),paths,signature:plan.signature,span:[mm(reg.span_y),mm(reg.span_x)]};
}

class UsbHelperSession{
  #pending=null;
  #stopped=false;
  constructor(helper,id,signal){
    this.child=spawn(helper,['session',id],{windowsHide:true,stdio:['pipe','pipe','ignore']});
    this.exit=new Promise(resolve=>this.child.once('close',resolve));
    this.lines=createInterface({input:this.child.stdout});
    this.lines.on('line',line=>{
      const waiting=this.#pending;
      if(!waiting)return this.child.kill();
      if(line.startsWith('ERR '))waiting.reject(Error(Buffer.from(line.slice(4),'base64').toString('utf8')));
      else waiting.resolve(line);
    });
    const failed=error=>this.#pending?.reject(error);
    this.child.on('error',failed);
    this.child.stdin.on('error',failed);
    this.child.once('close',()=>{this.#stopped=true;failed(Error('The USB helper disconnected or stopped.'));});
    this.abort=()=>this.child.kill();
    this.signal=signal;
    signal.addEventListener('abort',this.abort,{once:true});
    if(signal.aborted)this.abort();
  }
  async request(line,timeout=6500){
    if(this.#pending||this.#stopped||this.signal.aborted)throw Error('The USB helper is busy, closed or cancelled.');
    let timer;
    try{
      return await new Promise((resolve,reject)=>{
        this.#pending={resolve,reject};
        timer=setTimeout(()=>{reject(Error('Portrait 4 USB helper timed out.'));this.child.kill();},timeout);
        if(line!==null)this.child.stdin.write(line+'\n');
      });
    }finally{clearTimeout(timer);this.#pending=null;}
  }
  async open(){if(await this.request(null)!=='OK')throw Error('Unexpected USB open acknowledgement.');}
  async write(bytes){
    if(await this.request('W '+bytes.toString('base64'))!=='OK')throw Error('Unexpected USB write acknowledgement.');
  }
  async read(timeout){
    const line=await this.request('R '+timeout,timeout+1500);
    if(line==='WAIT')return null;
    if(!line.startsWith('DATA '))throw Error('Unexpected USB read acknowledgement.');
    const bytes=Buffer.from(line.slice(5),'base64');
    if(!bytes.length||bytes.length>64)throw Error('Invalid USB packet size.');
    return bytes;
  }
  async close(){
    this.signal.removeEventListener('abort',this.abort);
    if(!this.#stopped)this.child.stdin.end('Q\n');
    const timer=setTimeout(()=>this.child.kill(),3000);
    try{await this.exit;}
    finally{clearTimeout(timer);this.lines.close();}
  }
}

export class PortraitProtocol{
  #reader=new ReplyFrames();
  #registeredJob=null;
  constructor(link,signal,{replyMs=2500,scanMs=60000,moveMs=30000,pollMs=300}={}){
    Object.assign(this,{link,signal,replyMs,scanMs,moveMs,pollMs});
  }
  async #reply(timeout){
    const end=performance.now()+timeout;
    while(performance.now()<end){
      this.signal.throwIfAborted();
      const value=this.#reader.next();
      if(value!==undefined)return value;
      const data=await this.link.read(Math.max(1,Math.min(1000,Math.ceil(end-performance.now()))));
      if(data)this.#reader.push(data);
    }
    throw Error('Portrait 4 response timed out.');
  }
  async #write(bytes){
    this.signal.throwIfAborted();
    if(this.#reader.pending)throw Error('Unexpected extra Portrait 4 response; the stream is out of sync.');
    await this.link.write(bytes);
  }
  async firmware(){
    await this.#write(frame('FG'));
    const reply=(await this.#reply(this.replyMs)).trim();
    if(!hasFirmware(reply))throw Error('Unrecognized Portrait 4 firmware response '+JSON.stringify(reply)+'.');
    return reply;
  }
  async status(){
    await this.#write(esc);
    const response=await this.#reply(this.replyMs);
    if(!['0','1','2'].includes(response))throw Error('Unexpected Portrait 4 readiness response '+JSON.stringify(response)+'.');
    return {0:'ready',1:'moving',2:'unloaded'}[response];
  }
  async waitReady(motionRequired=false){
    const end=performance.now()+this.moveMs;
    let moved=false;
    do{
      const status=await this.status();
      if(status==='unloaded')throw Error('The Portrait 4 reports that the mat is unloaded.');
      if(status==='ready')return !motionRequired||moved;
      moved=true;
      await delay(this.pollMs,undefined,{signal:this.signal});
    }while(performance.now()<end);
    throw Error('Portrait 4 did not return to ready.');
  }
  async register(job,scanOnly=false){
    this.#registeredJob=null;
    const firmware=await this.firmware();
    if(firmware!==job.firmware)throw Error('The cutter firmware differs from the saved batch profile.');
    if(await this.status()!=='ready')throw Error('The Portrait 4 must be ready with the mat loaded.');
    await this.#write(init);
    if(await this.firmware()!==firmware)throw Error('The cutter firmware response changed after initialization.');
    await this.#write(frame('TG11','FN0','TB50,0','\\0,0','Z6096,4318'));
    if(!scanOnly){
      const {force,speed}=job.tool;
      await this.#write(frame(`FX${force},1`,'TJ0',`!${speed},1`,'FC0,1,1','FE0,1',
        'FF1,0,1','FF1,1,1',`FX${force},1`,'TJ3','FC18,1,1'));
    }
    if(await this.status()!=='ready')throw Error('Portrait 4 did not report ready after setup.');
    await this.#write(frame('TB50,0','TB99','TB52,2','TB51,400','TB53,10','TB55,1'));
    // Window from the source's Portrait model optical approach: 15.9 - 10 mm
    // down-page, and 15.9 - 10 - 30 mm on the carriage axis.
    await this.#write(frame(`TB123,${job.span},118,-482`));
    const result=await this.#reply(this.scanMs);
    if(result==='    0'&&!this.#reader.pending){if(!scanOnly)this.#registeredJob=job;return true;}
    if(result==='    1'&&!this.#reader.pending)return false;
    throw Error('Ambiguous optical registration response '+JSON.stringify(result)+'. Inspect the machine and sheet.');
  }
  async cut(job,onPath=()=>{}){
    if(this.#registeredJob!==job)throw Error('Successful optical registration is required before sending a cut.');
    this.#registeredJob=null; // One attempt per acknowledged scan, even on timeout.
    if(await this.status()!=='ready')throw Error('Portrait 4 is not ready after registration.');
    for(let pass=0;pass<job.tool.passes;pass++)for(const [index,commands] of job.paths.entries()){
      let group=[],length=0;
      for(const command of commands){
        if(length+command.length+1>1024){
          await this.#write(frame(...group));
          if(!await this.waitReady(true))return {observed:false};
          group=[];length=0;
        }
        group.push(command);length+=command.length+1;
      }
      if(group.length){
        await this.#write(frame(...group));
        if(!await this.waitReady(true))return {observed:false};
      }
      onPath(index+1,pass+1);
    }
    // USB write + ready does not prove the blade cut this sheet. The caller
    // must require inspection even with an observed moving-to-ready transition.
    return {observed:true};
  }
}

export function windowsPortrait(root,env=process.env){
  const helper=[env.CARD_STUDIO_PORTRAIT_HELPER,path.join(root,'runtime','PortraitUsb.exe'),
    path.join(root,'output','windows','PortraitUsb.exe')].filter(Boolean).find(file=>path.isAbsolute(file)&&fs.existsSync(file));
  const available=process.platform==='win32'&&Boolean(helper);
  return {
    available,bench:available&&env.CARD_STUDIO_PORTRAIT_BENCH==='1',
    async discover(){
      if(!available)return {devices:[],bench:false,message:'Build or install the Card Studio Windows USB helper to use native Portrait 4 controls.'};
      const {stdout}=await run(helper,['list'],{windowsHide:true,timeout:5000,maxBuffer:4000});
      const [, ...ids]=stdout.trim().split(' ');
      if(!/^OK(?: |\r?\n)/.test(stdout)||!ids.every(isDeviceId))throw Error('Portrait 4 USBPRINT discovery returned an invalid response.');
      return {devices:ids.map(id=>({id,model:'Silhouette Portrait 4'})),bench:this.bench,
        message:ids.length?'Portrait 4 USBPRINT interface detected. Probe to check firmware and readiness.':
          'No Portrait 4 USBPRINT interface detected. Connect the cutter by USB and close other cutter applications.'};
    },
    async session(device,signal,work){
      if(!available||!isDeviceId(device))throw Error('Select a supported Portrait 4 USB interface.');
      signal.throwIfAborted();
      const link=new UsbHelperSession(helper,device,signal);
      try{await link.open();return await work(new PortraitProtocol(link,signal));}
      finally{await link.close();}
    }
  };
}
