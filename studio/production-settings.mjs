import {createHash,randomUUID} from 'node:crypto';
import {isDeviceId} from './portrait4.mjs';
import {MATLESS_POP_OUT} from './cut-media.mjs';

const key='production_preferences';
const material=(name,depth,force,quality,color)=>({
  name,cut_material:name,cut_paper:'Letter',cut_mat:'Portrait 8.5 × 12 inches',cut_tool:'AutoBlade',
  cut_native_depth:String(depth),cut_native_force:String(force),cut_native_speed:'3',cut_native_passes:'1',
  driverQuality:quality,color,media:color==='color'?'Glossy cardstock':'Plain paper',bidirectional:false,bladeMode:'auto'
});
const factory=()=>({
  version:1,revision:0,productionMode:'standard',capacity:'auto',sides:'fronts',units:'mm',
  queue:'',printerDriver:'',printerConfirmed:false,cutter:null,
  materialMigration:1,artworkBleed:{},productionMaterial:'koala-260',calibrationMaterial:'plain-paper',imported:false,
  materials:{
    'koala-glossy':material('Koala double-sided glossy inkjet cardstock',5,20,'high','color'),
    'koala-260':{
      ...material('Koala 260 GSM - Single-sided glossy',5,12,'high','color'),
      cut_media_handling:MATLESS_POP_OUT,cut_mat:'No cutting mat',cut_native_speed:'4'
    },
    'koala-matless':{
      ...material('Koala double-sided glossy inkjet cardstock',5,20,'high','color'),
      name:'Koala 300 GSM - Double-sided glossy',cut_media_handling:MATLESS_POP_OUT,cut_mat:'No cutting mat'
    },
    'plain-paper':material('Ordinary printer paper',2,10,'standard','grayscale')
  }
});
const enumOf=(value,options,fallback)=>options.includes(value)?value:fallback;
const label=(v,max=240)=>typeof v==='string'&&!/[\x00-\x1f]/.test(v)?v.trim().slice(0,max):'';
const number=(v,lo,hi)=>{
  if(typeof v!=='number'&&(typeof v!=='string'||!v.trim()))return undefined;
  const x=Number(v);return x>=lo&&x<=hi?String(x):undefined;
};
const choices={
  cut_media_handling:['mat',MATLESS_POP_OUT],
  cut_paper:['Letter','A4'],cut_preset:['authentic','traditional','custom'],cut_registration:['auto','manual'],
  cut_orientation:['mixed','upright','rotated'],duplex_edge:['long','short'],driverQuality:['standard','high'],
  color:['color','grayscale'],bladeMode:['auto','manual']
};
const bounds={
  cut_width:[20,150],cut_height:[20,200],cut_radius:[0,75],cut_gap:[0,30],cut_bleed:[0,5],
  cut_duplex_x:[-3,3],cut_duplex_y:[-3,3],cut_inset:[10,20],cut_arm:[10,20],cut_stroke:[.5,1],
  cut_native_force:[1,20],cut_native_speed:[1,10],cut_native_passes:[1,2],cut_native_depth:[1,10],thickness:[.01,2],
  ...Object.fromEntries(['left','right','top','bottom'].map(x=>['cut_margin_'+x,[3,30]]))
};
const fields=['name','cut_material','cut_sku','cut_printer','cut_printer_settings','cut_cutter','cut_firmware','cut_driver',
  'cut_mat','cut_tool','cut_tool_settings','cut_calibration_ref','media'];
const bools=['bidirectional','cut_landscape','cut_native'];
const cleanProfile=(input,fallback={})=>{
  const result={...fallback};
  for(const field of fields)if(Object.hasOwn(input,field))result[field]=label(input[field],field==='name'?80:240);
  for(const [field,values] of Object.entries(choices))if(values.includes(input[field]))result[field]=input[field];
  for(const [field,[min,max]] of Object.entries(bounds)){
    const item=number(input[field],min,max);
    if(item!==undefined&&(!field.startsWith('cut_native_')||Number.isInteger(Number(item))))result[field]=item;
  }
  for(const field of bools)if(typeof input[field]==='boolean')result[field]=input[field];
  if(/^[a-f0-9]{64}$/.test(input.driverPreset??''))result.driverPreset=input.driverPreset;
  return result;
};
const validCutter=value=>value&&isDeviceId(value.id)&&label(value.firmware,72)
  ?{id:value.id,firmware:label(value.firmware,72),bladeChecked:value.bladeChecked===true}:null;

export class ProductionSettings{
  constructor(store){this.store=store;}
  read(){
    const base=factory(),row=this.store.get('SELECT value FROM settings WHERE key=?',key);
    if(!row)return base;
    let data;
    try{data=JSON.parse(row.value);}catch{return {...base,unreadable:true};}
    if(data?.version!==1||!Number.isSafeInteger(data.revision)||data.revision<1)return {...base,unreadable:true};
    for(const [id,profile] of Object.entries(data.materials??{}).slice(0,50)){
      if(!/^[a-z0-9-]{1,45}$/.test(id)||!label(profile?.name,80))continue;
      Object.defineProperty(base.materials,id,{value:cleanProfile(profile,base.materials[id]),enumerable:true,writable:true});
    }
    const upgraded=data.materialMigration===1;
    base.materials['koala-260'].cut_native_speed='4';
    base.materials['koala-matless'].name='Koala 300 GSM - Double-sided glossy';
    const selected={...base,revision:data.revision,productionMode:enumOf(data.productionMode,['standard','cut'],'standard'),
      capacity:enumOf(data.capacity,['auto','6','7','8','9','custom'],'auto'),
      sides:enumOf(data.sides,['fronts','duplex'],'fronts'),units:enumOf(data.units,['mm','in'],'mm'),
      queue:label(data.queue),printerDriver:label(data.printerDriver),printerConfirmed:data.printerConfirmed===true,
      cutter:validCutter(data.cutter),imported:data.imported===true,
      artworkBleed:upgraded?(data.artworkBleed??{}):{},
      productionMaterial:upgraded&&Object.hasOwn(base.materials,data.productionMaterial)?data.productionMaterial:base.productionMaterial,
      calibrationMaterial:Object.hasOwn(base.materials,data.calibrationMaterial)?data.calibrationMaterial:base.calibrationMaterial};
    return upgraded?selected:this.write(selected,selected);
  }
  write(edited,current=this.read()){
    if(current.unreadable)throw Error('Saved production settings could not be read. Restore the library backup before changing these settings.');
    const data={...edited,revision:current.revision+1,version:1};
    this.store.run('INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value',key,JSON.stringify(data));
    return data;
  }
  update(request){
    const current=this.read(),next={...current};
    if(request.revision!==current.revision)throw Error('Production settings changed. Reopen Settings and try again.');
    for(const [field,values] of Object.entries({productionMode:['standard','cut'],capacity:['auto','6','7','8','9','custom'],
      sides:['fronts','duplex'],units:['mm','in']})){
      if(values.includes(request[field]))next[field]=request[field];
    }
    for(const field of ['productionMaterial','calibrationMaterial'])if(Object.hasOwn(next.materials,request[field]))next[field]=request[field];
    if(Object.hasOwn(request,'artworkBleed')){
      const material=request.artworkBleedMaterial;
      const bleed=request.artworkBleed;
      if(!['koala-260','koala-matless'].includes(material)||
        (bleed!==null&&(!Number.isFinite(bleed)||bleed<0||bleed>3||Math.round(bleed*10)!==bleed*10)))
        throw Error('Choose 0 to 3 mm of artwork bleed in 0.1 mm increments.');
      next.artworkBleed={...next.artworkBleed};
      if(bleed===null)delete next.artworkBleed[material];
      else next.artworkBleed[material]=bleed;
    }
    if(request.profile&&typeof request.profile==='object'){
      const selection=Object.hasOwn(next.materials,request.profile.id)?request.profile.id:randomUUID();
      if(!Object.hasOwn(next.materials,selection)&&Object.keys(next.materials).length>=50)throw Error('The library supports up to 50 material profiles.');
      const {driverPreset,...edited}=request.profile;
      const material=cleanProfile(edited,next.materials[selection]);
      if(!material.name)throw Error('Enter a material profile name.');
      if(material.cut_media_handling===MATLESS_POP_OUT&&material.cut_paper&&material.cut_paper!=='Letter')
        throw Error('Matless Pop Out proofs currently require US Letter paper.');
      if(request.profile.copy===true){
        if(Object.keys(next.materials).length>=50)throw Error('The library supports up to 50 material profiles.');
        next.materials[randomUUID()]=material;
      }else next.materials[selection]=material;
    }
    return this.write(next,current);
  }
  setPrinter(queue,confirm=false){
    const current=this.read();
    return this.write({...current,queue:label(queue.name),printerDriver:label(queue.driver),printerConfirmed:confirm},current);
  }
  saveDriverPreset(id,queue,data){
    const current=this.read();
    if(!Object.hasOwn(current.materials,id)||queue.name!==current.queue||queue.driver!==current.printerDriver)
      throw Error('Choose a saved material and matching printer before capturing driver settings.');
    if(typeof data!=='string'||data.length<120||data.length>175000||!/^[a-zA-Z0-9+/]+={0,2}$/.test(data))
      throw Error('Windows returned invalid printer settings.');
    const digest=createHash('sha256').update(JSON.stringify([queue.name,queue.driver,data])).digest('hex');
    this.store.run('INSERT OR IGNORE INTO settings(key,value) VALUES(?,?)','driver_preset_'+digest,JSON.stringify({queue,data}));
    current.materials[id].driverPreset=digest;
    return this.write(current);
  }
  driverPreset(digest,queue){
    if(!/^[a-f0-9]{64}$/.test(digest??''))return null;
    const record=this.store.get('SELECT value FROM settings WHERE key=?','driver_preset_'+digest);
    if(!record)throw Error('The saved driver profile is unavailable. Capture it again in Settings.');
    const preset=JSON.parse(record.value);
    if(preset.queue.name!==queue.name||preset.queue.driver!==queue.driver)
      throw Error('The saved driver profile belongs to a different printer.');
    return preset.data;
  }
  trust(probe){
    const current=this.read(),previous=current.cutter;
    const cutter=validCutter({id:probe.device,firmware:probe.firmware,
      bladeChecked:previous?.id===probe.device&&previous?.firmware===probe.firmware&&previous.bladeChecked});
    if(!cutter)throw Error('Check an actual Portrait 4 before authorizing it.');
    return this.write({...current,cutter},current);
  }
  checkedBlade(probe){
    const current=this.read(),cutter=current.cutter;
    if(cutter?.id!==probe.device||cutter?.firmware!==probe.firmware)throw Error('The authorized cutter changed.');
    return this.write({...current,cutter:{...cutter,bladeChecked:true}},current);
  }
  migrate(request){
    const current=this.read();
    if(current.imported)return current;
    const next={...current,imported:true};
    if(!current.revision)next.productionMode=enumOf(request.mode,['standard','cut'],'standard');
    for(const entry of (Array.isArray(request.profiles)?request.profiles:[]).slice(0,30)){
      const name=label(entry?.name,80);
      if(!name||!entry.settings||Object.values(next.materials).some(profile=>profile.name===name))continue;
      const id=randomUUID();
      next.materials[id]=cleanProfile({...entry.settings,name});
    }
    return this.write(next,current);
  }
}
