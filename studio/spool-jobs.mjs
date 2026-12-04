import {randomUUID} from 'node:crypto';

export class SpoolJobs {
  constructor(store,preferences,list,submit,queueAction){
    Object.assign(this,{store,preferences,list,submit,queueAction});
    this.active=false;
    store.db.exec(`CREATE TABLE IF NOT EXISTS cut_print_jobs(
      id TEXT PRIMARY KEY,artifact TEXT NOT NULL,page INTEGER NOT NULL,
      status TEXT NOT NULL,created TEXT NOT NULL,detail TEXT);
      CREATE INDEX IF NOT EXISTS cut_print_jobs_artifact ON cut_print_jobs(artifact,page);
      UPDATE cut_print_jobs SET status='uncertain',detail='Submission interrupted; check the Windows print queue.' WHERE status='submitting';
    `);
  }
  latest(id,page){
    return this.store.get('SELECT id,status,detail FROM cut_print_jobs WHERE artifact=? AND page=? ORDER BY rowid DESC LIMIT 1',id,page);
  }
  async status(id,page,queue,cancel){
    const job=this.latest(id,page),saved=this.preferences.read();
    if(!job||job.status!=='submitted'||!queue||saved.queue!==queue)
      throw Error('No confirmed Windows submission for this page on the saved printer.');
    const result=await this.queueAction({queue,document:job.detail,cancel});
    if(result.status==='cancel-requested')this.store.run("UPDATE cut_print_jobs SET status='cancel-requested' WHERE id=?",job.id);
    return result;
  }
  async print(id,page,{plan,filename,member,confirmRetry=false}){
    const saved=this.preferences.read();
    if(!saved.queue||!saved.printerConfirmed)throw Error('Confirm the printer driver settings once in Settings before submitting prints.');
    if(!member||member.size>100*1024*1024)throw Error('Use individual PDFs or export this page to print it.');
    const spec=plan.pages.find(p=>p.number===page);
    if(!spec)throw Error('The saved PDF page is unavailable.');
    if(this.active)throw Error('Wait for the active print submission.');
    if(this.latest(id,page)&&confirmRetry!==true)throw Error('This page has a previous print attempt. Check the physical output and queue before confirming a reprint.');
    if(saved.queue!==plan.profile.printer)throw Error('The saved printer changed. Prepare the sheet again with the printer you intend to use.');
    const reverse=spec.side==='reverse'||spec.side==='alignment-reverse';
    if(reverse){
      const front=plan.pages.find(p=>p.sheet===spec.sheet&&p.side===(spec.proof?'alignment-first':'first'));
      if(!front||this.latest(id,front.number)?.status!=='submitted')
        throw Error('Submit the first side before printing the reverse.');
    }
    this.active=true;
    const attempt=randomUUID(),name=`Card Studio ${id.slice(0,8)} page ${page} [${attempt.slice(0,8)}]`;
    try{
      const queue=(await this.list()).find(q=>q.name===saved.queue&&q.driver===saved.printerDriver);
      if(!queue)throw Error('The saved printer or driver is unavailable. Check Windows and Settings.');
      const artBounds=item=>{
        if(!plan.artwork_trial||plan.compensation.method==='off')return item.bleed;
        const {trim}=item,{printable}=plan;
        // Conservative driver check for the complete compensated PDF, including its waste-area ink.
        const x=Math.max(printable.x,trim.x-2),y=Math.max(printable.y,trim.y-2);
        return {x,y,w:Math.min(printable.x+printable.w,trim.x+trim.w+2)-x,
          h:Math.min(printable.y+printable.h,trim.y+trim.h+2)-y};
      };
      const ink=[...spec.marks,...spec.cards.map(artBounds),...(spec.proof?.box?[spec.proof.box]:spec.proof?.crosses??[])];
      if(spec.proof||plan.diagnostic)ink.push({x:plan.printable.x+4,y:plan.printable.y+2,w:plan.printable.w-8,h:12});
      const x=Math.min(...ink.map(r=>r.x)),y=Math.min(...ink.map(r=>r.y));
      const bounds={x,y,w:Math.max(...ink.map(r=>r.x+r.w))-x,h:Math.max(...ink.map(r=>r.y+r.h))-y};
      if(!Object.values(bounds).every(Number.isFinite))throw Error('This page has no printable content.');
      let printerOptions;
      try{printerOptions=JSON.parse(plan.profile.printer_settings);}catch{}
      const driverSettings=this.preferences.driverPreset(printerOptions?.[7],queue);
      this.store.run('INSERT INTO cut_print_jobs VALUES(?,?,?,?,?,?)',attempt,id,page,'submitting',new Date().toISOString(),null);
      try{
        const result=await this.submit({queue:queue.name,name,width:plan.width,height:plan.height,paper:plan.paper,
          landscape:plan.settings.landscape,quality:plan.diagnostic?'standard':printerOptions?.[2]??'high',
          color:plan.diagnostic?'grayscale':printerOptions?.[3]??'color',bounds,driverSettings},filename,member);
        if(result.status!=='submitted'||result.document!==name)throw Error('Windows returned an unrecognized print result.');
        this.store.run("UPDATE cut_print_jobs SET status='submitted',detail=? WHERE id=?",name,attempt);
        return {attempt,status:'submitted',message:'Sent to the Windows print queue. Check that the physical sheet printed correctly.'};
      }catch(error){
        this.store.run("UPDATE cut_print_jobs SET status='uncertain',detail=? WHERE id=?",String(error.message).slice(0,240),attempt);
        throw error;
      }
    }finally{this.active=false;}
  }
}
