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
  <fieldset class="cut-options" data-cut-options hidden disabled><legend>Sheet settings</legend>
    <div class="cut-everyday">
      ${select('cut_layout','Cards per sheet',[
        ['auto','Automatic — Maximum possible'],['6','6 cards per sheet'],['7','7 cards per sheet'],
        ['8','8 cards per sheet'],['9','9 cards per sheet'],['custom','Custom Layout'],['artwork','Seven-card matless artwork trial']])}
      ${select('cut_sides','Printing sides',[['fronts','Single-sided'],['duplex','Double-sided']])}
      <label>Production profile<select data-cut-profiles><option value="">Epson ET-2900 · Portrait 4 · Koala glossy</option></select></label>
      <p class="cut-readiness" role="status"><span data-cut-printer-live>Printer status hasn’t been checked.</span><br><span data-cut-readiness>Cutter readiness hasn’t been checked.</span></p>
      <p data-cut-settings-links hidden><a href="#settings">Settings</a> · <a href="#calibration">Calibration Center</a></p>
    </div>
    <div data-artwork-trial hidden>
      <p>One front-only Letter sheet. Uses the fixed seven-card reverse-order matless layout.</p>
      ${select('cut_artwork_method','Artwork compensation',[
        ['auto','Automatic (recommended)'],['edge','Extend edge pixels'],['mirror','Mirror edge pixels'],['off','Original bleed']])}
      <label class="checkbox-label"><input type="checkbox" name="cut_artwork_enlarge"> Slightly enlarge artwork (crops up to 0.75 mm at the short edges)</label>
    </div>
    <details class="cut-setup" data-cut-setup><summary>Set up printer and cutter</summary>
      <div data-cut-step-panel="0">
        <strong>Choose the printer</strong>
        <p>Use the Epson driver for your paper and quality. Select Actual Size / 100% when printing.</p>
        <button type="button" class="button" data-action="cut-printers">Find Windows print queues</button>
        <label data-cut-printer-select hidden>Print queue<select data-cut-printers></select></label>
        <div data-cut-setup-fields="printer"></div>
        <p data-cut-printer-status role="status"></p>
      </div>
      <div data-cut-step-panel="1" hidden>
        <strong>Check the cutter</strong>
        <p>Connect your Portrait 4 by USB and switch it on. This check reads the firmware and readiness without moving the cutter.</p>
        <button type="button" class="button" data-action="cut-devices">Find Portrait 4 USB interfaces</button>
        <label data-portrait-select hidden>Portrait 4<select data-portrait-devices></select></label>
        <button type="button" class="button" data-action="cut-probe" hidden>Check firmware and readiness</button>
        <p data-cut-device role="status"></p>
      </div>
      <div data-cut-step-panel="2" hidden>
        <strong>Check paper and scale</strong>
        <p>Select your paper and confirm the stock. Print the scale page at Actual Size and measure the 100 × 100 mm square.</p>
        ${select('cut_paper','Paper',[['Letter','US Letter'],['A4','A4']])}
        ${field('cut_material','Material','Koala double-sided glossy inkjet cardstock')}
        <div data-cut-setup-fields="media"></div>
        <button type="button" class="button" data-action="cut-scale">Prepare scale test</button>
        <button type="button" class="button" data-action="cut-duplex-test">Prepare double-sided alignment test</button>
      </div>
      <div data-cut-step-panel="3" hidden>
        <strong>Run a supervised test sheet</strong>
        <p>Start with one card and Standard marks. Load the sheet with the square mark at the upper left of the mat. Check registration before making a trial cut. Start with the conservative force and speed, then adjust for clean cuts without cutting the mat.</p>
        <div data-cut-setup-fields="tool"></div>
        <button type="button" class="button" data-action="cut-setup-trial">Set up one-card trial</button>
        <button type="button" class="button" data-action="cut-bench-enable">Enable supervised trials on this computer</button>
        <p data-cut-bench-status role="status"></p>
      </div>
      <div data-cut-step-panel="4" hidden>
        <strong>Record the measurements and save</strong>
        <p>After the one-card check, switch back to your chosen layout and run at least three full sheets. Measure the edge trims and both sides if printing double-sided.</p>
        <button type="button" class="button" data-action="cut-setup-restore" hidden>Return to my chosen layout</button>
        <div data-cut-setup-fields="measurements"></div>
      </div>
      <div class="cut-step-nav">
        <button type="button" class="text-button" data-action="cut-setup-back" hidden>Back</button>
        <span data-cut-step-count>Step 1 of 5</span>
        <button type="button" class="button" data-action="cut-setup-next">Next</button>
      </div>
    </details>
    <details class="cut-advanced" data-cut-advanced><summary>Advanced Settings — Optional</summary>
    <p class="field-hint">Keep the recommended settings unless you’re testing a particular paper, printer or layout. Changes can require new physical measurements.</p>
    <button type="button" class="text-button" data-action="cut-reset">Reset to recommended defaults</button>
    <div class="print-settings-grid">
      ${numeric('cut_capacity','Custom capacity',6,1,155,1)}
      ${select('cut_preset','Card size',[
        ['authentic','Magic — Authentic-size candidate'],['traditional','Magic — Traditional / existing Card Studio size'],['custom','Custom dimensions']])}
      ${numeric('cut_width','Custom trim width · mm',63,20,150)}
      ${numeric('cut_height','Custom trim height · mm',88,20,200)}
      ${numeric('cut_radius','Corner radius · mm',2.5,0,75)}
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
        ${select('cut_registration','Registration marks',[['auto','Choose marks automatically'],['manual','Use manual settings']])}
        ${numeric('cut_inset','Trial mark inset · mm',15.9,10,20)}
        ${numeric('cut_arm','Trial mark arm length · mm',20,10,20)}
        ${numeric('cut_stroke','Trial mark thickness · mm',.5,.5,1)}
        ${['left','top','right','bottom'].map(edge=>numeric('cut_margin_'+edge,`Printer ${edge} margin · mm`,3,3,30)).join('')}
        ${numeric('cut_duplex_x','Reverse X correction · mm',0,-3,3)}
        ${numeric('cut_duplex_y','Reverse Y correction · mm',0,-3,3)}
      </div>
    </details>
    <div data-cut-shared-options class="print-settings-grid"></div>
    <details data-cut-measurements><summary>Calibration and validation</summary>
      <ol class="cut-steps">
        <li>Run a scale proof and measure the 100 × 100 mm square. Verify driver scale and the four printable margins.</li>
        <li>With the official cutter workflow, test scanning without tape and make a small controlled cut. Record the firmware, mat, blade and actual cardstock SKU and thickness. Use the designated first side for cutting.</li>
        <li>For duplex, test the chosen flip on a single sheet. Measure front-to-back registration and adjust reverse X/Y, then repeat the proof.</li>
        <li>Measure genuine cards and compare sleeve fit. Run at least three consecutive physical trial sheets for the exact layout. Test edges, a partial sheet and both sides for duplex.</li>
      </ol>
      <label class="checkbox-label"><input type="checkbox" name="cut_calibration"> Add a 100 × 100 mm printer scale proof</label>
      <label class="checkbox-label" data-cut-duplex-proof><input type="checkbox" name="cut_duplex_proof"> Add a front and back duplex alignment proof</label>
      <div class="print-settings-grid">
        ${field('cut_profile_name','Save as profile name','Koala glossy')}
      </div>
      <div class="print-settings-grid">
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
      <label class="checkbox-label"><input type="checkbox" name="cut_native"> Associate this layout with the probed Portrait 4 and native tool settings</label>
      <div class="print-settings-grid" data-native-tool>
        ${numeric('cut_native_force','Native force',20,1,20,1)}
        ${numeric('cut_native_speed','Native speed',3,1,10,1)}
        ${numeric('cut_native_passes','Native passes',1,1,2,1)}
      </div>
      <input type="hidden" name="cut_native_depth" disabled>
      <input type="hidden" name="cut_media_handling" value="mat">
      <div class="print-settings-grid" data-cut-results>
        <label>Successful full sheets<input name="cut_trials" type="number" min="3" max="100" placeholder="Unmeasured"></label>
        <label>Largest trim error · mm<input name="cut_trim_error" type="number" min="0" max=".25" step=".01" placeholder="Unmeasured"></label>
        <label>Largest alignment error · mm<input name="cut_alignment_error" type="number" min="0" max=".25" step=".01" placeholder="Unmeasured"></label>
        ${field('cut_notes','Measurement notes and evidence reference')}
      </div>
      <label class="checkbox-label"><input type="checkbox" name="cut_physical"> I measured real printed and cut sheets without tape for this exact setup</label>
      <button type="button" class="button" data-action="cut-validate">Record physical validation</button>
    </details>
    </details>
    <details><summary>Saved production batches</summary><div data-cut-batches></div><div data-cut-batch aria-live="polite"></div></details>
  </fieldset>`;
}

export function initializeCutForm(form,settings=null){
  const locations=new Map();
  for(const name of [...shared,'quantities','include_tokens','include_sideboard','skip_missing']){
    const label=form.elements[name]?.closest('label');
    if(!label)continue;
    const anchor=document.createComment('print control '+name);
    label.before(anchor);locations.set(name,{label,anchor});
  }
  formState.set(form,{active:'standard',standard:null,cut:null,locations,step:0,zoom:0,
    standardSubmit:form.querySelector('button[type=submit]')?.innerHTML});
  const setup=form.querySelector('[data-cut-setup]');
  const setupFields=Object.entries({
    printer:['cut_printer_settings'],
    media:['cut_sku'],
    tool:['cut_mat','cut_tool','cut_tool_settings','[data-native-tool]'],
    measurements:['cut_profile_name','cut_calibration_ref','[data-cut-results]','cut_physical',
      '[data-action=cut-validate]','[data-action=cut-save-profile]']
  }).flatMap(([step,fields])=>fields.map(field=>{
    const control=form.elements[field]?.closest('label')??form.querySelector(field.startsWith('[')?field:'[name="'+field+'"]');
    const anchor=document.createComment('setup field '+field);
    control.before(anchor);
    return {control,anchor,slot:setup.querySelector('[data-cut-setup-fields="'+step+'"]')};
  }));
  setup.addEventListener('toggle',()=>{
    for(const {control,anchor,slot} of setupFields){
      if(setup.open)slot.append(control);
      else anchor.after(control);
    }
  });
  const {active}=profiles();
  renderProfileNames(form,active);
  if(active)loadProfile(form,active);
  const saved=read(preference);
  if(saved==='cut'||saved==='standard'){
    form.querySelector('[data-cut-remember]').checked=true;
    form.elements.production_mode.value=saved;
  }
  if(settings){
    const state=formState.get(form);
    state.preferences=settings;
    form.querySelector('[data-cut-settings-links]').hidden=false;
    if(settings.cutter)setup.hidden=true;
    const preferred=settings.materials[settings.productionMaterial];
    form.querySelector('[data-cut-profiles]').replaceChildren(...Object.entries(settings.materials).map(([id,p])=>new Option(p.name,id)));
    form.querySelector('[data-cut-profiles]').value=settings.productionMaterial;
    applyDurableProfile(form,preferred,settings);
    form.elements.cut_layout.value=settings.capacity;
    state.cut={...Object.fromEntries(shared.map(key=>[key,form.elements[key].value])),
      face_mode:settings.sides,duplex_edge:preferred.duplex_edge??'long',page_range:'',packaging:'per_page'};
    form.elements.production_mode.value=settings.productionMode;
    form.querySelector('[data-cut-remember]').closest('label').hidden=true;
  }
  syncCutForm(form);
}

function applyDurableProfile(form,profile,settings){
  resetProfile(form);
  for(const [key,value] of Object.entries(profile)){
    const input=form.elements[key];
    if(savable(input)){if(input.type==='checkbox')input.checked=value===true;else input.value=value;}
  }
  const e=form.elements;
  if(profile.cut_preset==='traditional'&&profile.cut_radius===undefined)e.cut_radius.value='3';
  if(settings.queue)e.cut_printer.value=settings.queue;
  e.cut_printer_settings.value=profile.cut_printer_settings||
    JSON.stringify([settings.printerDriver,profile.media,profile.driverQuality,profile.color,profile.bidirectional,100,false,profile.driverPreset]);
  e.cut_native_depth.value=profile.bladeMode==='manual'?'':profile.cut_native_depth??'';
  e.cut_native_depth.disabled=!settings.cutter||!e.cut_native_depth.value;
  e.cut_native.checked=Boolean(settings.cutter);
  if(settings.cutter){
    e.cut_cutter.value=settings.cutter.id;
    e.cut_firmware.value=settings.cutter.firmware;
    e.cut_driver.value='Windows USBPRINT';
    e.cut_tool_settings.value=`AutoBlade depth ${e.cut_native_depth.value||'manual'}, force ${e.cut_native_force.value}, speed ${e.cut_native_speed.value}, ${e.cut_native_passes.value} pass, overcut off`;
  }
  e.cut_profile_name.value=profile.name;
}

export function syncCutForm(form){
  const state=formState.get(form);
  if(!state)return;
  const active=form.elements.production_mode.value, cut=active==='cut';
  if(active!==state.active){
    state[state.active]=Object.fromEntries(shared.map(key=>[key,form.elements[key].value]));
    const previous=state[active]||{...state[state.active],page_range:'',...(cut?{packaging:'per_page'}:{})};
    for(const key of shared)form.elements[key].value=previous[key];
    for(const {label,anchor} of state.locations.values()){
      if(cut)form.querySelector('[data-cut-shared-options]').append(label);
      else anchor.after(label);
    }
    state.active=active;
  }
  form.classList.toggle('cut-active',cut);
  form.closest('dialog')?.classList.toggle('cut-workspace',cut);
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
  if(['fronts','duplex'].includes(form.elements.face_mode.value))form.elements.cut_sides.value=form.elements.face_mode.value;
  form.querySelector('[data-cut-duplex-proof]').hidden=!duplex;
  form.elements.cut_duplex_proof.disabled=!duplex;
  form.querySelector('[data-native-tool]').hidden=!form.elements.cut_native.checked;
  const artwork=form.elements.cut_layout.value==='artwork';
  form.querySelector('[data-artwork-trial]').hidden=!artwork;
  for(const name of ['cut_artwork_method','cut_artwork_enlarge'])form.elements[name].disabled=!cut||!artwork;
}

function savable(control){
  return /^cut_(material|media_handling|sku|printer|printer_settings|cutter|firmware|driver|mat|tool|tool_settings|calibration_ref|margin_(left|right|top|bottom)|duplex_[xy]|inset|arm|stroke|native(?:_force|_speed|_passes)?|paper|preset|width|height|radius|registration|orientation|gap|bleed|landscape)$/.test(control?.name??'');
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
  list.replaceChildren(new Option('Epson ET-2900 · Portrait 4 · Koala glossy',''),...profiles().items.map(({name})=>new Option(name,name)));
  list.value=selected;
}

function loadProfile(form,name){
  const data=profiles(),record=data.items.find(item=>item.name===name);
  if(!record){
    resetProfile(form);
    save(profilePreference,JSON.stringify({...data,active:''}));
    return;
  }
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
  if(target.name==='cut_sides')form.elements.face_mode.value=target.value;
  if(target.matches('[data-cut-profiles]')){
    const state=formState.get(form);
    if(state.preferences)applyDurableProfile(form,state.preferences.materials[target.value],state.preferences);
    else loadProfile(form,target.value);
  }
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
  if(['cut_inset','cut_arm','cut_stroke'].includes(target.name))form.elements.cut_registration.value='manual';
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
  if(form.elements.cut_layout.value==='artwork'){
    values.cut_artwork_trial=true;
    values.cut_artwork_enlarge=form.elements.cut_artwork_enlarge.checked;
  }
  values.cut_duplex_proof=!form.elements.cut_duplex_proof.disabled&&form.elements.cut_duplex_proof.checked;
  if(values.cut_positions?.trim())values.cut_placements=values.cut_positions.trim().split(/\r?\n/).map(line=>{
    const values=line.split(',').map(part=>part.trim());
    const [x,y,rotation]=values;
    return values.length===3&&rotation?{x,y,rotation:Number(rotation)}:null;
  });
  for(const key of ['cut_paper','cut_sides','cut_trials','cut_trim_error','cut_alignment_error','cut_notes','cut_physical','cut_positions','cut_profile_name'])delete values[key];
}

function resetProfile(form){
  for(const el of Array.from(form.elements).filter(savable)){
    if(el.type==='checkbox')el.checked=el.defaultChecked;
    else if(el.type==='select-one')el.selectedIndex=0;
    else el.value=el.defaultValue;
  }
}

export function cutPending(form,message='Checking available layouts…'){
  const state=formState.get(form);
  if(form.elements.production_mode.value!=='cut'){
    const action=form.querySelector('button[type=submit]');
    if(action){action.disabled=false;if(state?.standardSubmit)action.innerHTML=state.standardSubmit;}
    return;
  }
  if(!state)return;
  state.request=null;
  const action=form.querySelector('button[type=submit]');
  action.disabled=true;
  const banner=form.querySelector('[data-cut-preview-status]');
  if(banner)banner.textContent=message+' Previous preview shown.';
  else if(message!=='Checking available layouts…')form.querySelector('#print-preview').textContent=message;
}

export function prepareCutExport(form,settings){
  const state=formState.get(form);
  if(!state?.plan||state.plan.unavailable||state.request!==JSON.stringify(settings))
    throw Error('Review the current sheet preview before preparing files.');
  return {...settings,cut_preview_signature:state.plan.signature,cut_trial:!state.plan.validation};
}

function svgRect(r,style,extra=''){
  return `<rect class="${style}" x="${r.x}" y="${r.y}" width="${r.w}" height="${r.h}" ${extra}/>`;
}

export function renderCutPreview(form,p,preview,requested,request){
  const state=formState.get(form);
  if(request!==undefined){
    state.request=request;state.plan=p;
    state.signature=p.unavailable?null:p.signature;
  }
  const button=form.querySelector('button[type=submit]');
  button.disabled=!state.request||p.unavailable||(!p.count&&!p.pages.some(page=>page.proof));
  button.textContent=p.artwork_trial?'Prepare final artwork preview':p.validation?'Start Print & Cut':'Prepare trial sheets';
  preview.classList.add('cut-preview-pane');
  const pages=p.selected_pages??p.pages.map(page=>page.number);
  const number=pages.includes(requested??state.page)?requested??state.page:pages[0];
  state.page=number;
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
  const status=p.unavailable?`${p.requested_capacity} cards weren’t found with this paper, size and registration clearance. Showing an alternative with ${p.capacity}.`:
    p.validation?'Physically validated':
    p.stale?'Settings changed · physical revalidation required':'Trial layout · physical calibration required';
  const options=state.overlays??={trim:true,bleed:false,zones:false,art:true};
  const action=(command,label)=>`<button type="button" class="text-button" data-cut-preview-action="${command}">${label}</button>`;
  const zoomClass=['fit','zoom-1','zoom-2'][state.zoom];
  preview.innerHTML=`<div class="cut-preview-head">
    <div><h3>${p.artwork_trial?'Sheet layout':'Sheet preview'}</h3><p class="cut-preview-status" data-cut-preview-status role="status">${status}</p>
      ${p.artwork_trial?'<p>Prepare the sheet to see the compensated artwork in the exact PDF that will print.</p>':''}</div>
    <div class="cut-preview-tools">${action('out','− Zoom out')}${action('fit','Fit to page')}${action('in','+ Zoom in')}${action('expand',state.expanded?'Close enlarged view':'Enlarge')}</div>
  </div>
  ${p.unavailable?`<button type="button" class="button" data-cut-preview-action="alternative">Use ${p.capacity} cards</button>`:''}
  <div class="cut-sheet-viewport ${zoomClass}">
  <svg class="print-sheet cut-proof ${options.trim?'':'hide-trim'} ${options.bleed?'':'hide-bleed'} ${options.zones?'':'hide-zones'} ${options.art?'':'hide-art'}" viewBox="0 0 ${p.width} ${p.height}" role="img" aria-label="Print and Cut page ${number??''}">
    <rect class="sheet-paper" width="${p.width}" height="${p.height}"/>
    ${svgRect(p.printable,'cut-printable')}${page?.side==='first'?svgRect(p.cuttable,'cut-bounds'):''}
    ${registration}${artwork}${proof}${page?.marks.map(r=>svgRect(r,'cut-mark')).join('')??''}
  </svg></div>
  <div class="cut-overlay-tools">${Object.entries({trim:'Cut lines',bleed:'Bleed',zones:'Registration zones',art:'Artwork'}).map(([key,label])=>
    `<label><input type="checkbox" data-cut-overlay="${key}" ${options[key]?'checked':''}> ${label}</label>`).join('')}</div>
  <div class="cut-preview-footer">
    <strong>${p.count} cards · ${p.sheets.length} sheets · ${p.output_pages} PDF pages</strong>
    ${pages.length>1?`<label>PDF page <select data-cut-page aria-label="Preview PDF page">${pages.map(n=>`<option value="${n}" ${n===number?'selected':''}>${n}</option>`).join('')}</select></label>`:''}
    <p>${p.capacity} per full sheet · ${p.card_width} × ${p.card_height} mm · ${p.registration_profile}
    ${page?.sheet?`· Sheet ${page.sheet}, ${page.side==='first'?'front':'back'}`:''}</p>
    <p>${p.maximum_validated?`Validated maximum: ${p.maximum_validated}. `:''}Largest trial found: ${p.maximum_trial??'none'}.
      ${!p.validation?'Prepare up to three test sheets to measure this layout.':''}
      ${p.media_handling==='matless-popout'?'Matless Letter proof · native motion requires registration and retention checks.':!p.native_geometry?'These marks are currently unsupported by native cutting.':''}</p>
    ${p.missing?.length?`<p class="error-copy">${p.missing.length} entries have no image. Generate them or enable skipping.</p>`:''}
  </div>`;
  preview.querySelector('[data-cut-page]')?.addEventListener('change',event=>renderCutPreview(form,p,preview,Number(event.target.value)));
  preview.querySelectorAll('[data-cut-overlay]').forEach(control=>control.addEventListener('change',()=>{
    options[control.dataset.cutOverlay]=control.checked;
    preview.querySelector('svg').classList.toggle('hide-'+control.dataset.cutOverlay,!control.checked);
  }));
  preview.querySelectorAll('[data-cut-preview-action]').forEach(control=>control.addEventListener('click',()=>{
    const cmd=control.dataset.cutPreviewAction;
    if(cmd==='alternative'){
      form.elements.cut_layout.value=String(p.capacity);
      form.elements.cut_layout.dispatchEvent(new Event('change',{bubbles:true}));return;
    }
    if(cmd==='expand'){
      state.expanded=!state.expanded;form.classList.toggle('cut-preview-expanded',state.expanded);
    }else state.zoom=cmd==='fit'?0:Math.max(0,Math.min(2,state.zoom+(cmd==='in'?1:-1)));
    renderCutPreview(form,p,preview,number);
    preview.querySelector(`[data-cut-preview-action="${cmd}"]`)?.focus();
  }));
  const list=form.querySelector('[data-cut-batches]');
  if(list)list.innerHTML=p.batches?.length?p.batches.map(b=>
    `<button type="button" class="button" data-action="cut-batch" data-batch="${escape(b.id)}">${escape(b.label)} · ${escape(b.id.slice(0,8))} · ${escape(b.created_at.slice(0,10))}</button>`).join(''):
    '<p>No saved production batches yet.</p>';
}

export async function openCutBatch(form,api,id,scroll=false){
  if(!form?.isConnected)return;
  const model=formState.get(form);
  clearTimeout(model.batchTimer);
  const request=Symbol();
  model.batchRequest=request;
  const batch=await api('/api/production/batch/'+id);
  if(!form.isConnected||model.batchRequest!==request)return;
  const area=form.querySelector('[data-cut-batch]');
  area.closest('details').open=true;
  const focusSheet=batch.sheets.find(s=>!['completed-operator','skipped'].includes(s.state))?.number;
  const widePopOut=batch.artworkTrial||batch.calibrationKind==='popout-wide-sheet';
  const speed2Trial=batch.popOutOrder==='top-row-speed2';
  const forceTrial={'reverse-depth4-force21':21,'reverse-depth4-force23':23,'reverse-depth4-force25':25,'reverse-depth4-force28':28}[batch.popOutOrder];
  const depth4Trial=forceTrial||batch.popOutOrder==='reverse-depth4';
  const previewUrl=batch.artworkTrial&&batch.pages[0]?.view_url||
    (batch.pages.length?batch.pages_url:batch.download_url+'?view=1');
  area.innerHTML=`<h3>${escape(batch.label)} · ${escape(id.slice(0,8))}</h3>
    ${depth4Trial?'<p>Koala 260 GSM experiment. Depth 4, cut order 7 through 1.</p>':speed2Trial?'<p>Experimental speed 2. Cut order 7 → 6 → 5 → 4 → 1 → 2 → 3.</p>':
      batch.reversePopOut?'<p>Reverse-order trial. Cards cut in order 7 through 1.</p>':''}
    <p>${focusSheet?`Sheet ${focusSheet} in progress`:'Batch ready for review'} · ${batch.sheets.length} prepared sheets
    · <a href="${escape(previewUrl)}" target="_blank" rel="noopener">${batch.artworkTrial?'Preview final artwork PDF':'Open print files'}</a></p>
    ${batch.artwork?.warnings?.map(warning=>`<p>${escape(warning)}</p>`).join('')??''}
    ${batch.artworkTrial?'<p>For an immediate stop during motion, briefly press Power on the Portrait 4. The app’s Stop button stops sending commands.</p>':''}
    <p>${batch.popOutSpecimen?'Print at Actual Size. Load the Koala Letter specimen without a mat, registration square upper left and right roller at Letter.':
      batch.matless?'Print at Actual Size. Use Sheet diagnostics to check the saved paths before hardware qualification.':'Print at Actual Size. Load the matching sheet with the square registration mark at the upper left of the mat.'}</p>
    ${batch.popOutSpecimen&&!batch.popOutBench?'<p>Authorize the unloaded cutter in Settings before running this specimen.</p>':''}
    <ol class="cut-queue">${batch.sheets.map(s=>{
      const page=(source,output,side)=>{
        if(!output)return '';
        const pdf=batch.pages.find(p=>p.number===source);
        const url=pdf?.view_url??`${batch.download_url}?view=1#page=${output}`;
        return ` <a href="${escape(url)}" target="_blank" rel="noopener">${side} PDF (${output})</a>`;
      };
      const button=(action,title)=>`<button type="button" class="button" data-action="cut-sheet"
        data-batch="${escape(id)}" data-sheet="${s.number}" data-transition="${action}" data-native-mode="${escape(s.native_mode)}" ${batch.popOutSpecimen?'data-popout="1"':''} ${widePopOut?'data-wide-popout="1"':''} ${speed2Trial?'data-popout-speed="2"':''} ${depth4Trial?'data-popout-depth="4"':''} ${forceTrial?`data-popout-force="${forceTrial}"`:''}>${title}</button>`;
      const status=s.state==='completed-operator'?'cut complete (operator confirmed)':
        labels.includes(s.state)?s.state.replaceAll('-',' '):'Unknown state';
      const productionReady=batch.nativeAvailable&&batch.nativeValidated&&!batch.calibrationKind&&!batch.requiresBladeCheck;
      const nativeReady=batch.nativeAvailable&&batch.nativeConfigured&&(batch.nativeValidated||batch.nativeBench)&&
        ['ready-to-cut','native-registered'].includes(s.state);
      return `<li><details ${s.number===focusSheet?'open':''}><summary><strong>Sheet ${s.number}</strong> · ${status}</summary>
        <div class="cut-sheet-actions">
        ${batch.directPrint&&['export-ready','reprinted'].includes(s.state)?button('print-front',s.printed_front?'Print front again':'Print front'):''}
        ${batch.directPrint&&s.back&&s.printed_front==='submitted'&&['export-ready','reprinted'].includes(s.state)?button('print-back',s.printed_back?'Print reverse again':'Print reverse'):''}
        ${s.printed_front==='submitted'?'<span>Front submitted</span>':''}${s.printed_back==='submitted'?'<span>Reverse submitted</span>':''}
        ${page(s.front,s.front_output,'Front')}${page(s.back,s.back_output,'Back')}
        ${['export-ready','reprinted'].includes(s.state)?button('printed','Confirm printed'):''}
        ${(!batch.matless||batch.popOutSpecimen)&&s.state==='printed-confirmed'?(productionReady?button('native-cut','Scan &amp; Cut'):button('loaded','Confirm loaded and oriented')):''}
        ${batch.popOutBench&&s.state==='ready-to-cut'?button('native-scan','Supervised registration only'):''}
        ${batch.popOutBench&&s.state==='native-registered'?button('native-trial',speed2Trial?'Supervised speed-2 top-row cut':batch.reversePopOut?'Supervised reverse-order cut':
          widePopOut?'Supervised Pop Out sheet cut':'Supervised single-card Pop Out cut'):''}
        ${nativeReady?((batch.nativeValidated&&!batch.calibrationKind)?(!batch.requiresBladeCheck?button('native-cut','Scan &amp; Cut'):''):
          button('native-scan','Native registration only')+(!batch.requiresBladeCheck&&batch.calibrationKind!=='registration'?button('native-trial','Native trial cut'):'')):''}
        ${nativeReady&&batch.requiresBladeCheck?'<p>Complete the AutoBlade check in Calibration Center before cutting.</p>':''}
        ${['native-registering','native-cutting'].includes(s.state)?button('native-cancel','Stop sending cutter commands'):''}
        ${s.state==='native-await-inspection'?button('native-inspect',s.native_mode==='cut'?'Confirm cut and continue':'Record measured cut')+
          button('uncertain','Mark physical result uncertain'):''}
        ${['export-ready','printed-confirmed','ready-to-cut','native-registered','skipped','inspection-required'].includes(s.state)?button('reprint','Reprint original PDF'):''}
        ${['export-ready','printed-confirmed','ready-to-cut','reprinted'].includes(s.state)?button('skip','Skip sheet'):''}
        </div>
        ${s.native_detail?`<p>${escape(s.native_detail)}</p>`:''}
        <details><summary>Sheet diagnostics</summary>
        ${s.printed_front==='submitted'?button('queue-front','Check front in Windows queue')+button('cancel-front','Cancel pending front'):''}
        ${s.printed_back==='submitted'?button('queue-back','Check reverse in Windows queue')+button('cancel-back','Cancel pending reverse'):''}
        ${s.front_output?`<a href="/api/production/paths/${escape(id)}/${s.number}">Diagnostic cut paths</a>`:''}
        ${batch.matless&&s.front_output?button('popout-preflight','Check Pop Out paths'):''}
        ${!batch.matless&&s.state==='ready-to-cut'&&!s.sim_status?.startsWith('simulated cut complete')?button('simulate','Simulate Scan &amp; Cut'):''}
        ${!batch.matless&&s.state==='ready-to-cut'?button('inspected','Record a completed physical cut')+button('uncertain','Mark physical result uncertain'):''}
        ${s.sim_status?`<p>${escape(s.sim_status)}</p>`:''}
        </details></details></li>`;
    }).join('')}</ol>`;
  if(batch.sheets.some(s=>['native-registering','native-cutting'].includes(s.state))){
    model.batchTimer=setTimeout(()=>{
      if(form.isConnected&&model.batchRequest===request)openCutBatch(form,api,id).catch(error=>{
        if(form.isConnected)area.textContent=error.message;
      });
    },1200);
  }
  if(scroll)area.scrollIntoView({block:'nearest'});
}

export async function mountCutBatch(element,api,id){
  if(!element)return;
  if(!formState.has(element))formState.set(element,{});
  element.innerHTML='<details open><summary>Cutter test queue</summary><div data-cut-batch></div></details>';
  await openCutBatch(element,api,id,true);
}

function wizardStep(form,step){
  const state=formState.get(form);
  state.step=Math.min(4,Math.max(0,step));
  form.querySelectorAll('[data-cut-step-panel]').forEach(panel=>panel.hidden=Number(panel.dataset.cutStepPanel)!==state.step);
  form.querySelector('[data-cut-step-count]').textContent=`Step ${state.step+1} of 5`;
  form.querySelector('[data-action=cut-setup-back]').hidden=state.step===0;
  form.querySelector('[data-action=cut-setup-next]').hidden=state.step===4;
}

function saveProfile(form){
  const profile=Object.fromEntries(Array.from(form.elements).filter(savable).map(el=>[el.name,el.type==='checkbox'?el.checked:el.value]));
  const name=form.elements.cut_profile_name.value.trim(),data=profiles();
  if(!name||name.length>80)throw Error('Use a profile name between 1 and 80 characters.');
  const items=data.items.filter(item=>item.name!==name);
  if(items.length>=30)throw Error('This browser can store up to 30 calibration profiles. Use an existing name to update it.');
  items.push({name,settings:profile});
  save(profilePreference,JSON.stringify({active:name,items}));renderProfileNames(form,name);
}

async function saveCurrentProfile(form,api){
  const state=formState.get(form),settings=state.preferences;
  if(!settings)return saveProfile(form);
  const select=form.querySelector('[data-cut-profiles]'),id=select.value;
  const profile={...settings.materials[id],id,name:form.elements.cut_profile_name.value.trim()};
  for(const el of Array.from(form.elements).filter(savable)){
    if(['cut_cutter','cut_firmware','cut_driver','cut_native','cut_printer','cut_printer_settings'].includes(el.name))continue;
    profile[el.name]=el.type==='checkbox'?el.checked:el.value;
  }
  const next=await api('/api/production/preferences-save',{method:'POST',body:{revision:settings.revision,profile}});
  state.preferences=next;
  select.replaceChildren(...Object.entries(next.materials).map(([key,p])=>new Option(p.name,key)));
  select.value=id;
}

export async function cutAction(form,button,{api,settings,validationUrl,refresh,toast,prepare}){
  switch(button.dataset.action){
    case 'cut-save-profile':{
      await saveCurrentProfile(form,api);
      toast('Saved material and calibration settings.');break;
    }
    case 'cut-reset':{
      const settings=formState.get(form).preferences;
      if(settings){
        form.querySelector('[data-cut-profiles]').value=settings.productionMaterial;
        applyDurableProfile(form,settings.materials[settings.productionMaterial],settings);
        form.elements.cut_layout.value=settings.capacity;
        form.elements.face_mode.value=settings.sides;
      }else{loadProfile(form,'');renderProfileNames(form,'');}
      syncCutForm(form);await refresh();break;
    }
    case 'cut-setup-back':
    case 'cut-setup-next':
      wizardStep(form,formState.get(form).step+(button.dataset.action.endsWith('next')?1:-1));break;
    case 'cut-setup-restore':{
      const state=formState.get(form);
      for(const [name,value] of Object.entries(state.beforeTrial??{}))form.elements[name].value=value;
      state.beforeTrial=null;button.hidden=true;syncCutForm(form);await refresh();break;
    }
    case 'cut-setup-trial':{
      const e=form.elements,state=formState.get(form);
      state.beforeTrial??=Object.fromEntries(['cut_layout','cut_capacity','cut_positions','cut_registration','cut_inset',
        'cut_arm','cut_stroke','cut_native_passes','page_range','face_mode','cut_sides'].map(name=>[name,e[name].value]));
      form.querySelector('[data-action=cut-setup-restore]').hidden=false;
      e.cut_layout.value='custom';e.cut_capacity.value='1';e.cut_positions.value='';
      e.cut_registration.value='manual';e.cut_inset.value='15.9';e.cut_arm.value='20';e.cut_stroke.value='.5';e.cut_native_passes.value='1';
      e.page_range.value='1';e.face_mode.value='fronts';e.cut_sides.value='fronts';
      syncCutForm(form);await refresh();break;
    }
    case 'cut-scale':
    case 'cut-duplex-test':{
      const e=form.elements,scale=button.dataset.action==='cut-scale';
      const previous={face:e.face_mode.value,pages:e.page_range.value,scale:e.cut_calibration.checked,duplex:e.cut_duplex_proof.checked};
      try{
        if(!scale)e.face_mode.value='duplex';
        e.cut_calibration.checked=scale;e.cut_duplex_proof.checked=!scale;e.page_range.value='';
        syncCutForm(form);await refresh();
        const state=formState.get(form),pages=state.request?state.plan.pages.filter(page=>page.proof):[];
        if(!pages.length)throw Error('Choose a layout before preparing the check page.');
        e.page_range.value=pages.map(page=>page.number).join(',');
        await refresh();await prepare();
      }finally{
        e.face_mode.value=previous.face;e.page_range.value=previous.pages;
        e.cut_calibration.checked=previous.scale;e.cut_duplex_proof.checked=previous.duplex;
        syncCutForm(form);await refresh({keepDownload:true});
      }
      break;
    }
    case 'cut-bench-enable':{
      const id=form.elements.cut_cutter.value;
      if(!id)throw Error('Check the cutter in step 2 before enabling supervised trials.');
      if(!window.confirm('Enable supervised cutter trials for this session? Card Studio will ask before each physical operation.'))return;
      await api('/api/production/bench',{method:'POST',body:{device:id,confirm:true}});
      form.querySelector('[data-cut-bench-status]').textContent='Supervised trials enabled for this session.';
      break;
    }
    case 'cut-devices':{
      const status=await api('/api/production/devices',{method:'POST',body:{}});
      const select=form.querySelector('[data-portrait-devices]');
      select.replaceChildren(...status.devices.map(d=>new Option(d.model+' · '+d.id.slice(0,8),d.id)));
      form.querySelector('[data-portrait-select]').hidden=!status.devices.length;
      form.querySelector('[data-action=cut-probe]').hidden=!status.devices.length;
      form.querySelector('[data-cut-device]').textContent=status.message+(status.bench?' Local bench gate is enabled.':' Physical motion is disabled.');
      form.querySelector('[data-cut-readiness]').textContent=status.devices.length?'Cutter connected · check readiness':'Cutter disconnected';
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
      if(!form.elements.cut_driver.value)form.elements.cut_driver.value='Windows USBPRINT (version unrecorded)';
      form.elements.cut_native.checked=true;
      syncCutForm(form);
      form.querySelector('[data-cut-device]').textContent=firmware+' · '+status;
      form.querySelector('[data-cut-readiness]').textContent=status==='ready'?'Cutter ready':'Cutter connected · '+status;
      await refresh();break;
    }
    case 'cut-validate':{
      const e=form.elements;
      const evidence={physical:e.cut_physical.checked,without_tape:e.cut_physical.checked,trials:e.cut_trials.value,
        trim_error:e.cut_trim_error.value,alignment_error:e.cut_alignment_error.value,notes:e.cut_notes.value};
      await api(validationUrl,{method:'POST',body:{...settings,evidence,signature:formState.get(form).signature}});
      e.cut_physical.checked=false;
      await saveCurrentProfile(form,api);toast('Recorded physical validation and saved your profile.');await refresh();break;
    }
    case 'cut-batch':await openCutBatch(form,api,button.dataset.batch,true);break;
    case 'cut-sheet':{
      const {batch,sheet,transition:action}=button.dataset;
      if(action==='popout-preflight'){
        const {paths}=await api(`/api/production/popout-preflight/${batch}/${sheet}`,{method:'POST',body:{}});
        toast(`${paths} saved ${paths===1?'path fits':'paths fit'} the captured nominal envelope. Registration and retention still require bench verification.`);
        break;
      }
      if(/^(queue|cancel)-(front|back)$/.test(action)){
        const [command,side]=action.split('-'),cancel=command==='cancel';
        if(cancel&&!window.confirm('Cancel only this saved job if it is still in the Windows queue?'))return;
        const result=await api(`/api/production/print-status/${batch}/${sheet}`,{method:'POST',body:{confirm:true,side,cancel}});
        toast(result.detail);await openCutBatch(form,api,batch);break;
      }
      if(action.startsWith('print-')){
        const side=action.slice(6);
        const instruction=side==='front'?'Confirm the printer is loaded with the correct paper.':'Reload the printed front using the saved flip edge.';
        if(!window.confirm(instruction))return;
        const url=`/api/production/print/${batch}/${sheet}`,body={side,confirm:true};
        try{await api(url,{method:'POST',body});}
        catch(error){
          if(!error.message.includes('previous print attempt')||!window.confirm(error.message+' Print the same page again?'))throw error;
          await api(url,{method:'POST',body:{...body,confirmRetry:true}});
        }
        await openCutBatch(form,api,batch);break;
      }
      if(action.startsWith('native-')){
        let route='native',body={confirm:true};
        if(action==='native-cancel'){
          route=action;
          if(!window.confirm('Stop sending commands? The cutter may finish queued movement. Use the machine controls if it must stop.'))return;
        }else if(action==='native-inspect'){
          route=action;
          if(button.dataset.popout==='1'){
            if(!window.confirm('Confirm motion stopped and you physically inspected the specimen.'))return;
            const wide=button.dataset.widePopout==='1';
            for(const [field,label] of [['width',wide?'Width furthest from 63 mm across all cards':'Measured card width'],
              ['height',wide?'Height furthest from 88 mm across all cards':'Measured card height'],['trimError','Largest absolute trim error']]){
              const value=window.prompt(label+' in mm');if(!value?.trim())return;
              body[field]=Number(value);
            }
            const flags=window.prompt('Enter four yes/no answers separated by commas.\n1. Retained during motion\n2. Complete clean cut\n3. Released cleanly\n4. Safe feed and cutting channel');
            if(!flags)return;
            const observations=flags.toLowerCase().split(',').map(value=>value.trim());
            if(observations.length!==4||observations.some(value=>!['yes','no'].includes(value)))throw Error('Enter four explicit yes/no observations.');
            for(const [index,key] of ['retained','throughCut','releasedCleanly','safeFeed'].entries())body[key]=observations[index]==='yes';
            body.notes=window.prompt('Observations, including rounded corners and the cutting channel')??'';
          }else if(button.dataset.nativeMode==='cut'){
            if(!window.confirm('Confirm you inspected this sheet and all cuts are complete.'))return;
          }else{
            const error=window.prompt('Measure the largest absolute trim error in mm. Enter a value from 0 to 0.25 only if every cut is complete.');
            if(!error?.trim())return;
            const notes=window.prompt('Record measured dimensions and any alignment observations.');
            if(!notes?.trim())return;
            body={...body,trimError:Number(error),notes};
          }
        }else{
          body.mode=action.slice(7);
          const instruction=body.mode==='scan'?'Remove the blade before the first registration-only bench check.':
            'Verify the fitted blade and saved tool settings. If this saved sheet uses manual depth, confirm you set it on the blade.';
          const popOut=button.dataset.popout==='1';
          const setup=popOut?(body.mode==='scan'?'Registration only. No cut is sent.':
            `Fit the AutoBlade in slot 1. The cutter will re-scan and use depth ${button.dataset.popoutDepth==='4'?4:5}, force ${button.dataset.popoutForce??20}, speed ${button.dataset.popoutSpeed==='2'?2:3} and one pass.`) :instruction;
          if(!window.confirm(`Confirm sheet ${sheet} from batch ${batch.slice(0,8)} is loaded ${popOut?'without a mat, with its black square upper left and the right pinch roller at Letter':'and oriented on the mat'}. Clear the travel area. ${setup}`))return;
          if(button.dataset.widePopout==='1'&&body.mode==='trial'){
            if(!window.confirm('Confirm the card positions clear both pinch rollers and remain within the cutting channel. Check the sheet is flat and has a clear feed path at the front and rear.'))return;
            body.wideClearance=true;
          }
          body.matlessSetup=popOut;
          body.manualDepth=body.mode!=='scan';
          body.loadAndCut=body.mode==='cut';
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
