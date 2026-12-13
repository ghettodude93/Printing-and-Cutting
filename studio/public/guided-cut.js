import {bridgeTable} from './production-settings.js';
const path='/api/production/';
const post=(api,url,body={})=>api(url,{method:'POST',body});
const escape=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const epson=printer=>/ET[- ]?2900/i.test(printer.name+' '+printer.driver);
const statusLabels={
  'export-ready':'Ready to print','reprinted':'Ready to print','printed-confirmed':'Ready to load',
  'ready-to-cut':'Ready to scan','native-registering':'Scanning registration marks','native-registered':'Ready to cut',
  'native-cutting':'Cutting','native-await-inspection':'Ready to inspect','completed-operator':'Accepted',
  'inspection-required':'Needs inspection','skipped':'Skipped',
};
const stages=['Print','Load & scan','Cut','Inspect'];
const stageFor=({state,native_mode})=>{
  if(['export-ready','reprinted'].includes(state))return 0;
  if(state==='native-registering'&&native_mode==='trial')return 2;
  if(['printed-confirmed','ready-to-cut','native-registering'].includes(state))return 1;
  if(['native-registered','native-cutting'].includes(state))return 2;
  return 3;
};
const canPrint=sheet=>['export-ready','reprinted'].includes(sheet.state);
const remainingToPrint=(batch,number)=>batch.sheets.filter(sheet=>
  sheet.number>=number&&canPrint(sheet)&&!sheet.printed_front);
const remainingToRetry=(batch,number)=>batch.sheets.filter(sheet=>sheet.number>number&&canPrint(sheet));
const moving=sheet=>['native-registering','native-cutting'].includes(sheet?.state);
const button=(action,label,primary=false)=>`<button type="button" class="button${primary?' primary':''}" data-guided-action="${action}">${label}</button>`;

export async function prepareGuidedSheet(api,{deckId,cardIds,items,tokensOnly=false,includeTokens=true,tokenQuantities}={}){
  const count=deckId?cardIds?.length:items?.reduce((total,item)=>total+item.quantity,0);
  if((!deckId||cardIds)&&(!Number.isInteger(count)||count<1||count>1000))
    throw Error('Select 1–1,000 cards for Print & Cut.');
  const saved=await post(api,path+'preferences');
  const preferred={name:saved.queue,driver:saved.printerDriver};
  const detected=epson(preferred)?[]:(await post(api,path+'printers').catch(()=>({printers:[]}))).printers.filter(epson);
  const printer=epson(preferred)?preferred:detected.find(q=>/^ET-2900 Series\(Network\)$/i.test(q.name))??
    (detected.length===1?detected[0]:{name:'Epson ET-2900',driver:''});
  const preset=saved.queue===printer.name?saved.materials?.['koala-matless']?.driverPreset:null;
  const material=saved.productionMaterial==='koala-260'?'koala-260':'koala-matless';
  const settings={
    production_mode:'cut',cut_artwork_trial:true,cut_artwork_production:true,
    face_mode:'fronts',quality:'full',download_mode:'link',
    artwork_material:material,artwork_bleed_mm:saved.artworkBleed?.[material],
    cut_material:saved.materials?.[material]?.cut_material??'Koala double-sided glossy inkjet cardstock',
    cut_printer:printer.name,
    cut_printer_settings:JSON.stringify([printer.driver,'Epson Premium Photo Paper Glossy','high','color',false,100,false,preset??null]),
    ...(deckId?{card_ids:cardIds,quantities:true,include_tokens:tokensOnly||includeTokens,print_tokens_only:tokensOnly,token_quantities:tokenQuantities}:{items:items.map(({id,quantity})=>({id,quantity}))}),
  };
  const base=deckId?'/api/decks/'+encodeURIComponent(deckId)+'/':'/api/print/';
  const pdf=await post(api,base+(deckId?'print.pdf':'pdf'),settings);
  return pdf.batch_id;
}

export class GuidedCutPage{
  constructor(root,{api,batchId,confirm=message=>window.confirm(message),navigate=hash=>{location.hash=hash;}}){
    Object.assign(this,{root,api,batchId,confirm,navigate});
    this.batchRead=0;
    this.click=event=>{
      const control=event.target.closest('[data-guided-action]');
      if(control?.dataset.guidedAction==='delete-saved')this.deleteSaved(control.dataset.batch);
      else if(control)this.run(control.dataset.guidedAction);
    };
    this.previewError=event=>{
      if(!event.target.matches?.('.guided-pdf'))return;
      event.target.hidden=true;
      event.target.nextElementSibling.hidden=false;
    };
    root.addEventListener('click',this.click);
    root.addEventListener('error',this.previewError,true);
    this.ready=this.load();
  }

  dispose(){
    this.disposed=true;
    clearTimeout(this.timer);
    this.root.removeEventListener('click',this.click);
    this.root.removeEventListener('error',this.previewError,true);
  }

  async load(){
    this.root.innerHTML='<section class="guided-cut"><h1>Print &amp; Cut</h1><p role="status">Opening your sheets…</p></section>';
    try{
      if(this.batchId){
        await this.readBatch();
        if(this.batch.artworkProduction){
          await this.checkHardware();
          await this.readBatch();
        }
      }
      else [this.tray,this.batches]=await Promise.all([this.api('/api/print-tray'),post(this.api,path+'artwork-batches')]);
    }catch(error){this.error=error.message;}
    this.render();
    this.poll();
  }

  async readBatch(){
    const read=++this.batchRead;
    const batch=await this.api(path+'batch/'+encodeURIComponent(this.batchId));
    if(!batch.artworkTrial||!batch.reversePopOut||!batch.sheets.length||
      (!batch.artworkProduction&&batch.sheets.length!==1))
      throw Error('This page opens saved seven-card artwork sheets. Use the original print settings to manage other batches.');
    if(read===this.batchRead){
      this.batch=batch;
      this.number??=batch.sheets.find(sheet=>moving(sheet))?.number??
        batch.sheets.find(sheet=>!['completed-operator','skipped'].includes(sheet.state))?.number??batch.sheets.at(-1).number;
      this.sheet=batch.sheets.find(sheet=>sheet.number===this.number);
    }
  }

  async checkHardware(){
    this.hardware=await post(this.api,path+'artwork-hardware',{checkEmpty:true});
  }

  poll(){
    clearTimeout(this.timer);
    if(this.disposed||this.busy||!this.batch?.sheets.some(moving))return;
    this.timer=setTimeout(async()=>{
      const state=this.sheet.state,previousError=this.error;
      try{await this.readBatch();this.error='';}
      catch(error){this.error=error.message;}
      if(this.sheet.state!==state||this.error!==previousError)this.render();
      this.poll();
    },1200);
  }

  async deleteSaved(id){
    const job=this.batches?.find(batch=>batch.id===id);
    if(this.disposed||this.busy||!job||!this.confirm(`Delete the saved job “${job.label}” (${id.slice(0,8)}) from All sheets?`))return;
    this.busy='Removing saved job…';this.error='';this.render();
    try{this.batches=await post(this.api,path+'remove-artwork-history/'+encodeURIComponent(id),{confirm:true});}
    catch(error){this.error=error.message;}
    finally{this.busy='';this.render();}
  }

  render(){
    if(this.disposed)return;
    this.bridgeSettingsOpen=this.root.querySelector('[data-batch-bridge-settings]')?.open??false;
    const history=this.batches?.map(b=>`<div class="guided-saved"><a href="#print-cut/${escape(b.id)}">
      <strong>${escape(b.label)}</strong> <span>${escape(statusLabels[b.state]??b.state)} · ${escape(b.id.slice(0,8))}</span></a>
      <button class="button small" data-guided-action="delete-saved" data-batch="${escape(b.id)}" aria-label="Delete ${escape(b.label)} (${escape(b.id.slice(0,8))})">Delete</button></div>`).join('');
    const hero=`<header class="guided-heading"><div><h1>Print &amp; Cut</h1>
      <p>Seven full-size cards on one Letter sheet.</p></div>${this.batchId?'<a class="button" href="#print-cut">All sheets</a>':''}</header>`;
    const settings=`<details class="guided-details"><summary>Saved setup</summary>
      <p>Koala 300 GSM glossy · Letter portrait · one side · automatic artwork extension.</p>
      <p>63 × 88 mm · rounded corners · Portrait 4 matless Pop Out Cut · reverse order 7 to 1 · AutoBlade 5 · force 20 · speed 3 · one pass.</p></details>`;
    const resume=this.batches?.find(b=>['native-registering','native-cutting','native-await-inspection','native-registered','ready-to-cut','printed-confirmed','export-ready','reprinted'].includes(b.state));
    const open=this.batch?(this.batch.artworkProduction?this.productionPanel():this.batchPanel()):this.tray?`${resume?`<section class="guided-panel"><h2>Continue a sheet</h2>
      <p>${escape(resume.label)} · ${escape(statusLabels[resume.state]??resume.state)}</p>
      <a class="button primary" href="#print-cut/${escape(resume.id)}">Continue sheet</a></section>`:''}<section class="guided-panel">
      <h2>Prepare a job</h2><p>${this.tray.count} cards in your print tray · ${Math.ceil(this.tray.count/7)} sheets.</p>
      ${this.tray.count?button('prepare','Prepare print sheets',true):'<a class="button primary" href="#print">Choose cards in Print studio</a>'}
      ${this.tray.count?'<a class="text-button" href="#print">Edit tray</a>':'<p>You can also select cards in a deck and click <strong>Print &amp; Cut</strong>.</p>'}
      </section>${history?`<section class="guided-panel"><h2>Saved sheets</h2><div class="guided-history">${history}</div></section>`:''}`:
      `<section class="guided-panel">${button('reload','Try loading again',true)}${this.batchId?' <a class="text-button" href="#print-cut">All sheets</a>':''}</section>`;
    this.root.innerHTML=`<div class="guided-cut">${hero}
      ${this.error?`<p class="guided-result error-copy" role="alert">${escape(this.error)}</p>`:''}
      ${this.busy?`<p class="guided-result" role="status">${escape(this.busy)}</p>`:''}
      ${open}${this.batch&&!this.batch.artworkProduction?settings:''}</div>`;
    if(this.busy)this.root.querySelectorAll('[data-guided-action]').forEach(control=>{control.disabled=true;});
  }

  productionPanel(){
    const {batch,sheet,hardware={}}=this;
    const {state,number}=sheet,total=batch.sheets.length;
    const pdf=batch.pages.find(page=>page.number===sheet.front)?.view_url;
    const printerFault=/offline|error|notavailable|paperout|paused|jam/i.test(hardware.printerStatus??'');
    const printer=hardware.printer?(printerFault?'Check printer':'Ready'):'Not detected';
    const cutter={ready:'Ready',unload:'Unload to check',connected:'Checking',multiple:'Connect one cutter',
      firmware:'Check firmware','connection-error':'Connection needs attention',busy:'Busy',disconnected:'Disconnected'}[hardware.cutter]??'Checking';
    const active=batch.sheets.some(moving);
    const nav=total>1?`<div class="guided-actions guided-nav">
      ${number>1&&!active?button('previous','Previous sheet'):''}
      ${number<total&&!active?button('next','Next sheet'):''}</div>`:'';
    const pdfLink=pdf?`<a class="text-button" href="${escape(pdf)}" target="_blank" rel="noopener">Open printable PDF</a>`:'';
    const physicalLabel=total>1?`Match the printed footer to sheet ${number} of ${total}, job ${escape(batch.id.slice(0,8))}.`:'Use the printed sheet from this preview.';
    const printBleed=batch.artworkBleedMm===null?'Legacy artwork bleed':`${batch.artworkBleedMm} mm artwork bleed`;
    const bridgeNote=batch.popOutOrder==='reverse-depth5-force12-card-two-left8'
      ?'Koala 260 GSM · card 2 left bridge 8 mm':batch.popOutOrder==='reverse-depth5-force12-final-three-bridge7'
      ?'Koala 260 GSM · 7 mm bridges on cards 1–3':batch.popOutOrder==='reverse-depth5-force12-final-three-bridge6'
      ?'Koala 260 GSM · 6 mm bridges on cards 1–3':batch.popOutOrder==='reverse-depth5-force12-final-three-bridge55'
      ?'Koala 260 GSM · 5.5 mm bridges on cards 1–3':'Earlier cut profile';
    const art=batch.artwork?.by_page?.[sheet.front]??batch.artwork;
    const review=art?.corner_review?.map(position=>sheet.cards[position-1]).filter(Boolean)??[];
    const printable=canPrint(sheet);
    const awaitingPrint=remainingToPrint(batch,number);
    const sent=sheet.printed_front==='submitted';
    const printed=sent||state==='printed-confirmed';
    const readyToCut=printed&&(printable||state==='printed-confirmed');
    let action='';
    if(moving(sheet)){
      action=`<h2>${state==='native-cutting'?'Cutting':'Registering'}</h2>
        <p role="status">Stay beside the cutter. Press its Power button briefly if you need to stop motion immediately.</p>
        ${button('stop','Stop sending commands')}`;
    }else if(active){
      action='<h2>Another sheet is cutting</h2><p>Return to the sheet that is in the cutter.</p>'+button('active','Show active sheet');
    }else if(state==='native-await-inspection'){
      action=`<h2>Cut complete</h2><p>Unload and check the cards. Confirm once you’ve inspected them.</p>
        <div class="guided-actions">${button('accept',number<total?'Confirm &amp; next sheet':'Finish job',true)}
        ${button('review','Report a problem')}</div>`;
    }else if(state==='completed-operator'){
      action='<h2>Complete</h2><p>This sheet was inspected and accepted.</p>';
    }else if(state==='skipped'){
      action='<h2>Sheet skipped</h2><p>This sheet was removed from the cutting queue.</p>';
    }else if(state==='inspection-required'){
      action=sheet.native_status==='registration-failed'?
        `<h2>Registration unsuccessful</h2><p>Check that all three marks are visible and the matching sheet is loaded straight.</p>${button('retry-registration','Prepare to retry',true)}`:
        sheet.retry_before_cut?
          `<h2>Interrupted before cutting</h2><p>Once the Portrait 4 is idle and connected, check that this sheet has no blade marks and is loaded in the correct orientation.</p>${button('retry-registration','Retry this sheet',true)}`:
          '<h2>Inspect the sheet</h2><p>Check the Portrait 4 and remove the interrupted sheet before continuing.</p>';
      action+=button('skip','Skip inspected sheet');
    }else if(readyToCut){
      const atCutter=batch.popOutBench&&hardware.cutter==='ready';
      action=`<h2>${sent?'Sent to the Epson':'Ready to cut'}</h2><p>${physicalLabel} Load it face up at the left guide, black square upper left, without a mat. Fit the AutoBlade and clear the feed path.</p>
        ${atCutter?button('cut','Cut',true):
          `<p>Close Silhouette Studio and check the empty cutter before loading.</p>${button('hardware','Check cutter',true)}`}`;
    }else if(printable){
      const uncertain=!!sheet.printed_front;
      action=`<h2>${uncertain?'Check the print queue':'Ready to print'}</h2>
        ${uncertain?'<p>Check for a printed sheet or a waiting job before trying again.</p>':'<p>Load Letter glossy cardstock in the Epson.</p>'}
        ${batch.artworkPrinter?(hardware.printer&&!printerFault?(uncertain?'':button('print','Print',true)):button('hardware','Check printer',true)):
          `<p>Choose your saved glossy preset in the Epson dialog once. Card Studio will keep it for future jobs.</p>
          ${hardware.printer?button('printer-setup','Set up printing',true):button('hardware','Check printer',true)}`}
        ${!batch.artworkPrinter||uncertain?button('printed','I have this printed sheet'):''}`;
    }else action='<h2>Check this sheet in Print studio</h2>';
    if(batch.artworkPrinter&&hardware.printer&&!printerFault&&awaitingPrint.length){
      const count=awaitingPrint.length;
      action+=`<div class="guided-actions">${button('print-remaining',count===1?
        `Print remaining sheet ${awaitingPrint[0].number}`:`Print remaining ${count} sheets`)}</div>`;
    }
    const laterSheets=remainingToRetry(batch,number);
    if(batch.artworkPrinter&&hardware.printer&&!printerFault&&
      (printable&&sheet.printed_front||laterSheets.some(item=>item.printed_front))){
      action+=`<details class="guided-details"><summary>Print again</summary>
        <p>Open this on the last sheet that printed successfully to resume with the following sheets.</p>
        ${printable&&sheet.printed_front?button('retry-print','Print this sheet again'):''}
        ${laterSheets.length?button('retry-remaining','Print remaining sheets again'):''}
      </details>`;
    }
    return `<section class="guided-panel"><div class="guided-job"><strong>${escape(batch.label)}</strong>
      <span>${batch.cardCount} cards · ${total} ${total===1?'sheet':'sheets'}</span></div>
      <p class="field-hint">${escape(bridgeNote)} · ${escape(printBleed)}</p>
      <div class="guided-hardware"><span>Epson ET-2900 <strong>${printer}</strong></span>
      <span>Portrait 4 <strong>${state==='native-cutting'?'Cutting':state==='native-registering'?'Registering':cutter}</strong></span></div>
      <div class="guided-preview-grid"><div><h3>Sheet ${number} of ${total} <small>· ${sheet.cards.length} cards</small></h3>
      ${pdf?`<img class="guided-pdf" width="1020" height="1320" alt="Printable sheet ${number}" src="${escape(pdf)}&amp;preview=1">
        <p hidden>Preview unavailable. Open the printable PDF to review this sheet.</p>`:''}
      ${pdfLink}
      ${review.length?`<p class="field-hint">Review white corners in the PDF for ${escape(review.join(', '))}.</p>`:''}
      ${nav}<details class="guided-details"><summary>Cards on this sheet</summary>
      <ol>${sheet.cards.map(name=>`<li>${escape(name)}</li>`).join('')}</ol></details></div><div class="guided-sheet-action">${action}</div></div>
      <details class="guided-details" data-batch-bridge-settings ${this.bridgeSettingsOpen?'open':''}>
        <summary>Advanced settings</summary>
        ${bridgeTable(batch.artworkBridges?.slice(0,sheet.cards.length),sheet.cards)}
        <a class="text-button" href="#settings">Open global settings</a>
      </details></section>`;
  }

  batchPanel(){
    const {batch,sheet}=this,state=sheet.state,step=stageFor(sheet);
    const progress=stages.map((label,i)=>`<li${i===step?' aria-current="step"':''}>${label}</li>`).join('');
    const pdf=batch.pages.find(page=>page.number===sheet.front)?.view_url;
    const link=pdf?`<a class="button" href="${escape(pdf)}" target="_blank" rel="noopener">Open printable PDF</a>`:'';
    const usbHelp='Leave the cutter empty and fully close Silhouette Studio, including the Send window.';
    let content='';
    if(state==='export-ready'||state==='reprinted'){
      content=`<h2>Print one sheet</h2>
        <p>${sheet.printed_front?'Check the Epson output and print queue for the previous submission before printing again.':
          'Load one sheet of glossy Letter cardstock in your Epson ET-2900.'}</p>
        ${batch.artworkPrinter&&!sheet.printed_front?button('print','Print one copy',true):''} ${link}
        <p class="field-hint">In the Windows print dialog use Actual Size (100%), portrait, single-sided, Premium Photo Paper Glossy, High, with borderless and bidirectional printing off.</p>
        ${button('printed','I have the printed sheet',true)}
        ${batch.artwork?.warnings?.length?`<details class="guided-details"><summary>Artwork coverage notes</summary><ul>${batch.artwork.warnings.map(w=>`<li>${escape(w)}</li>`).join('')}</ul></details>`:''}`;
    }else if(moving(sheet)){
      const cutting=state==='native-cutting'||sheet.native_mode==='trial';
      content=`<h2>${state==='native-cutting'?'Cutting your cards':'Scanning the registration marks'}</h2>
        <p role="status">${escape(sheet.native_detail||(cutting?'The cutter checks the marks again before cutting.':'The cutter is checking all three marks.'))}</p>
        <p>Stay beside the cutter. Briefly press its Power button if you need to stop the machine immediately.</p>
        ${button('stop','Stop sending commands')}`;
    }else if(state==='native-await-inspection'){
      content=`<h2>Inspect the finished sheet</h2><p>Check how many cards stayed attached. Unload, then pop them out and check for white slivers on the printed faces or torn edges.</p>
        <label class="guided-note">Optional observation<textarea data-guided-notes maxlength="240" rows="2"></textarea></label>
        <div class="guided-actions">${button('accept','Save as accepted',true)}${button('review','Record a problem')}</div>`;
    }else if(state==='completed-operator'){
      content=`<h2>Result saved</h2><p>${escape(sheet.native_detail||'Physical inspection recorded.')}</p><a class="button primary" href="#print-cut">Make another sheet</a>`;
    }else if(['printed-confirmed','ready-to-cut','native-registered'].includes(state)){
      if(!batch.popOutBench){
        content=`<h2>Check the Portrait 4</h2><p>${usbHelp} Turn the Portrait 4 on and connect it by USB.</p>${button('check','Check cutter',true)}`;
      }else if(state==='native-registered'&&!this.rescan){
        content=`<h2>Registration passed</h2><p>Leave the sheet loaded. Check that the AutoBlade is locked in slot 1, both pinch rollers clear the card paths, and the sheet can travel freely front and back.</p>
          ${button('cut','Start cutting',true)} ${button('check-again','Recheck the USB connection')}`;
      }else{
        content=`<h2>Load and scan the sheet</h2><p>Close Silhouette Studio. Set the right roller to Letter and load the dry sheet at the left guide, printed side up, black square upper left, without a mat.</p>
          ${button('scan','Sheet loaded — scan marks',true)} ${button('check-again','Recheck the USB connection')}`;
      }
    }else{
      content=`<h2>Inspect this sheet before continuing</h2><p>${escape(sheet.native_detail||statusLabels[state]||state)}</p>
        <p>Check the sheet and cutting channel. To recover a sheet after inspection, open the original print workflow and its saved production batch.</p>
        <a class="button" href="#print">Open Print studio</a>`;
    }
    return `<section class="guided-panel"><div class="guided-job"><strong>${escape(batch.label)}</strong><span>Sheet ${escape(batch.id.slice(0,8))}</span></div>
      <ol class="guided-progress" aria-label="Production steps">${progress}</ol>${content}</section>`;
  }

  async run(action){
    if(this.disposed||this.busy)return;
    const {batch,sheet,api}=this;
    const state=sheet?.state;
    const bulkPrint=['print-remaining','retry-remaining'].includes(action);
    const remaining=bulkPrint&&batch?.artworkProduction
      ?(action==='retry-remaining'?remainingToRetry:remainingToPrint)(batch,sheet.number):[];
    if(bulkPrint&&!remaining.length)return;
    const route=step=>path+step+'/'+this.batchId+'/'+sheet.number;
    const update=action=>post(api,route('sheet'),{action,confirm:true});
    const scanSettings={confirm:true,matlessSetup:true};
    const prompts={
      print:'Print one copy on the loaded glossy Letter cardstock?',
      'print-remaining':`Print sheets ${remaining.map(item=>item.number).join(', ')} on the glossy Letter cardstock loaded in the Epson?`,
      'retry-remaining':`Print sheets ${remaining.map(item=>item.number).join(', ')}? Confirm none printed and no copies are waiting in the Epson queue.`,
      'retry-print':'Confirm the previous copy did not print and the Windows queue is clear. Print one new copy?',
      check:'Confirm the Portrait 4 is empty before checking its USB connection.',
      'check-again':'Unload the sheet before rechecking USB. You will need to register the sheet again.',
      scan:'Is this exact sheet loaded matless, black square upper left, with the right roller at Letter and clearance front and back?',
      cut:'Start cutting this registered sheet? Confirm the AutoBlade is locked in slot 1, the card paths clear both pinch rollers, and travel is clear front and back.',
      stop:'Stop sending commands? Use the cutter’s Power button if motion must stop immediately.',
      accept:'Save this sheet as physically inspected and acceptable?',
      review:'Save this sheet as physically inspected and needing review?',
      skip:'Confirm the cutter is idle and this sheet has been inspected and removed. Skip it?',
    };
    if(batch?.artworkProduction){delete prompts.print;delete prompts.cut;delete prompts.accept;}
    if(prompts[action]&&!this.confirm(prompts[action]))return;
    const notes=this.root.querySelector('[data-guided-notes]')?.value??'';
    const labels={prepare:'Preparing the compensated sheet…',print:'Sending one copy to the Epson…',
      'print-remaining':'Sending the remaining sheets to the Epson…',
      'retry-remaining':'Resubmitting the remaining sheets to the Epson…',
      'printer-setup':'Choose your saved glossy preset in the Epson window…',
      check:'Checking the Portrait 4…','check-again':'Checking the Portrait 4…',scan:'Starting registration…',cut:'Starting the cut…'};
    clearTimeout(this.timer);
    this.error='';
    this.busy=labels[action]||'Saving…';
    this.render();
    try{
      if(action==='reload'){await this.load();return;}
      if(action==='prepare'){
        const id=await prepareGuidedSheet(api,{items:this.tray.items});
        if(!this.disposed)this.navigate('#print-cut/'+id);
        return;
      }
      if(['previous','next','active'].includes(action)){
        this.number=action==='active'?batch.sheets.find(moving)?.number:sheet.number+(action==='next'?1:-1);
        return;
      }
      if(action==='hardware')await this.checkHardware();
      else if(action==='printer-setup'){
        const result=await post(api,path+'artwork-printer',{confirm:true,batch:batch.id});
        if(result.saved)await this.checkHardware();
      }
      else if(bulkPrint){
        for(const next of remaining){
          if(this.disposed)break;
          await post(api,path+'print/'+batch.id+'/'+next.number,{side:'front',confirm:true,
            confirmRetry:action==='retry-remaining'&&!!next.printed_front});
        }
      }
      else if(action==='print'||action==='retry-print'){
        if(!batch.artworkPrinter||action==='print'&&sheet.printed_front)throw Error('Check the previous print or open the PDF.');
        await post(api,route('print'),{side:'front',confirm:true,confirmRetry:action==='retry-print'});
      }else if(action==='printed')await update('printed');
      else if(action==='check'||action==='check-again'){
        if(action==='check-again')this.rescan=true;
        const {devices}=await post(api,path+'popout-devices');
        if(devices.length!==1)throw Error('Connect exactly one Portrait 4 by USB.');
        const device=devices[0].id;
        const probe=await post(api,path+'popout-probe',{device});
        if(probe.firmware!=='Portrait 4 V1.05')throw Error('This saved setup requires Portrait 4 firmware V1.05.');
        if(probe.status!=='unloaded')throw Error('Unload the cutter, then check it again.');
        await post(api,path+'popout-bench',{device,confirm:true});
        if(state==='native-registered')this.rescan=true;
      }else if(action==='scan'){
        if(state==='printed-confirmed')await update('loaded');
        await post(api,route('native'),{...scanSettings,mode:'scan'});
        this.rescan=false;
      }else if(action==='cut'){
        if(batch.artworkProduction)await post(api,route('artwork-cut'),{confirm:true});
        else{
          if(state!=='native-registered'||this.rescan)throw Error('Scan the marks first.');
          await post(api,route('native'),{...scanSettings,mode:'trial',manualDepth:true,wideClearance:true});
        }
      }else if(action==='stop')await post(api,route('native-cancel'),{confirm:true});
      else if(action==='retry-registration'){
        if(sheet.retry_before_cut&&!window.confirm('Is the cutter idle and connected, and is this correctly loaded sheet free of blade marks?'))return;
        await post(api,route('artwork-retry-registration'),{confirm:true,uncut:sheet.retry_before_cut===true});
      }
      else if(action==='skip'){
        await post(api,route('artwork-skip'),{confirm:true});
        if(sheet.number<batch.sheets.length)this.number=sheet.number+1;
      }
      else if(action==='accept'||action==='review'){
        await post(api,route('artwork-inspection'),{confirm:true,result:action==='accept'?'accepted':'needs-review',notes});
        if(action==='accept'&&batch.artworkProduction&&sheet.number<batch.sheets.length)this.number=sheet.number+1;
      }
    }catch(error){
      const usb=['check','check-again'].includes(action)&&/timed out|unexpected response|exclusive|pipe probe/i.test(error.message);
      this.error=usb?'The cutter did not finish its USB check. Fully close Silhouette Studio, then check the empty cutter again.':error.message;
    }finally{
      if(this.batch&&!this.disposed)try{await this.readBatch();}catch(error){this.error||=error.message;}
      this.busy='';
      this.render();
      const field=this.root.querySelector('[data-guided-notes]');
      if(field&&notes)field.value=notes;
      this.poll();
    }
  }
}
