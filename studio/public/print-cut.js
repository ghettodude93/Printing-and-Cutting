const labels=['export-ready','partial-export','printed-confirmed','ready-to-cut','reprinted','skipped','completed-operator','inspection-required',
  'native-registered','native-registering','native-cutting','native-await-inspection'];
const formState=new WeakMap();
const escape=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const select=(name,label,values)=>`<label>${label}<select name="${name}">${values.map(([value,title])=>
  `<option value="${value}">${title}</option>`).join('')}</select></label>`;
const numeric=(name,label,value,min,max,step='.01')=>
  `<label>${label}<input name="${name}" type="number" value="${value}" min="${min}" max="${max}" step="${step}" required></label>`;
const field=(name,label,value='')=>`<label>${label}<input name="${name}" maxlength="240" value="${value}"></label>`;
const shared=['face_mode','duplex_edge','page_range','packaging','quality'];
const legacy=['paper','landscape','card_width','card_height','margin','gap','bleed','paper_width','paper_height','crop_marks','calibration'];
const preference='card-studio-print-mode';
const profilePreference='card-studio-cut-profiles';
function read(key){try{return localStorage.getItem(key);}catch{return null;}}
function save(key,value){try{localStorage.setItem(key,value);}catch{/* Storage is optional. */}}

export function cutOptions(){
  return `<div class="print-settings-grid cut-mode-picker">
    ${select('production_mode','Production mode',[['standard','Standard Printing'],['cut','Automated Print &amp; Cut — Silhouette Portrait 4']])}
    <label class="checkbox-label"><input type="checkbox" data-cut-remember> Remember production mode</label>
  </div>
  <fieldset class="cut-options" data-cut-options hidden disabled><legend>Automated Print &amp; Cut</legend>
    <p class="field-hint">Print at Actual Size / 100%. Disable scaling and borderless expansion. Native cutting requires local bench qualification and measured validation for the exact layout.</p>
    <div class="print-settings-grid">
      ${select('cut_layout','Cards per sheet',[
        ['auto','Automatic — Maximum validated capacity'],['6','6 cards per sheet'],['7','7 cards per sheet'],
        ['8','8 cards per sheet'],['9','9 cards per sheet'],['custom','Custom Layout']])}
      ${numeric('cut_capacity','Custom capacity',6,1,155,1)}
      ${select('cut_preset','Card size',[
        ['authentic','Magic — Authentic-size candidate'],['traditional','Magic — Traditional / existing Card Studio size'],['custom','Custom dimensions']])}
      ${numeric('cut_width','Custom trim width · mm',63,20,150)}
      ${numeric('cut_height','Custom trim height · mm',88,20,200)}
      ${numeric('cut_radius','Corner radius · mm',2.5,0,75)}
      ${select('cut_paper','Paper / mat',[['Letter','US Letter on Portrait mat'],['A4','A4 on Portrait mat']])}
      ${select('cut_orientation','Artwork orientation',[['mixed','Allow mixed 90° rotation'],['upright','Upright only'],['rotated','Rotated only']])}
      ${numeric('cut_gap','Empty space between bleed edges · mm',1,0,30)}
      ${numeric('cut_bleed','Bleed per edge · mm',.5,0,5)}
    </div>
    <label data-cut-positions>Custom placement coordinates (optional, one X, Y, rotation per line, in mm from top left)
      <textarea name="cut_positions" rows="4" placeholder="35, 45, 0" maxlength="4000"></textarea>
    </label>
    <label class="checkbox-label"><input type="checkbox" name="cut_landscape"> Landscape PDF (load paper on mat in portrait)</label>
    <details><summary>Registration, printer margins and duplex correction</summary>
      <div class="print-settings-grid">
        ${numeric('cut_inset','Trial mark inset · mm',15.9,10,20)}
        ${numeric('cut_arm','Trial mark arm length · mm',20,10,20)}
        ${numeric('cut_stroke','Trial mark thickness · mm',.5,.5,1)}
        ${['left','top','right','bottom'].map(edge=>numeric('cut_margin_'+edge,`Printer ${edge} margin · mm`,3,3,30)).join('')}
        ${numeric('cut_duplex_x','Reverse X correction · mm',0,-3,3)}
        ${numeric('cut_duplex_y','Reverse Y correction · mm',0,-3,3)}
      </div>
    </details>
    <details><summary>Calibration and validation</summary>
      <ol class="cut-steps">
        <li>Run a scale proof and measure the 100 × 100 mm square. Verify driver scale and the four printable margins.</li>
        <li>With the official cutter workflow, test scanning without tape and make a small controlled cut. Record the firmware, mat, blade and actual cardstock SKU and thickness. Use the designated first side for cutting.</li>
        <li>For duplex, test the chosen flip on a single sheet. Measure front-to-back registration and adjust reverse X/Y, then repeat the proof.</li>
        <li>Measure genuine cards and compare sleeve fit. Run at least three consecutive physical trial sheets for the exact layout. Test edges, a partial sheet and both sides for duplex.</li>
      </ol>
      <label class="checkbox-label"><input type="checkbox" name="cut_calibration"> Add a 100 × 100 mm printer scale proof</label>
      <label class="checkbox-label" data-cut-duplex-proof><input type="checkbox" name="cut_duplex_proof"> Add a front and back duplex alignment proof</label>
      <div class="print-settings-grid">
        <label>Saved calibration profiles<select data-cut-profiles><option value="">Choose a profile</option></select></label>
        ${field('cut_profile_name','Save as profile name','Koala glossy')}
      </div>
      <div class="print-settings-grid">
        ${field('cut_material','Material profile','Koala double-sided glossy inkjet cardstock')}
        ${field('cut_sku','Media SKU and measured thickness')}
        ${field('cut_printer','Printer','Epson ET-2900')}
        ${field('cut_printer_settings','Printer driver / media / quality settings')}
        ${field('cut_cutter','Actual cutter identity')}
        ${field('cut_firmware','Cutter firmware')}
        ${field('cut_driver','Cutter USB driver version')}
        ${field('cut_mat','Mat and loading orientation')}
        ${field('cut_tool','Blade / tool')}
        ${field('cut_tool_settings','Measured depth, force, speed and passes')}
        ${field('cut_calibration_ref','Calibration date / measurements reference')}
      </div>
      <button type="button" class="button" data-action="cut-save-profile">Save material and calibration settings</button>
      <button type="button" class="button" data-action="cut-printers">Find Windows print queues</button>
      <label data-cut-printer-select hidden>Print queue<select data-cut-printers></select></label>
      <p data-cut-printer-status role="status"></p>
      <button type="button" class="button" data-action="cut-devices">Find Portrait 4 USB interfaces</button>
      <label data-portrait-select hidden>Portrait 4<select data-portrait-devices></select></label>
      <button type="button" class="button" data-action="cut-probe" hidden>Check firmware and readiness</button>
      <p data-cut-device role="status"></p>
      <label class="checkbox-label"><input type="checkbox" name="cut_native"> Associate this layout with the probed Portrait 4 and native tool settings</label>
      <div class="print-settings-grid" data-native-tool>
        ${numeric('cut_native_force','Native force',10,1,20,1)}
        ${numeric('cut_native_speed','Native speed',4,1,10,1)}
        ${numeric('cut_native_passes','Native passes',1,1,2,1)}
      </div>
      <div class="print-settings-grid">
        ${numeric('cut_trials','Consecutive successful physical sheets',3,3,100,1)}
        ${numeric('cut_trim_error','Largest trim error · mm',.25,0,.25)}
        ${numeric('cut_alignment_error','Largest alignment error · mm',.25,0,.25)}
        ${field('cut_notes','Measurement notes and evidence reference')}
      </div>
      <label class="checkbox-label"><input type="checkbox" name="cut_physical"> I measured real printed and cut sheets without tape for this exact setup</label>
      <button type="button" class="button" data-action="cut-validate">Record physical validation</button>
    </details>
    <details><summary>Saved production batches</summary><div data-cut-batches></div><div data-cut-batch aria-live="polite"></div></details>
  </fieldset>`;
}

export function initializeCutForm(form){
  formState.set(form,{active:'standard',standard:null,cut:null});
  const {active}=profiles();
  renderProfileNames(form,active);
  if(active)loadProfile(form,active);
  const saved=read(preference);
  if(saved==='cut'||saved==='standard'){
    form.querySelector('[data-cut-remember]').checked=true;
    form.elements.production_mode.value=saved;
  }
  syncCutForm(form);
}

export function syncCutForm(form){
  const state=formState.get(form);
  if(!state)return;
  const active=form.elements.production_mode.value, cut=active==='cut';
  if(active!==state.active){
    state[state.active]=Object.fromEntries(shared.map(key=>[key,form.elements[key].value]));
    const previous=state[active]||{...state[state.active],page_range:'',...(cut?{packaging:'per_page'}:{})};
    for(const key of shared)form.elements[key].value=previous[key];
    state.active=active;
  }
  for(const key of legacy){
    const control=form.elements[key];
    if(control){control.disabled=cut;control.closest('label').hidden=cut;}
  }
  const fieldset=form.querySelector('[data-cut-options]');
  fieldset.hidden=fieldset.disabled=!cut;
  form.querySelectorAll('[data-print-standard]').forEach(el=>el.hidden=cut);
  const custom=form.elements.cut_preset.value==='custom';
  for(const key of ['cut_width','cut_height','cut_capacity']){
    const control=form.elements[key],show=key==='cut_capacity'?form.elements.cut_layout.value==='custom':custom;
    control.disabled=!show;control.closest('label').hidden=!show;
  }
  form.querySelector('[data-cut-positions]').hidden=form.elements.cut_layout.value!=='custom';
  form.elements.cut_positions.disabled=form.elements.cut_layout.value!=='custom';
  const duplex=form.elements.face_mode.value==='duplex';
  form.querySelector('[data-cut-duplex-proof]').hidden=!duplex;
  form.elements.cut_duplex_proof.disabled=!duplex;
  form.querySelector('[data-native-tool]').hidden=!form.elements.cut_native.checked;
}

function savable(control){
  return /^cut_(material|sku|printer|printer_settings|cutter|firmware|driver|mat|tool|tool_settings|calibration_ref|margin_(left|right|top|bottom)|duplex_[xy]|inset|arm|stroke|native(?:_force|_speed|_passes)?)$/.test(control?.name??'');
}

function profiles(){
  try{
    const data=JSON.parse(read(profilePreference)||'null');
    if(Array.isArray(data?.items))return data;
  }catch{/* Ignore damaged preferences. */}
  return {active:'',items:[]};
}

function renderProfileNames(form,selected){
  const list=form.querySelector('[data-cut-profiles]');
  list.replaceChildren(new Option('Choose a profile',''),...profiles().items.map(({name})=>new Option(name,name)));
  list.value=selected;
}

function loadProfile(form,name){
  const data=profiles(),record=data.items.find(item=>item.name===name);
  if(!record)return;
  for(const [key,value] of Object.entries(record.settings)){
    const input=form.elements[key];
    if(savable(input)){
      if(input.type==='checkbox')input.checked=value===true;
      else input.value=value;
    }
  }
  form.elements.cut_profile_name.value=name;
  save(profilePreference,JSON.stringify({...data,active:name}));
}

export function cutChange(form,target){
  if(target.matches('[data-cut-profiles]'))loadProfile(form,target.value);
  if(target.matches('[data-cut-printers]')){
    const selected=target.selectedOptions[0];
    if(selected?.value){
      form.elements.cut_printer.value=selected.value;
      form.querySelector('[data-cut-printer-status]').textContent='Use this queue in the PDF print dialog · '+selected.dataset.driver;
    }
  }
  if(target.name==='cut_preset' && target.value!=='custom'){
    form.elements.cut_radius.value=target.value==='traditional'?3:2.5;
  }
  if(target.name==='production_mode'||target.matches('[data-cut-remember]')){
    save(preference,form.querySelector('[data-cut-remember]').checked?form.elements.production_mode.value:'');
  }
  syncCutForm(form);
}

export function collectCutSettings(form,values){
  if(values.production_mode!=='cut'){delete values.production_mode;return;}
  values.paper=form.elements.cut_paper.value;
  values.cut_landscape=form.elements.cut_landscape.checked;
  values.cut_calibration=form.elements.cut_calibration.checked;
  values.cut_native=form.elements.cut_native.checked;
  values.cut_duplex_proof=!form.elements.cut_duplex_proof.disabled&&form.elements.cut_duplex_proof.checked;
  if(values.cut_positions?.trim())values.cut_placements=values.cut_positions.trim().split(/\r?\n/).map(line=>{
    const values=line.split(',').map(part=>part.trim());
    const [x,y,rotation]=values;
    return values.length===3&&rotation?{x,y,rotation:Number(rotation)}:null;
  });
  for(const key of ['cut_paper','cut_trials','cut_trim_error','cut_alignment_error','cut_notes','cut_physical','cut_positions','cut_profile_name'])delete values[key];
}

function svgRect(r,style,extra=''){
  return `<rect class="${style}" x="${r.x}" y="${r.y}" width="${r.w}" height="${r.h}" ${extra}/>`;
}

export function renderCutPreview(form,p,preview,requested){
  formState.get(form).signature=p.signature;
  const pages=p.selected_pages??p.pages.map(page=>page.number);
  const number=pages.includes(requested)?requested:pages[0];
  const page=p.pages.find(page=>page.number===number);
  const artwork=page?.cards.map(c=>{
    const asset=c.item_id?`/print-tray-assets/${encodeURIComponent(c.item_id)}/${c.face}`:
      c.version_id?`/assets/${encodeURIComponent(c.version_id)}/${c.face==='back'?'back-thumb':'thumb'}`:null;
    const {trim,bleed}=c,swapped=c.rotation===90||c.rotation===270;
    const [w,h]=swapped?[trim.h,trim.w]:[trim.w,trim.h];
    return svgRect(bleed,'cut-bleed')+(c.available&&asset?
      `<image href="${escape(asset)}" x="${-w/2}" y="${-h/2}" width="${w}" height="${h}" transform="translate(${trim.x+trim.w/2} ${trim.y+trim.h/2}) rotate(${c.rotation})"/>`:'')
      +svgRect(c.trim,'cut-trim',`rx="${p.radius}"`);
  }).join('')||'';
  const registration=page?.side==='first'?p.exclusions.map(r=>svgRect(r,'cut-exclusion')).join(''):'';
  const proof=page?.proof?.box?svgRect(page.proof.box,'cut-trim'):
    page?.proof?.crosses?.map(({x,y,w,h})=>
      `<path class="cut-trim" d="M ${x} ${y+h/2} h ${w} M ${x+w/2} ${y} v ${h}"/>`).join('')??'';
  const status=p.validation?'Physically validated · operator recorded':
    p.stale?'Configuration changed · revalidation required':'Geometrically feasible · physical calibration required';
  preview.innerHTML=`<svg class="print-sheet cut-proof" viewBox="0 0 ${p.width} ${p.height}" role="img" aria-label="Print and Cut page ${number??''}">
    <rect class="sheet-paper" width="${p.width}" height="${p.height}"/>
    ${svgRect(p.printable,'cut-printable')}${page?.side==='first'?svgRect(p.cuttable,'cut-bounds'):''}
    ${registration}${artwork}${proof}${page?.marks.map(r=>svgRect(r,'cut-mark')).join('')??''}
  </svg>
  <div><strong>${p.count} cards · ${p.sheets.length} physical sheets · ${p.output_pages} PDF pages</strong>
    <p>${status}</p><p>${p.capacity} cards per full sheet · ${p.occupied_percent}% trim coverage<br>
    ${p.card_width} × ${p.card_height} mm trim · ${p.radius} mm radius<br>
    ${p.bleed} mm bleed · ${p.gap} mm empty gap</p>
    ${pages.length>1?`<label>Preview PDF page <select data-cut-page>${pages.map(n=>`<option value="${n}" ${n===number?'selected':''}>${n}</option>`).join('')}</select></label>`:''}
    ${page?.sheet?`<p>Physical sheet ${page.sheet} · ${page.side==='first'?'cutting side':'reverse side'}</p>`:''}
    ${!p.validation?'<p>Export up to three trial sheets at a time using PDF page ranges. After physical validation, Automatic can select this layout.</p>':''}
    ${p.face_mode==='duplex'?'<p>For manual duplex, print one test sheet first. Check feed direction and flip edge. Print the reverse on the same sheet after the first side dries.</p>':''}
    ${p.missing.length?`<p class="error-copy">${p.missing.length} entries have no image. Generate them or enable skipping.</p>`:''}
  </div>`;
  preview.querySelector('[data-cut-page]')?.addEventListener('change',event=>renderCutPreview(form,p,preview,Number(event.target.value)));
  const list=form.querySelector('[data-cut-batches]');
  if(list)list.innerHTML=p.batches.length?p.batches.map(b=>
    `<button type="button" class="button" data-action="cut-batch" data-batch="${escape(b.id)}">${escape(b.label)} · ${escape(b.id.slice(0,8))} · ${escape(b.created_at.slice(0,10))}</button>`).join(''):
    '<p>No saved production batches yet.</p>';
}

export async function openCutBatch(form,api,id){
  if(!form?.isConnected)return;
  const model=formState.get(form);
  clearTimeout(model.batchTimer);
  const request=Symbol();
  model.batchRequest=request;
  const batch=await api('/api/production/batch/'+id);
  if(!form.isConnected||model.batchRequest!==request)return;
  const area=form.querySelector('[data-cut-batch]');
  area.closest('details').open=true;
  area.innerHTML=`<h3>${escape(batch.label)} · ${escape(id.slice(0,8))}</h3>
    <p>${batch.validation?'Operator-validated layout':'Trial layout'} · ${batch.capacity} cards per full sheet
    · <a href="${escape(batch.download_url)}" download>Original print export</a></p>
    <p>Select the matching sheet and confirm both sides when applicable. Load with the square mark at the upper left of the portrait mat.</p>
    <ol class="cut-queue">${batch.sheets.map(s=>{
      const page=(source,output,side)=>{
        if(!output)return '';
        const pdf=batch.pages.find(p=>p.number===source);
        const url=pdf?.view_url??`${batch.download_url}?view=1#page=${output}`;
        return ` <a href="${escape(url)}" target="_blank" rel="noopener">${side} PDF (${output})</a>`;
      };
      const button=(action,title)=>`<button type="button" class="button" data-action="cut-sheet"
        data-batch="${escape(id)}" data-sheet="${s.number}" data-transition="${action}">${title}</button>`;
      const status=s.state==='completed-operator'?'cut complete (operator confirmed)':
        labels.includes(s.state)?s.state.replaceAll('-',' '):'Unknown state';
      const nativeReady=batch.nativeBench&&batch.nativeConfigured&&['ready-to-cut','native-registered'].includes(s.state);
      return `<li><strong>Sheet ${s.number}</strong> · ${status}
        ${page(s.front,s.front_output,'First side')}${page(s.back,s.back_output,'Reverse side')}
        ${s.front_output?` <a href="/api/production/paths/${escape(id)}/${s.number}">Diagnostic cut paths</a>`:''}
        <div>${['export-ready','reprinted'].includes(s.state)?button('printed','Confirm printed'):''}
        ${s.state==='printed-confirmed'?button('loaded','Confirm loaded and oriented'):''}
        ${s.state==='ready-to-cut'&&!s.sim_status?.startsWith('simulated cut complete')?button('simulate','Simulate Scan &amp; Cut'):''}
        ${nativeReady?button('native-scan','Native registration only')+button('native-trial','Native trial cut')+
          (batch.nativeValidated?button('native-cut','Native Scan &amp; Cut'):''):''}
        ${['native-registering','native-cutting'].includes(s.state)?button('native-cancel','Stop sending cutter commands'):''}
        ${s.state==='native-await-inspection'?button('native-inspect','Record measured cut')+button('uncertain','Mark physical result uncertain'):''}
        ${s.state==='ready-to-cut'?button('inspected','Record a completed physical cut')+button('uncertain','Mark physical result uncertain'):''}
        ${['export-ready','printed-confirmed','ready-to-cut','native-registered','skipped','inspection-required'].includes(s.state)?button('reprint','Reprint original PDF'):''}
        ${['export-ready','printed-confirmed','ready-to-cut','reprinted'].includes(s.state)?button('skip','Skip sheet'):''}
        ${s.sim_status?`<p>${escape(s.sim_status)}</p>`:''}
        ${s.native_detail?`<p>${escape(s.native_detail)}</p>`:''}</div></li>`;
    }).join('')}</ol>`;
  if(batch.sheets.some(s=>['native-registering','native-cutting'].includes(s.state))){
    model.batchTimer=setTimeout(()=>{
      if(form.isConnected&&model.batchRequest===request)openCutBatch(form,api,id).catch(error=>{
        if(form.isConnected)area.textContent=error.message;
      });
    },1200);
  }
}

export async function cutAction(form,button,{api,settings,validationUrl,refresh,toast}){
  switch(button.dataset.action){
    case 'cut-save-profile':{
      const profile=Object.fromEntries(Array.from(form.elements).filter(savable).map(el=>[el.name,el.type==='checkbox'?el.checked:el.value]));
      const name=form.elements.cut_profile_name.value.trim(),data=profiles();
      if(!name||name.length>80)throw Error('Use a profile name between 1 and 80 characters.');
      const items=data.items.filter(item=>item.name!==name);
      if(items.length>=30)throw Error('This browser can store up to 30 calibration profiles. Use an existing name to update it.');
      items.push({name,settings:profile});
      save(profilePreference,JSON.stringify({active:name,items}));renderProfileNames(form,name);
      toast('Saved material and calibration settings in this browser.');break;
    }
    case 'cut-devices':{
      const status=await api('/api/production/devices',{method:'POST',body:{}});
      const select=form.querySelector('[data-portrait-devices]');
      select.replaceChildren(...status.devices.map(d=>new Option(d.model+' · '+d.id.slice(0,8),d.id)));
      form.querySelector('[data-portrait-select]').hidden=!status.devices.length;
      form.querySelector('[data-action=cut-probe]').hidden=!status.devices.length;
      form.querySelector('[data-cut-device]').textContent=status.message+(status.bench?' Local bench gate is enabled.':' Physical motion is disabled.');
      break;
    }
    case 'cut-printers':{
      const {printers}=await api('/api/production/printers',{method:'POST',body:{}});
      const select=form.querySelector('[data-cut-printers]');
      select.replaceChildren(new Option('Choose a print queue',''),...printers.map(printer=>{
        const item=new Option(printer.name,printer.name);item.dataset.driver=printer.driver;return item;
      }));
      form.querySelector('[data-cut-printer-select]').hidden=!printers.length;
      form.querySelector('[data-cut-printer-status]').textContent=printers.length?'Select the queue you will use in the PDF print dialog.':'No Windows print queues are available.';
      break;
    }
    case 'cut-probe':{
      const device=form.querySelector('[data-portrait-devices]').value;
      const {firmware,status}=await api('/api/production/probe',{method:'POST',body:{device}});
      form.elements.cut_cutter.value=device;
      form.elements.cut_firmware.value=firmware;
      form.querySelector('[data-cut-device]').textContent=firmware+' · '+status;
      await refresh();break;
    }
    case 'cut-validate':{
      const e=form.elements;
      const evidence={physical:e.cut_physical.checked,without_tape:e.cut_physical.checked,trials:e.cut_trials.value,
        trim_error:e.cut_trim_error.value,alignment_error:e.cut_alignment_error.value,notes:e.cut_notes.value};
      await api(validationUrl,{method:'POST',body:{...settings,evidence,signature:formState.get(form).signature}});
      e.cut_physical.checked=false;toast('Recorded operator-measured physical validation.');await refresh();break;
    }
    case 'cut-batch':await openCutBatch(form,api,button.dataset.batch);break;
    case 'cut-sheet':{
      const {batch,sheet,transition:action}=button.dataset;
      if(action.startsWith('native-')){
        let route='native',body={confirm:true};
        if(action==='native-cancel'){
          route=action;
          if(!window.confirm('Stop sending commands? The cutter may finish queued movement. Use the machine controls if it must stop.'))return;
        }else if(action==='native-inspect'){
          route=action;
          const error=window.prompt('Measure the largest absolute trim error in mm. Enter a value from 0 to 0.25 only if every cut is complete.');
          if(!error?.trim())return;
          const notes=window.prompt('Record measured dimensions and any alignment observations.');
          if(!notes?.trim())return;
          body={...body,trimError:Number(error),notes};
        }else{
          body.mode=action.slice(7);
          const instruction=body.mode==='scan'?'Remove the blade before the first registration-only bench check.':
            'Verify the fitted blade, manual depth and saved tool settings before cutting.';
          if(!window.confirm(`Confirm sheet ${sheet} from batch ${batch.slice(0,8)} is loaded and oriented on the mat. Clear the cutter's travel area. ${instruction}`))return;
        }
        await api(`/api/production/${route}/${batch}/${sheet}`,{method:'POST',body});
        await openCutBatch(form,api,batch);break;
      }
      if(action==='reprint'&&!window.confirm('Confirm the previous physical sheet is removed from this batch. Then print the original page links for this sheet.'))return;
      if(action==='inspected'&&!window.confirm('Confirm you physically inspected this sheet and completed its cut in the cutter workflow.'))return;
      await api(`/api/production/${action==='simulate'?'simulate':'sheet'}/${batch}/${sheet}`,
        {method:'POST',body:{action,confirm:true}});
      await openCutBatch(form,api,batch);break;
    }
  }
}
