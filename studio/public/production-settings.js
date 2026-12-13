const escape=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const settingsApi=(api,action,body={})=>api('/api/production/'+action,{method:'POST',body});
const calibrationApi=(api,action,body={})=>api('/api/calibration/'+action,{method:'POST',body});
const option=(value,label,current)=>`<option value="${escape(value)}" ${current===value?'selected':''}>${escape(label)}</option>`;
const control=(name,label,values,current)=>`<label>${label}<select name="${name}">${values.map(o=>option(...o,current)).join('')}</select></label>`;
const input=(name,label,value,properties='')=>`<label>${label}<input name="${name}" value="${escape(value)}" ${properties}></label>`;
const profileOptions=settings=>Object.entries(settings.materials).map(([id,p])=>[id,p.name]);

export function bridgeTable(rows,names=[]){
  if(!rows?.length)return '';
  return `<table class="bridge-settings-table">
    <caption>Straight-edge bridges (mm)</caption>
    <thead><tr><th scope="col">Card</th><th scope="col">Top</th><th scope="col">Right</th><th scope="col">Bottom</th><th scope="col">Left</th></tr></thead>
    <tbody>${rows.map(({position,top,right,bottom,left})=>`<tr><th scope="row">${escape(position)}
      ${names[position-1]?`<span>${escape(names[position-1])}</span>`:''}</th>
      ${[top,right,bottom,left].map(mm=>`<td>${escape(mm)}</td>`).join('')}</tr>`).join('')}</tbody>
  </table><p class="field-hint">Sides are relative to the sheet as loaded. Bridges that cross rounded corners can have different lengths.</p>`;
}

export async function loadProductionSettings(api){
  let saved=await settingsApi(api,'preferences');
  if(saved.imported||saved.unreadable)return saved;
  const {artworkBridges}=saved;
  let previous,mode;
  try{
    previous=JSON.parse(localStorage.getItem('card-studio-cut-profiles')||'null');
    mode=localStorage.getItem('card-studio-print-mode');
  }catch{}
  if(mode||previous?.items?.length)saved=await settingsApi(api,'preferences-import',
    {mode,profiles:previous?.items,active:previous?.active});
  return {...saved,artworkBridges};
}

export class ProductionSettingsPage {
  constructor(element,{api,toast,calibration=false,onSave,showBatch}){
    Object.assign(this,{element,api,toast,calibration,onSave,showBatch});
    this.abort=new AbortController();
    element.addEventListener('click',event=>this.click(event),{signal:this.abort.signal});
    element.addEventListener('change',event=>{
      if(event.target.name==='profile'){this.editing=event.target.value;this.render();}
      if(event.target.name==='test_kind'||event.target.name==='test_material'||event.target.name==='test_capacity'){
        this.current=null;this.element.querySelector('[data-calibration-output]').innerHTML='';
      }
    },{signal:this.abort.signal});
    void this.load();
  }
  dispose(){this.abort.abort();}
  async load(){
    try{
      this.element.innerHTML='<h1>'+ (this.calibration?'Calibration Center':'Settings')+'</h1><p>Loading saved settings…</p>';
      this.settings=await loadProductionSettings(this.api);
      this.artworkBridges=this.settings.artworkBridges;
      if(this.abort.signal.aborted)return;
      this.render();
      if(this.calibration)this.history=await calibrationApi(this.api,'history');
      else this.hardware=await settingsApi(this.api,'hardware');
      if(this.abort.signal.aborted)return;
      if(this.hardware)this.settings=this.hardware.saved;
      this.render();
    }catch(error){if(!this.abort.signal.aborted)this.toast(error.message,true);}
  }
  render(){
    const s=this.settings;
    if(this.calibration)return this.renderCalibration();
    const h=this.hardware,queues=h?.printers??[],devices=h?.devices??[],profiles=profileOptions(s);
    const id=this.editing??s.productionMaterial,p=s.materials[id];
    const printerFound=queues.some(q=>q.name===s.queue&&q.driver===s.printerDriver);
    const cutterFound=devices.some(d=>d.id===s.cutter?.id);
    const printerStatus=h?s.queue?(printerFound?'Saved printer detected':'Saved printer unavailable'):'Choose your Windows print queue.':'Checking Windows print queues…';
    const cutterStatus=h?s.cutter?(cutterFound?'Authorized cutter connected':'Authorized cutter unavailable'):'Check your Portrait 4 before authorizing it.':'Checking USB…';
    this.element.innerHTML=`<section class="production-settings-page"><header><h1>Settings</h1>
      <a class="button" href="#calibration">Calibration Center</a></header>
      ${s.unreadable?'<p class="error-copy">Saved settings could not be read. Restore the library backup before editing them.</p>':''}
      <div class="production-settings-grid">
      <section class="compact-panel"><h2>Printer</h2><p role="status">${printerStatus}</p><p>${escape(h?.printError??'')}</p>
        ${control('queue','Windows print queue', [['','Choose printer'],...queues.map(q=>[q.name,q.name])],s.queue)}
        <p>In Windows Printing Preferences, set the loaded media, Actual Size / 100%, borderless off and bidirectional off where available. Use manual feed for the reverse side.</p>
        <label class="checkbox-label"><input type="checkbox" name="driver_confirmed" ${s.printerConfirmed?'checked':''}> I checked these driver settings</label>
        <button class="button" data-config-action="printer-save">Save printer</button>
      </section>
      <section class="compact-panel"><h2>Cutter</h2><p role="status">${cutterStatus}</p><p>${escape(h?.cutterError??'')}</p>
        ${control('device','Portrait 4 over USB',devices.length>1?devices.map(d=>[d.id,d.model+' · '+d.id.slice(0,8)]):
          devices.map(d=>[d.id,d.model]),s.cutter?.id)}
        <button class="button" data-config-action="check-cutter" ${devices.length?'':'disabled'}>Check cutter</button>
        <button class="button" data-config-action="trust" ${this.probed?'':'disabled'}>Authorize this cutter</button>
        <button class="text-button" data-config-action="detect">Refresh hardware</button>
        ${this.probed?`<p>${escape(this.probed.status==='unloaded'?'Load the mat':this.probed.status)}</p>`:''}
        <p>${s.cutter?.bladeChecked?'AutoBlade bench check recorded.':'Check automatic blade adjustment in Calibration Center before cutting.'}</p>
        <details${this.popOutProbe?' open':''}><summary>Diagnostics</summary>
          <button class="text-button" data-config-action="check-popout">Check Pop Out USB connection</button>
          ${this.popOutProbe?`<p role="status">${escape(this.popOutProbe.firmware)} · ${escape(this.popOutProbe.status)}</p>`:''}
          ${this.popOutProbe?.status==='unloaded'?'<button class="text-button" data-config-action="enable-popout">Authorize supervised Pop Out tests</button>':''}
          <button class="text-button" data-config-action="diagnostics">Download recent device diagnostics</button>
        </details>
      </section>
      <section class="compact-panel"><h2>Materials</h2>
        ${control('profile','Edit profile',profiles,id)}
        ${input('name','Profile name',p.name,'maxlength="80"')}
        ${control('cut_paper','Paper',[['Letter','US Letter'],['A4','A4']],p.cut_paper)}
        ${control('cut_media_handling','Media handling',[['mat','Cutting mat'],['matless-popout','Matless Pop Out · Letter proofs']],p.cut_media_handling??'mat')}
        ${p.cut_media_handling==='matless-popout'?'<p>Use this profile for layout and low-ink proofs before native registration and retention qualification.</p>':''}
        ${input('media','Printer media',p.media)}
        ${control('driverQuality','Print quality',[['high','High'],['standard','Standard']],p.driverQuality)}
        ${control('color','Colour',[['color','Colour'],['grayscale','Grayscale']],p.color)}
        <div class="print-settings-grid">
          ${input('cut_native_depth','AutoBlade depth',p.cut_native_depth,'type="number" min="1" max="10" step="1"')}
          ${input('cut_native_force','Force',p.cut_native_force,'type="number" min="1" max="20" step="1"')}
          ${input('cut_native_speed','Speed',p.cut_native_speed,'type="number" min="1" max="10" step="1"')}
          ${input('cut_native_passes','Passes',p.cut_native_passes,'type="number" min="1" max="2" step="1"')}
        </div>
        ${this.artworkBridges?.[id]?.length?`<details><summary>Straight-edge bridges for new jobs</summary>
          ${bridgeTable(this.artworkBridges[id])}</details>`:''}
        <details><summary>Optional material and layout settings</summary><div class="print-settings-grid">
          ${control('bladeMode','Blade adjustment',[['auto','Automatic after bench check'],['manual','Confirm manually set depth']],p.bladeMode)}
          ${input('cut_sku','Material SKU',p.cut_sku)}
          ${input('thickness','Thickness · mm',p.thickness,'type="number" min=".01" max="2" step=".01"')}
          ${control('cut_preset','Card size',[['authentic','Magic authentic-size'],['traditional','Traditional'],['custom','Custom']],p.cut_preset)}
          ${input('cut_width','Custom card width · mm',p.cut_width??63,'type="number" min="20" max="150" step=".01"')}
          ${input('cut_height','Custom card height · mm',p.cut_height??88,'type="number" min="20" max="200" step=".01"')}
          ${input('cut_radius','Corner radius · mm',p.cut_radius,'type="number" min="0" max="75" step=".01"')}
          ${input('cut_bleed','Bleed · mm',p.cut_bleed??.5,'type="number" min="0" max="5" step=".01"')}
          ${input('cut_gap','Gap · mm',p.cut_gap??1,'type="number" min="0" max="30" step=".01"')}
          ${control('duplex_edge','Manual flip edge',[['long','Long edge'],['short','Short edge']],p.duplex_edge)}
          ${input('cut_duplex_x','Reverse X correction · mm',p.cut_duplex_x??0,'type="number" min="-3" max="3" step=".01"')}
          ${input('cut_duplex_y','Reverse Y correction · mm',p.cut_duplex_y??0,'type="number" min="-3" max="3" step=".01"')}
          ${control('cut_registration','Registration',[['auto','Automatic'],['manual','Saved mark dimensions']],p.cut_registration)}
        </div></details>
        <button class="button" data-config-action="profile-save">Save profile</button>
        <button class="text-button" data-config-action="profile-copy">Duplicate profile</button>
        <button class="text-button" data-config-action="capture-driver" ${s.queue?'':'disabled'}>Capture current Windows driver settings</button>
        <p>${p.driverPreset?'Saved Windows driver preset available for this material.':'The Windows queue’s current settings will be used until you capture a preset.'}</p>
      </section>
      <section class="compact-panel"><h2>General</h2>
        ${control('productionMaterial','Production material',profiles,s.productionMaterial)}
        ${control('calibrationMaterial','Calibration material',profiles,s.calibrationMaterial)}
        ${control('productionMode','Default print mode',[['standard','Standard Printing'],['cut','Automated Print & Cut']],s.productionMode)}
        ${control('capacity','Cards per sheet',[['auto','Automatic'],['6','Six'],['7','Seven'],['8','Eight'],['9','Nine'],['custom','Custom layout']],s.capacity)}
        ${control('sides','Printing sides',[['fronts','Single-sided'],['duplex','Double-sided']],s.sides)}
        <button class="button primary" data-config-action="general-save">Save defaults</button>
        ${['koala-260','koala-matless'].includes(s.productionMaterial)?`<details><summary>Advanced artwork settings</summary>
          ${input('artworkBleed','Artwork bleed per edge · mm',s.artworkBleed?.[s.productionMaterial]??(s.productionMaterial==='koala-260'?0.5:''),'type="number" min="0" max="3" step="0.1" placeholder="Material default"')}
          <button class="button" data-config-action="bleed-save">Save bleed</button>
          <button class="text-button" data-config-action="bleed-reset">Restore material default</button>
        </details>`:''}
      </section></div></section>`;
  }
  renderCalibration(){
    const s=this.settings,profiles=profileOptions(s);
    this.element.innerHTML=`<section class="production-settings-page"><header><h1>Calibration Center</h1><a class="button" href="#settings">Settings</a></header>
      <div class="production-settings-grid">
      <section class="compact-panel"><h2>Prepare a test</h2><p>Start with ordinary paper. Test the glossy profile separately before production.</p>
        ${control('test_kind','Test',[['scale','Printer scale'],['registration','Optical registration only'],['single','Single-card cut'],
          ['layout','Multiple-card cut'],['duplex','Double-sided alignment'],['maximum','Maximum capacity'],
          ['popout-specimen','Supervised Pop Out specimen'],['popout-wide-sheet','Supervised seven-card Pop Out trial']],'scale')}
        ${control('test_material','Test material',profiles,s.calibrationMaterial)}
        ${control('test_capacity','Multiple-card layout',[['6','Six'],['7','Seven'],['8','Eight'],['9','Nine'],['custom','Custom']],'6')}
        ${input('test_custom','Custom positions per sheet','6','type="number" min="1" max="9"')}
        ${input('test_parts','Positions to print when testing a partial sheet','','type="number" min="1" max="9"')}
        <label class="checkbox-label"><input name="test_duplex" type="checkbox"> Test a double-sided card layout</label>
        <button class="button primary" data-config-action="prepare-test">Prepare Test</button>
      </section>
      <section class="compact-panel"><h2>AutoBlade check</h2><p>Load an empty 8.5 × 12 in mat, fit the AutoBlade and clear its travel area. Check the visible depth indicator after the cutter stops.</p>
        ${input('blade_depth','Depth to check',s.materials[s.calibrationMaterial].cut_native_depth??2,'type="number" min="1" max="10"')}
        <button class="button" data-config-action="test-blade" ${s.cutter?'':'disabled'}>Adjust AutoBlade</button>
        <button class="button" data-config-action="confirm-blade" hidden>Confirm the depth indicator</button><p data-blade-status role="status"></p>
      </section></div>
      <section data-calibration-output></section>
      <section class="compact-panel"><h2>Calibration history</h2><div data-calibration-history></div></section></section>`;
    this.renderHistory();if(this.current)this.renderArtifact();
  }
  renderHistory(){
    const node=this.element.querySelector('[data-calibration-history]');
    if(!node)return;
    node.innerHTML=this.history?.length?this.history.map(row=>`<div class="calibration-history-row">
      <button class="text-button" data-config-action="open-test" data-id="${escape(row.id)}">${escape(row.kind)} · ${escape(row.created.slice(0,10))} · ${row.attempts} recorded attempts</button>
      <button class="text-button" data-config-action="archive-test" data-id="${escape(row.id)}">Archive</button></div>`).join(''):
      '<p>No calibration tests prepared.</p>';
  }
  renderArtifact(){
    const artifact=this.current,out=this.element.querySelector('[data-calibration-output]');
    if(!artifact.id){
      out.innerHTML=`<section class="compact-panel"><p>This capacity is unavailable. The search found space for ${artifact.plan.capacity} cards.</p></section>`;
      return;
    }
    const {plan,pages}=artifact,first=pages[0],proof=artifact.kind==='scale'||artifact.kind==='duplex';
    const matless=plan.media_handling==='matless-popout';
    const wide=artifact.kind==='popout-wide-sheet';
    const popOut=wide||artifact.kind==='popout-specimen';
    const native=!matless&&plan.settings.native;
    const observations=[['','Unmeasured'],['yes','Yes'],['no','No']];
    const measure=artifact.kind==='scale'?['width','height']:artifact.kind==='duplex'?['alignment']:
      artifact.kind==='registration'?[]:['width','height','trim'];
    out.innerHTML=`<section class="compact-panel calibration-artifact"><h2>${escape(artifact.label)}</h2>
      <p>${artifact.kind==='scale'?'Measure both edges of the 100 × 100 mm square.':
        artifact.kind==='duplex'?'Compare the crosshairs on both sides after manual feeding.':
        wide?'Print this Koala Letter trial at Actual Size. Check the marks and clearance at both rollers. Authorize the unloaded cutter in Settings, then run registration with the blade removed.':
        popOut?'Print this single-card Koala Letter specimen at Actual Size. Authorize the unloaded cutter in Settings first. Run registration only with the blade removed.':
        matless?'Matless Letter proof. Native motion requires registration and retention qualification.':
        artifact.kind==='registration'?'Load the square mark at the upper left and run registration without the blade.':
        `Measure the cut edges against ${plan.card_width??plan.settings.card_width} × ${plan.card_height??plan.settings.card_height} mm. The trim target is 0.25 mm.`}</p>
      <div class="calibration-pages">${pages.map((p,i)=>`<div><button class="button primary" data-config-action="print-test" data-page="${p.number}">${i?'Print reverse':'Print Test'}</button>
        <button class="text-button" data-config-action="preview-test" data-url="${escape(p.view_url)}">Preview ${i?'reverse':'front'}</button>
        <a href="${escape(p.view_url)}" target="_blank" rel="noopener">Open PDF</a><a href="${escape(p.download_url)}">Download PDF</a></div>`).join('')}</div>
      <iframe title="Calibration test preview" src="${escape(first.view_url)}#toolbar=0"></iframe>
      ${!proof&&(native||popOut)?`<button class="button" data-config-action="native-test">Open cutter test</button> <button class="text-button" data-config-action="new-native-test">Start separate sheet attempt</button>
      ${wide&&plan.count===7?`<button class="text-button" data-config-action="reverse-native-test">Start reverse-order test</button>
      <button class="text-button" data-config-action="top-row-speed2-test">Start speed-2 top-row trial</button>
      <button class="text-button" data-config-action="reverse-depth4-test">Start Koala 260 GSM depth-4 trial</button>
      <button class="text-button" data-config-action="reverse-depth4-force21-test">Start Koala 260 GSM force-21 trial</button>`:''}<div data-calibration-queue></div>`:''}
      <h3>Record this attempt</h3><div class="print-settings-grid">${measure.map(field=>input('measurement_'+field,
        ({width:'Measured width',height:'Measured height',trim:'Largest trim error',alignment:'Alignment error'})[field]+' · mm','','type="number" min="0" step=".01"')).join('')}
      ${!proof?control('registered','Registration',[['','Unmeasured'],['yes','Successful'],['no','Failed']],''):''}
      ${!proof&&artifact.kind!=='registration'?control('throughCut','Through-cut',[['','Unmeasured'],['yes','Complete'],['no','Incomplete']],''):''}
      ${matless&&!proof?control('evidenceSource','Observation source',[['operator-observation','Operator observation'],['silhouette-studio','Official Silhouette Studio']],'operator-observation')+control('fedCleanly','Sheet fed cleanly',observations,'')+(artifact.kind==='registration'?'':control('retained','Cards stayed in the sheet',observations,'')+control('releasedCleanly','Cards released cleanly afterward',observations,'')):''}
      ${input('measurement_notes','Notes (optional)','','maxlength="240"')}</div>
      <button class="button" data-config-action="record-test">Save measurement attempt</button>
      ${!proof&&artifact.kind!=='registration'&&native?`<details><summary>Qualify this layout</summary>
        <p>First record measured native cuts for at least three independently printed full sheets. Use the largest measured errors.</p>
        <div class="print-settings-grid">${input('qualify_count','Successful full sheets','','type="number" min="3" max="100"')}
        ${input('qualify_trim','Largest trim error · mm','','type="number" min="0" max=".25" step=".01"')}
        ${plan.face_mode==='duplex'?input('qualify_alignment','Largest front-to-back error · mm','','type="number" min="0" max=".25" step=".01"'):''}
        ${input('qualify_notes','Measurement notes','','maxlength="240"')}</div>
        <button class="button" data-config-action="qualify">Save verified layout</button></details>`:''}
      <p>${artifact.measurements.length} attempts recorded. Measurements here do not automatically qualify a production layout.</p></section>`;
  }
  async click(event){
    const button=event.target.closest('[data-config-action]');
    if(!button||button.disabled)return;
    button.disabled=true;
    const action=button.dataset.configAction,s=this.settings,value=name=>this.element.querySelector('[name="'+name+'"]')?.value;
    try{
      if(action==='detect'||action==='printer-save'){
        this.hardware=await settingsApi(this.api,'hardware',action==='detect'?{}:{queue:value('queue'),
          confirmDriver:this.element.querySelector('[name=driver_confirmed]').checked});
        this.settings=this.hardware.saved;this.render();
      }else if(action==='check-cutter'){
        this.probed={device:value('device'),...await settingsApi(this.api,'probe',{device:value('device')})};this.render();
      }else if(action==='check-popout'){
        const {devices}=await settingsApi(this.api,'popout-devices');
        if(devices.length!==1)throw new Error('Connect exactly one Portrait 4 by USB for this check.');
        this.popOutProbe=await settingsApi(this.api,'popout-probe',{device:devices[0].id});this.render();
      }else if(action==='enable-popout'){
        if(!window.confirm('Authorize this unloaded Portrait 4 for supervised tests during this Card Studio session? Each physical step requires separate confirmation.'))return;
        await settingsApi(this.api,'popout-bench',{device:this.popOutProbe.device,confirm:true});
        this.toast('Supervised Pop Out tests enabled. Open the specimen in Calibration Center.');
      }else if(action==='trust'){
        if(!window.confirm('Authorize this Portrait 4 for future local jobs? Cutter motion will still require your confirmation.'))return;
        this.settings=await settingsApi(this.api,'trust',{device:this.probed.device,confirm:true});this.render();
      }else if(action==='capture-driver'){
        if(!window.confirm('Confirm Windows Printing Preferences are configured for this material.'))return;
        this.settings=await settingsApi(this.api,'capture-driver',{material:value('profile'),confirm:true});
        this.render();this.toast('Windows driver settings saved for this material.');
      }else if(action==='diagnostics'){
        const data=await settingsApi(this.api,'diagnostics'),blob=new Blob([JSON.stringify(data,null,2)],{type:'application/json'});
        const url=URL.createObjectURL(blob),link=document.createElement('a');
        link.href=url;link.download='Card-Studio-hardware-diagnostics.json';link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
      }else if(action==='bleed-save'||action==='bleed-reset'){
        const field=this.element.querySelector('[name=artworkBleed]');
        if(action==='bleed-save'&&!field.reportValidity())return;
        const artworkBleed=action==='bleed-reset'||field.value===''?null:Number(field.value);
        this.settings=await settingsApi(this.api,'preferences-save',{revision:s.revision,
          artworkBleedMaterial:s.productionMaterial,artworkBleed});
        this.render();this.toast('Artwork bleed saved for new jobs.');
      }else if(action==='profile-save'||action==='profile-copy'||action==='general-save'){
        let request={revision:s.revision};
        if(action==='general-save')for(const field of ['productionMode','productionMaterial','calibrationMaterial','capacity','sides'])request[field]=value(field);
        else{
          const section=button.closest('section'),id=value('profile'),profile={...s.materials[id],id};
          for(const field of section.querySelectorAll('input[name],select[name]:not([name=profile])')){
            if(!field.reportValidity())return;
            profile[field.name]=field.value;
          }
          if(action==='profile-copy'){profile.copy=true;profile.name+=' copy';}
          request.profile=profile;
        }
        this.settings=await settingsApi(this.api,'preferences-save',request);this.render();this.toast('Settings saved to your library.');
      }else if(action==='prepare-test'){
        this.current=await calibrationApi(this.api,'prepare',{kind:value('test_kind'),material:value('test_material'),
          capacity:value('test_capacity'),customCapacity:value('test_custom'),parts:value('test_parts')||undefined,
          duplex:this.element.querySelector('[name=test_duplex]').checked});
        this.renderArtifact();this.history=await calibrationApi(this.api,'history');this.renderHistory();
      }else if(action==='open-test'){
        this.current=await calibrationApi(this.api,'open/'+button.dataset.id);this.renderArtifact();
      }else if(action==='archive-test'){
        this.history=await calibrationApi(this.api,'archive/'+button.dataset.id);this.renderHistory();
      }else if(action==='preview-test'){
        this.element.querySelector('iframe').src=button.dataset.url+'#toolbar=0';
      }else if(action==='print-test'){
        if(!window.confirm(button.dataset.page==='1'?'Confirm the printer is loaded with the test material.':'Confirm the first side is printed and the sheet is reloaded using the marked flip edge.'))return;
        const route='print/'+this.current.id+'/'+button.dataset.page;
        try{await calibrationApi(this.api,route,{confirm:true});}
        catch(error){
          if(!error.message.includes('previous print attempt')||!window.confirm(error.message+' Print again?'))throw error;
          await calibrationApi(this.api,route,{confirm:true,confirmRetry:true});
        }
        this.toast('Submitted to Windows. Check the physical sheet.');
      }else if(action==='test-blade'){
        if(!window.confirm('Confirm the AutoBlade and empty mat are loaded, and the travel area is clear. The cutter will move.'))return;
        const {commandedDepth}=await settingsApi(this.api,'blade-test',{confirm:true,depth:Number(value('blade_depth'))});
        this.commanded=commandedDepth;
        this.element.querySelector('[data-blade-status]').textContent='Commanded depth '+commandedDepth+'. Inspect the blade indicator.';
        this.element.querySelector('[data-config-action=confirm-blade]').hidden=false;
      }else if(action==='confirm-blade'){
        if(!window.confirm('Confirm the physical indicator shows depth '+this.commanded+'.'))return;
        this.settings=await settingsApi(this.api,'blade-observed',{confirm:true,depth:this.commanded});
        this.element.querySelector('[data-blade-status]').textContent='Physical depth indication recorded.';button.hidden=true;
      }else if(action==='record-test'){
        const measurements=Object.fromEntries(['width','height','trim','alignment','notes'].map(key=>[key,value('measurement_'+key)]));
        for(const field of ['registered','throughCut','fedCleanly','retained','releasedCleanly'])
          if(value(field))measurements[field]=value(field)==='yes';
        if(value('evidenceSource'))measurements.evidenceSource=value('evidenceSource');
        this.current=await calibrationApi(this.api,'measure/'+this.current.id,measurements);
        this.renderArtifact();this.history=await calibrationApi(this.api,'history');this.renderHistory();
      }else if(['native-test','new-native-test','reverse-native-test','top-row-speed2-test','reverse-depth4-test','reverse-depth4-force21-test'].includes(action)){
        const popOutOrder=action==='reverse-depth4-force21-test'?'reverse-depth4-force21':action==='reverse-depth4-test'?'reverse-depth4':action==='top-row-speed2-test'?'top-row-speed2':action==='reverse-native-test'?'reverse':'forward';
        const newAttempt=action!=='native-test';
        if(newAttempt&&!window.confirm(popOutOrder==='reverse-depth4-force21'?'Start a fresh seven-card proof on Koala 260 GSM at depth 4, force 21, in order 7 through 1?':popOutOrder==='reverse-depth4'?'Start a fresh seven-card proof on Koala 260 GSM at depth 4, in order 7 through 1?':popOutOrder==='top-row-speed2'?'Start a fresh seven-card sheet at speed 2 in order 7, 6, 5, 4, 1, 2, 3?':
          popOutOrder==='reverse'?'Start a fresh seven-card sheet with cut order 7 through 1?':
          'Start a distinct attempt for a newly printed physical sheet?'))return;
        const {batch_id}=await calibrationApi(this.api,'test/'+this.current.id,{newAttempt,popOutOrder});
        await this.showBatch(this.element.querySelector('[data-calibration-queue]'),batch_id);
      }else if(action==='qualify'){
        if(!window.confirm('Confirm these results are from separate, measured physical sheets cut without tape.'))return;
        await calibrationApi(this.api,'qualify/'+this.current.id,{physical:true,without_tape:true,trials:value('qualify_count'),
          trim_error:value('qualify_trim'),alignment_error:value('qualify_alignment')??0,notes:value('qualify_notes')});
        this.toast('Physical layout validation saved.');
      }
      if(this.settings!==s)this.onSave(this.settings);
    }catch(error){this.toast(error.message,true);}
    finally{if(button.isConnected)button.disabled=false;}
  }
}
