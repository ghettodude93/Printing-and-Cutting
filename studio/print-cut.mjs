import {createHash} from 'node:crypto';
import {printCount,printPageRange} from './printing.mjs';
import {PORTRAIT_PROTOCOL,isDeviceId,nativeTool} from './portrait4.mjs';
import {CUT_PAPERS as PAPERS,REGISTRATION_PROFILES,portraitRegistration} from './cut-registration.mjs';
import {MATLESS_POP_OUT,MATLESS_LETTER_PROOF,MATLESS_PROTOCOL_PENDING,isMatless} from './cut-media.mjs';
import {SPEED4_TRIAL_ORDER,CARD_TWO_LEFT8_ORDER,FINAL_THREE_BRIDGE7_ORDER,FINAL_THREE_BRIDGE6_ORDER,FINAL_THREE_BRIDGE55_ORDER,FINAL_THREE_BRIDGE5_ORDER,KOALA_260_ORDER,POP_OUT_PROFILE,WIDE_POP_OUT_PROFILE,widePopOutProfile,compilePopOutPaths} from './portrait4-popout.mjs';

export const SCHEMA = 1;
export const PRESETS = Object.freeze({authentic:[63,88,2.5],traditional:[63.5,88.9,3]});
const MAX_SLOTS = Math.floor(Math.max(...Object.values(PAPERS).map(([w,h])=>w*h))/(20*20));
const round = value => Math.round(value * 100) / 100;
const order = (a,b) => a.y-b.y || a.x-b.x || a.rotation-b.rotation;
const rect = (x,y,w,h) => ({x:round(x),y:round(y),w:round(w),h:round(h)});
const right = r => round(r.x+r.w);
const bottom = r => round(r.y+r.h);
const overlaps = (a,b) => a.x<right(b) && b.x<right(a) && a.y<bottom(b) && b.y<bottom(a);
const inside = (r,b) => r.x>=b.x && r.y>=b.y && right(r)<=right(b) && bottom(r)<=bottom(b);
const grow = (r,g) => rect(r.x-g,r.y-g,r.w+2*g,r.h+2*g);
const choice = (value,choices,label) => {
  if(!choices.includes(value))throw Error('Choose a supported '+label+'.');
  return value;
};
const number = (value,min,max,label) => {
  if(typeof value==='string' && value.trim())value=Number(value);
  if(!Number.isFinite(value)||value<min||value>max)throw Error(`${label} must be between ${min} and ${max}.`);
  return round(value);
};
const text = (value,label) => {
  if(typeof value!=='string'||value.length>240||/[\u0000-\u001f]/.test(value))throw Error('Enter a valid '+label+'.');
  return value.trim();
};
export const fingerprint = value => createHash('sha256').update(JSON.stringify(value,(_,item)=>
  item && typeof item==='object' && !Array.isArray(item)
    ?Object.fromEntries(Object.keys(item).sort().map(key=>[key,item[key]])):item)).digest('hex');

function settingsOf(s){
  const paper=choice(s.paper??'Letter',Object.keys(PAPERS),'Print & Cut paper size');
  const media=choice(s.cut_media_handling??'mat',['mat',MATLESS_POP_OUT],'cutting media handling');
  if(media===MATLESS_POP_OUT&&paper!==MATLESS_LETTER_PROOF.paper)throw Error('Matless Pop Out proofs currently require US Letter paper.');
  const preset=choice(s.cut_preset??'authentic',['authentic','traditional','custom'],'card preset');
  const [cw,ch,r]=PRESETS[preset]??PRESETS.authentic;
  const card_width=preset==='custom'?number(s.cut_width??cw,20,150,'Trim width'):cw;
  const card_height=preset==='custom'?number(s.cut_height??ch,20,200,'Trim height'):ch;
  const radius=number(s.cut_radius??r,0,Math.floor(Math.min(card_width,card_height)*50)/100,'Corner radius');
  const landscape=s.cut_landscape===true, bleed=number(s.cut_bleed??0.5,0,5,'Bleed');
  const gap=number(s.cut_gap??1,0,30,'Empty gap');
  const inset=number(s.cut_inset??15.9,10,20,'Trial registration inset');
  const arm=number(s.cut_arm??20,10,20,'Trial mark arm length');
  const stroke=number(s.cut_stroke??.5,.5,1,'Trial mark thickness');
  const margin=number(s.cut_margin??3,3,30,'Printer edge margin');
  const edge_margins=Object.fromEntries(['left','top','right','bottom'].map(edge=>[
    edge,number(s['cut_margin_'+edge]??margin,3,30,'Printer '+edge+' margin')]));
  const orientation=choice(s.cut_orientation??'mixed',['mixed','upright','rotated'],'card orientation');
  const face_mode=choice(s.face_mode??'fronts',['fronts','backs','separate','duplex'],'face mode');
  const duplex_edge=choice(s.duplex_edge??'long',['long','short'],'duplex edge');
  const duplex_x=face_mode==='duplex'?number(s.cut_duplex_x??0,-3,3,'Back X correction'):0;
  const duplex_y=face_mode==='duplex'?number(s.cut_duplex_y??0,-3,3,'Back Y correction'):0;
  const quality=choice(s.quality??'full',['full','compact','600','1200'],'print quality');
  const profile=Object.fromEntries([
    ['material',s.cut_material??'Koala double-sided glossy inkjet cardstock'],
    ['sku',s.cut_sku??''],['printer',s.cut_printer??'Epson ET-2900'],
    ['printer_settings',s.cut_printer_settings??''],['cutter',s.cut_cutter??''],
    ['firmware',s.cut_firmware??''],['driver',s.cut_driver??''],['mat',s.cut_mat??''],
    ['tool',s.cut_tool??''],['tool_settings',s.cut_tool_settings??''],['calibration',s.cut_calibration_ref??''],
  ].map(([key,value])=>[key,text(value,key)]));
  const config={paper,landscape,card_width,card_height,radius,bleed,gap,inset,arm,stroke,edge_margins,orientation,
    face_mode,duplex_edge,duplex_x,duplex_y,quality,profile};
  // Existing mat jobs and physical validation rely on unchanged fingerprints.
  if(media===MATLESS_POP_OUT)config.media_handling=media;
  if(s.cut_native===true){
    if(!isDeviceId(profile.cutter)||!profile.firmware)throw Error('Probe the Portrait 4 first to record its USB identity and firmware.');
    config.native={protocol:PORTRAIT_PROTOCOL,...nativeTool({force:Number(s.cut_native_force??10),
      speed:Number(s.cut_native_speed??4),passes:Number(s.cut_native_passes??1),
      ...(s.cut_native_depth!==undefined?{depth:Number(s.cut_native_depth)}:{})})};
  }
  return config;
}

function specimenMarks(profile=POP_OUT_PROFILE){
  const {left,top,right:far,bottom:feed,square,arm,stroke}=profile.marks,half=stroke/2;
  return [rect(left,top,square,square),rect(far-arm+half,top-half,arm,stroke),
    rect(far-half,top-half,stroke,arm),rect(left-half,feed-arm+half,stroke,arm),rect(left-half,feed-half,arm,stroke)];
}

function sheetGeometry(config){
  const proof=isMatless(config)?MATLESS_LETTER_PROOF:null;
  const [mw,mh]=proof?[proof.width,proof.height]:PAPERS[config.paper],{inset:i,landscape,edge_margins:m}=config;
  const [width,height]=landscape?[mh,mw]:[mw,mh];
  // Physical mat is portrait. PDF landscape is a clockwise rotation of the mat.
  const toPage=r=>landscape?rect(mh-bottom(r),r.x,r.h,r.w):r;
  const toMat=r=>landscape?rect(r.y,mh-right(r),r.h,r.w):r;
  const printable=rect(m.left,m.top,width-m.left-m.right,height-m.top-m.bottom);
  if(config.pop_out_specimen||config.pop_out_wide){
    const profile=config.pop_out_wide?WIDE_POP_OUT_PROFILE:POP_OUT_PROFILE;
    const {left,top,right:far,bottom:feed,square,arm,stroke}=profile.marks,pad=4;
    const marks=specimenMarks(profile);
    if(marks.some(mark=>!inside(mark,printable)))throw Error('The captured-profile specimen marks exceed the saved printer margins.');
    return {width,height,printable,cuttable:grow(rect(left,top,far-left,feed-top),-(profile.edgeGuard??0)),marks,
      exclusions:[rect(left,top,arm,arm),rect(far-arm,top,arm,arm),rect(left,feed-arm,arm,arm)].map(zone=>grow(zone,pad)),
      toMat,proof,registration:{id:profile.id,left,top,square,arm,stroke,clearance:pad,
        sheet_width:mw,sheet_height:mh,span_x:round(far-left),span_y:round(feed-top),page_to_sheet:[1,0,0,1,0,0],side:'first'}};
  }
  const {left:reserveLeft,right:reserveRight,leading,trailing}=proof?.reserve??{left:0,right:0,leading:0,trailing:0};
  const x=Math.max(i,reserveLeft),y=Math.max(i,leading);
  const cuttable=toPage(rect(x,y,mw-x-Math.max(i,reserveRight),mh-y-Math.max(i,trailing)));
  // Sangala Type 2 reference pattern. Local exclusion envelopes are conservative
  // trial geometry and must be verified independently on each printer and mat.
  const {arm,stroke}=config,square=5,pad=4;
  const marks=[
    rect(i,i,square,square),rect(mw-i-arm,i,arm,stroke),rect(mw-i-stroke,i,stroke,arm),
    rect(i,mh-i-stroke,arm,stroke),rect(i,mh-i-arm,stroke,arm)
  ].map(toPage);
  const exclusions=[rect(i,i,arm,arm),rect(mw-i-arm,i,arm,arm),rect(i,mh-i-arm,arm,arm)]
    .map(r=>toPage(grow(r,pad)));
  if(marks.some(mark=>!inside(mark,printable)))throw Error('Registration marks are outside the entered printer margins. Increase the mark inset or measure the actual margins.');
  return {width,height,printable,cuttable,marks,exclusions,toMat,proof,
    registration:{id:'type-2-sangala-trial-v1',inset:i,arm,stroke,square,clearance:pad,
      ...(proof?{id:'type-2-matless-letter-proof-v1',sheet_width:mw,sheet_height:mh,
        page_to_sheet:landscape?[0,-1,1,0,0,mh]:[1,0,0,1,0,0]}:{
        mat_width:mw,mat_height:mh,page_to_mat:landscape?[0,-1,1,0,0,mh]:[1,0,0,1,0,0]}),
      side:'first',span_x:round(mw-2*i),span_y:round(mh-2*i)}};
}

function backOf(r,c,g){
  const flipX=(g.height>=g.width)===(c.duplex_edge==='long');
  return rect((flipX?g.width-right(r):r.x)+c.duplex_x,(flipX?r.y:g.height-bottom(r))+c.duplex_y,r.w,r.h);
}

function validSlot(bleed,c,g){
  const trim=grow(bleed,-c.bleed);
  return inside(bleed,g.printable)&&inside(trim,g.cuttable)
    && !g.exclusions.some(zone=>overlaps(bleed,zone))
    && (c.face_mode!=='duplex'||inside(backOf(bleed,c,g),g.printable));
}

function placementLayout(items,c,g){
  if(!Array.isArray(items)||!items.length||items.length>MAX_SLOTS)throw Error(`Use 1–${MAX_SLOTS} custom placements.`);
  const placed=[];
  for(const item of items){
    if(!item||typeof item!=='object')throw Error('Enter an X, Y and rotation for every custom placement.');
    const rotation=choice(item.rotation,c.orientation==='mixed'?[0,90]:c.orientation==='upright'?[0]:[90],'custom rotation');
    const [w,h]=rotation===90?[c.card_height,c.card_width]:[c.card_width,c.card_height];
    const x=number(item.x,0,g.width,'Custom trim X'),y=number(item.y,0,g.height,'Custom trim Y');
    const bleed={...grow(rect(x,y,w,h),c.bleed),rotation};
    if(!validSlot(bleed,c,g))throw Error(`Custom placement ${placed.length+1} conflicts with a margin, registration exclusion or mat boundary.`);
    if(placed.some(previous=>round(Math.max(bleed.x-right(previous),previous.x-right(bleed),
      bleed.y-bottom(previous),previous.y-bottom(bleed)))<c.gap))throw Error('Custom placements overlap or violate the empty gap.');
    placed.push(bleed);
  }
  return {slots:placed.sort(order),score:round(clearance(placed,g,c))};
}

function clearance(slots,g,c){
  return Math.min(...slots.map(r=>Math.min(
    r.x-g.printable.x,r.y-g.printable.y,right(g.printable)-right(r),bottom(g.printable)-bottom(r),
    ...g.exclusions.map(z=>Math.hypot(Math.max(z.x-right(r),r.x-right(z),0),Math.max(z.y-bottom(r),r.y-bottom(z),0))),
    ...(c.face_mode==='duplex'?[backOf(r,c,g).x-g.printable.x,backOf(r,c,g).y-g.printable.y,
      right(g.printable)-right(backOf(r,c,g)),bottom(g.printable)-bottom(backOf(r,c,g))]:[]))));
}

// Bounded shelf enumeration on both axes. Anchors include the centre, physical
// limits, and exclusion edges so a blocked slot need not discard an entire row.
function candidates(c,g,optimize=false){
  const bounds=rect(Math.max(g.printable.x,g.cuttable.x-c.bleed),Math.max(g.printable.y,g.cuttable.y-c.bleed),
    Math.min(right(g.printable),right(g.cuttable)+c.bleed)-Math.max(g.printable.x,g.cuttable.x-c.bleed),
    Math.min(bottom(g.printable),bottom(g.cuttable)+c.bleed)-Math.max(g.printable.y,g.cuttable.y-c.bleed));
  const rotations=c.orientation==='mixed'?[0,90]:c.orientation==='upright'?[0]:[90];
  const best=new Map();
  const scores=new Map();
  function scoreFor(r){
    const key=`${r.x},${r.y},${r.w},${r.h}`;
    if(!scores.has(key))scores.set(key,round(clearance([r],g,c)));
    return scores.get(key);
  }
  function remember(slots){
    const ranked=slots.map(r=>({r,score:scoreFor(r)})).sort((a,b)=>b.score-a.score||order(a.r,b.r));
    for(let n=1;n<=ranked.length;n++){
      const {score}=ranked[n-1];
      const picked=ranked.slice(0,n).map(item=>item.r).sort(order);
      const rotations=new Set(picked.map(r=>r.rotation)).size;
      const alignment=new Set(picked.map(r=>r.x)).size+new Set(picked.map(r=>r.y)).size;
      const rank=optimize?score-(rotations-1)*4-alignment*.45:score;
      if(!best.has(n)||rank>best.get(n).rank)best.set(n,{slots:picked,score,rank});
    }
  }
  for(const transpose of [false,true]){
    const box=transpose?rect(bounds.y,bounds.x,bounds.h,bounds.w):bounds;
    const zones=transpose?g.exclusions.map(z=>rect(z.y,z.x,z.h,z.w)):g.exclusions;
    const sizes=rotations.map(rotation=>{
      const swapped=(rotation===90)!==transpose;
      return {rotation,w:round((swapped?c.card_height:c.card_width)+2*c.bleed),
        h:round((swapped?c.card_width:c.card_height)+2*c.bleed)};
    });
    // Total thickness depends on counts, while ordering affects which rows
    // encounter corner exclusions. Try the two grouped orders and alternating rows.
    const maxRows=Math.floor((box.h+c.gap)/(Math.min(...sizes.map(s=>s.h))+c.gap));
    const sequences=[];
    for(let count=1;count<=maxRows;count++){
      for(let split=0;split<=(sizes.length===1?0:count);split++){
        const rows=Array.from({length:count},(_,i)=>sizes[i<split?1:0]);
        sequences.push(rows);
        if(split&&split<count){
          sequences.push([...rows].reverse(),Array.from({length:count},(_,j)=>sizes[
            Math.floor((j+1)*split/count)-Math.floor(j*split/count)]));
        }
      }
    }
    for(const rows of sequences){
      const span=round(rows.reduce((n,s)=>n+s.h,0)+(rows.length-1)*c.gap);
      if(span>box.h)continue;
      const yStarts=new Set([box.y,round(box.y+(box.h-span)/2),round(bottom(box)-span)]);
      let offset=0;
      for(const row of rows){
        for(const z of zones){
          yStarts.add(round(bottom(z)-offset));
          yStarts.add(round(z.y-offset-row.h));
        }
        offset+=row.h+c.gap;
      }
      for(const start of yStarts){
        if(start<box.y||round(start+span)>bottom(box))continue;
        const placed=[];
        let y=start;
        for(const {rotation,w,h} of rows){
          const columns=Math.floor(round(box.w+c.gap)/round(w+c.gap)+1e-9);
          const rowSpan=round(columns*w+(columns-1)*c.gap);
          const starts=new Set([box.x,round(box.x+(box.w-rowSpan)/2),round(right(box)-rowSpan)]);
          for(const z of zones){
            starts.add(right(z));
            starts.add(round(z.x-w));
          }
          if(optimize){
            for(let used=1;used<columns;used++){
              const span=round(used*w+(used-1)*c.gap);
              starts.add(round(box.x+(box.w-span)/2));
              starts.add(round(right(box)-span));
            }
          }
          let chosen=[],score=-Infinity;
          for(const x of starts){
            const slots=[];
            for(let index=-columns;index<=columns;index++){
              const trial=rect(x+index*(w+c.gap),y,w,h);
              if(!inside(trial,box))continue;
              const r=transpose?rect(trial.y,trial.x,trial.h,trial.w):trial;
              if(validSlot(r,c,g))slots.push({...r,rotation});
            }
            if(!slots.length)continue;
            const s=Math.min(...slots.map(scoreFor));
            if(slots.length>chosen.length||slots.length===chosen.length&&s>score){chosen=slots;score=s;}
          }
          placed.push(...chosen);
          y=round(y+h+c.gap);
        }
        if(placed.length)remember(placed);
      }
    }
  }
  if(optimize)for(const rotation of rotations){
    const w=round((rotation?c.card_height:c.card_width)+2*c.bleed);
    const h=round((rotation?c.card_width:c.card_height)+2*c.bleed);
    const maxX=Math.floor(round(bounds.w+c.gap)/round(w+c.gap)+1e-9);
    const maxY=Math.floor(round(bounds.h+c.gap)/round(h+c.gap)+1e-9);
    for(let nx=1;nx<=Math.min(9,maxX);nx++)for(let ny=1;ny<=Math.min(9,maxY);ny++){
      if(nx*ny>9)continue;
      const spanX=nx*w+(nx-1)*c.gap,spanY=ny*h+(ny-1)*c.gap;
      const anchors=(start,size,span)=>[start,round(start+(size-span)/2),round(start+size-span)];
      for(const x of anchors(bounds.x,bounds.w,spanX))for(const y of anchors(bounds.y,bounds.h,spanY)){
        const slots=[];
        for(let row=0;row<ny;row++)for(let col=0;col<nx;col++){
          const slot={...rect(x+col*(w+c.gap),y+row*(h+c.gap),w,h),rotation};
          if(validSlot(slot,c,g))slots.push(slot);
        }
        remember(slots);
      }
    }
  }
  // Extend the shelf search with a bounded corner frontier. Adjacent cards
  // can have independent top and left edges. The bound keeps preview work stable.
  if(optimize&&best.size>=5&&best.size<9&&rotations.length>1){
    const dimensions=rotations.map(rotation=>({rotation,w:round((rotation?c.card_height:c.card_width)+2*c.bleed),
      h:round((rotation?c.card_width:c.card_height)+2*c.bleed)}));
    const separated=(a,b)=>round(Math.max(a.x-right(b),b.x-right(a),a.y-bottom(b),b.y-bottom(a)))>=c.gap;
    let frontier=[[]];
    for(let depth=0;frontier.length&&depth<9;depth++){
      const next=new Map();
      for(const state of frontier)for(const size of dimensions){
        const xs=new Set([bounds.x,round(right(bounds)-size.w),round(bounds.x+(bounds.w-size.w)/2)]);
        const ys=new Set([bounds.y,round(bottom(bounds)-size.h),round(bounds.y+(bounds.h-size.h)/2)]);
        for(const r of [...g.exclusions,...state]){
          const gap=state.includes(r)?c.gap:0;
          xs.add(round(right(r)+gap));xs.add(round(r.x-size.w-gap));
          ys.add(round(bottom(r)+gap));ys.add(round(r.y-size.h-gap));
        }
        for(const x of xs)for(const y of ys){
          const slot={...rect(x,y,size.w,size.h),rotation:size.rotation};
          if(!inside(slot,bounds)||!validSlot(slot,c,g)||!state.every(r=>separated(r,slot)))continue;
          const slots=[...state,slot].sort(order);
          const key=slots.map(r=>[r.x,r.y,r.rotation].join(',')).join(';');
          if(!next.has(key))next.set(key,{slots,score:Math.min(...slots.map(scoreFor))});
        }
      }
      frontier=[...next.values()].sort((a,b)=>b.score-a.score).slice(0,20).map(r=>r.slots);
      for(const slots of frontier)remember(slots);
      if(best.has(9))break;
    }
  }
  return best;
}

export function roundedPath(r,radius){
  const {x,y}=r,X=right(r),Y=bottom(r),a=radius;
  if(!a)return [['M',x,y],['L',X,y],['L',X,Y],['L',x,Y],['Z']];
  // Circular SVG arcs. No device quantization or knife compensation occurs here.
  return [['M',round(x+a),y],['L',round(X-a),y],['A',a,a,0,0,1,X,round(y+a)],
    ['L',X,round(Y-a)],['A',a,a,0,0,1,round(X-a),Y],['L',round(x+a),Y],
    ['A',a,a,0,0,1,x,round(Y-a)],['L',x,round(y+a)],['A',a,a,0,0,1,round(x+a),y],['Z']];
}

export function cutPolyline(r,radius){
  if(!radius)return [[r.x,r.y],[right(r),r.y],[right(r),bottom(r)],[r.x,bottom(r)],[r.x,r.y]];
  // Chord sagitta <= .01 mm before rounding. Physical device quantization
  // and blade compensation belong to the verified transport.
  const segments=Math.max(1,Math.ceil(Math.PI/2/(2*Math.acos(Math.max(0,1-.01/radius)))));
  const centers=[[right(r)-radius,r.y+radius],[right(r)-radius,bottom(r)-radius],
    [r.x+radius,bottom(r)-radius],[r.x+radius,r.y+radius]];
  const points=centers.flatMap(([x,y],corner)=>Array.from({length:segments+1},(_,i)=>{
    const angle=(corner-1+i/segments)*Math.PI/2;
    return [round(x+radius*Math.cos(angle)),round(y+radius*Math.sin(angle))];
  }));
  return [...points,points[0]].filter((point,i,array)=>!i||point[0]!==array[i-1][0]||point[1]!==array[i-1][1]);
}

export function simulationJob(plan,number){
  if(isMatless(plan))throw Error(MATLESS_PROTOCOL_PENDING);
  const sheet=plan.sheets.find(s=>s.number===number);
  if(plan.schema!==SCHEMA||!sheet?.mat_trims?.length)throw Error('The stored sheet cannot be used for this simulation.');
  const registration=plan.settings.registration;
  return {schema:SCHEMA,registration,sheet:number,paths:sheet.mat_trims.map(trim=>cutPolyline(trim,plan.radius))};
}

export function checkPopOutSheetPaths(plan,number){
  const sheet=plan.sheets.find(s=>s.number===number),reg=plan.settings.registration;
  if(plan.schema!==SCHEMA||!isMatless(plan)||reg?.id!=='type-2-matless-letter-proof-v1'||!sheet?.sheet_trims?.length)
    throw Error('The saved sheet is not a Letter Pop Out proof.');
  // Compare saved trim geometry with the captured envelope in nominal
  // print-relative coordinates. This is not a qualified scan origin.
  const points=sheet.sheet_trims.map(trim=>cutPolyline(trim,plan.radius).map(([x,y])=>
    [Math.round((y-reg.inset)*20),Math.round((x-reg.inset)*20)]));
  const packets=compilePopOutPaths(points);
  return {paths:points.length,packetCount:packets.length};
}

export function makePopOutSpecimenJob(plan,number,device){
  const reg=plan.settings.registration,definition=POP_OUT_PROFILE.specimen;
  const sheet=plan.sheets[0],trim=sheet?.sheet_trims?.[0];
  if(!isMatless(plan)||plan.diagnostic!=='popout-specimen'||plan.paper!=='Letter'||plan.landscape||
    plan.count!==1||plan.capacity!==1||plan.sheets.length!==1||number!==1||sheet?.back!==null||
    plan.pages.length!==1||fingerprint(plan.pages[0].marks)!==fingerprint(specimenMarks())||
    !isDeviceId(device)||reg.id!==POP_OUT_PROFILE.id||reg.left!==POP_OUT_PROFILE.marks.left||
    reg.top!==POP_OUT_PROFILE.marks.top||reg.span_x!==POP_OUT_PROFILE.span[1]/20||reg.span_y!==POP_OUT_PROFILE.span[0]/20||
    sheet.sheet_trims.length!==1||!trim||['x','y','w','h'].some(key=>trim[key]!==definition[key])||plan.radius!==definition.radius)
    throw Error('This operation requires the exact saved single-card Pop Out calibration specimen.');
  return {device,firmware:POP_OUT_PROFILE.firmware,protocol:POP_OUT_PROFILE.id,profile:POP_OUT_PROFILE.id,
    media_handling:MATLESS_POP_OUT,signature:plan.signature,tool:POP_OUT_PROFILE.tool,
    paths:[cutPolyline(trim,plan.radius).map(([x,y])=>[Math.round((y-reg.top)*20),Math.round((x-reg.left)*20)])]};
}

// These are the occupied prefixes of the original seven slots, in reverse order.
const reverseArtworkHashes=[
  'b335709cacd0e61df2516e3ddc6382c62151c6ed3f1a7bd006fb1121eb8b67a4',
  'c75b81738d816a4ef00c5911528b84e926d3b3ac8e389e0ee726350d35280fa8',
  '01a34329aed54e05722d7d2452e358f7d1b4e6983b8c4d2b1a04358c78cc201a',
  '5fb2330f1437f4c7d2753d925e8ea8f6a6d29204a19b55285d701bbdb034165c',
  'c4d719671c7db311f8e7f60fe3005d707659b9301b049869dc8ded7618a0db81',
  '9c559b47593fafc318dfe124ccd26e43daf0a50dc6d7f01c9e20ac427676f2c0',
  'fe1189139acc5f9059049d6f559a9cf0051ca4f177c94e6cbdc1baf418dbf96c',
];

const koala260Hashes=["9e823b6c4fc8d3a4ee21d1c3fa548b7032771ab21d07c8e4ee7f5b734738ceb1","ecdbbe9ca1b06a1cdd5247974e9bda3aac010675af888cc4148b44f1a781dedf","900eeff6aefc61b2b4b6ca868b6472beeb426eba494a250c8335bfca17042872","ff8ecdec52076ff22c05df1757c6cdfd355ad9fdd35af360db81ef073ec81f3a","b92a68c49e7cbb7be5c84619e54d9c3347d3d69340a4ae5f4220b2af20606f39","2a823e3e0a83b39777a9cf39812bcb71c12e4c302fc07e444edae97490127162","092ec98372fc10b916a7547cbfcff347e0dcc7e1b1fff24848fa31be878a6561"];

const koala260Bridge5Hashes=["ba3a35f6d04c4a9786fa73a00eca05dcc907e8dacfb6e61de032e2128cf9e299", "702cd7bc88094734c56fc402d48c33d13fd8ccac173e21d5a2f28d8558be3cd0", "8063e42e3db3eb16b962840852d15b885bce92dac68cf728ea2ba40289c2313d", "1368a95e259d592303822653b1f0f033daf1bb9d2fc1aecb2bdadfe5fe2b62bc", "b7d700d701c88a32dcab1f71f039bede692e3662fd3ce8b0a5819ebeb225ef4c", "94c4b75f9893a9fa1c52d94f7df136c07d3364a90bb2902defa938c3e96699c7", "10d7beb89c85314c4e2033ff4da3e9bed6a85f6f469f65d7900e261091a171fe"];

const koala260Bridge55Hashes=["2f4f8395449709310f0c369d02efcdbf5881ad4032e6e291166784e0b8af55ec", "1258d7c8dc5b81fdefa64fd9187afee38212958206a58258d58dd64c79c7695c", "311ca8bbe52c90e2d6bef402782c574d70c591cb1acb342b8ed345e72ecb3f20", "d1bbef9976c1cce1b06c4dd66050525fda7dcea6785a7e1f5f9f4fe7cc979070", "fad6f635a9ad4893f5cd85c9e3eb9b35917afe4d6056c43e33249e40c8e315be", "a9385afa83920ecb5b7a131a979b76fb9f36e9c9e4842d1a774beb86dff94d1f", "92d8ee91367903141e88c69217d6baf55185a01ded5c60472b26be6ae5b77715"];

const koala260Bridge6Hashes=["8d299b90ae40dcb01c9b80c7cf257dabcf614a453122fd2aa0e53000b955b986", "f142f692281d1925d3f6631302d377e69ba6bf1520d22aaa18e0bd9aac818407", "e634956dc3bf39fd13f0f6e832efee2800c1208ce23a998fb4e234b82df782fa", "91fb3b3c977049fb35e957badae3eabe4d4ac33e8f8bf10af028c9cb9fa92a17", "8408b0756e9917b30f369cc1981058191c7cac6be4aa9f9f1b337abfcd046155", "a7889b53ce19e6fe38a56420742accbc8681974215bda6aaccc6258fa1e26e99", "38cd68ae28384025a8ffba5966f73b5caf72b2dd558e84e3cdac619fac4f043e"];

const koala260Bridge7Hashes=["6ed51c1253f0313ebef43718ec296532ac3030c944cead20b734d3b78845d74e", "d998f7ca576df74404107e6ee77c4077a5b46086e90bbad4f5ba73884cd5b0e8", "3df90348ead4f42410a7aa6fbb20306ec51ac9c389fe16a588b11972f4eb9d7f", "9c86d89f8dbc9d5765c7ba62cc51b127b08d299336155e41b23cb297b1006707", "dd7317b3135ac61a5f455b767b32521a935d7888bd04f9d3049683cfd1a94eae", "f0d1c4e9b9a1662337cc36d9f6e5704344750751c141f07ddef2aeb470904793", "c3dcfde0e36dd21b47c5a2dab93aeb1ae0afe23bbdfac4743c030fcf558c385d"];

const koala260Left8Hashes=["6ed51c1253f0313ebef43718ec296532ac3030c944cead20b734d3b78845d74e", "7c6892b71c7afff87e120961b3b07144523b0824a51680e4e9276a671b0ccb6c", "fc69672c2a825cfba5cd84af10d3320c7203bc7c8150de8abe7ad611b68a2287", "3b1d1e91f22aa092440d2617bea52ac696a97fa5a193306a135e89958af34183", "ad5603a6d920a0e0e519c6a3b70d65edcc3eb7d12a2b40dcde6995afbbf92b26", "f9a183a25de0b5dec963355fc8e229a6a8c1dd84c31993a37b0dc98245613803", "943c65270968e467449c7672aaf1cfcdbfde4c2e777da48e1d620fff6dd3b09f"];
export const KOALA_260_REVISION=7;

export function artworkOrder(plan){
  if(!plan.artwork_production||plan.material_profile?.id!=='koala-260')return 'reverse';
  switch(plan.material_profile.revision){
    case 1:return KOALA_260_ORDER;
    case 2:return FINAL_THREE_BRIDGE5_ORDER;
    case 3:return FINAL_THREE_BRIDGE55_ORDER;
    case 4:return FINAL_THREE_BRIDGE6_ORDER;
    case 5:return FINAL_THREE_BRIDGE7_ORDER;
    case 6:return CARD_TWO_LEFT8_ORDER;
    case 7:return SPEED4_TRIAL_ORDER;
    default:throw Error('Unknown saved Koala 260 profile revision.');
  }
}

export function makeWidePopOutJob(plan,number,device,{reverse=false,order=reverse?'reverse':'forward'}={}){
  const profile=widePopOutProfile(order);
  const sheet=plan.sheets[number-1],page=plan.pages[number-1],reg=plan.settings.registration;
  const count=sheet?.sheet_trims?.length,artwork=plan.artwork_trial===true;
  const production=artwork&&plan.artwork_production===true;
  const expected=production?Math.min(profile.slots.length,plan.count-(number-1)*profile.slots.length):plan.count;
  if(!isMatless(plan)||(artwork?order!==artworkOrder(plan)||Boolean(plan.diagnostic):plan.diagnostic!==profile.diagnostic)||!plan.settings.pop_out_wide||
    plan.paper!=='Letter'||plan.landscape||plan.face_mode!=='fronts'||plan.width!==215.9||plan.height!==279.4||
    plan.card_width!==63||plan.card_height!==88||plan.radius!==2.5||plan.bleed!==.5||plan.gap!==1||
    plan.capacity!==profile.slots.length||plan.sheets.length!==plan.pages.length||
    (production?plan.sheets.length!==Math.ceil(plan.count/profile.slots.length):plan.sheets.length!==1||number!==1)||
    !Number.isInteger(number)||sheet?.number!==number||sheet.front!==number||sheet.back!==null||page?.number!==number||page.sheet!==number||
    reg?.id!==WIDE_POP_OUT_PROFILE.id||reg.left!==profile.marks.left||reg.top!==profile.marks.top||
    reg.span_x!==profile.span[1]/20||reg.span_y!==profile.span[0]/20||
    fingerprint(page.marks)!==fingerprint(specimenMarks(profile))||
    !count||count>profile.slots.length||(!production&&profile.sequence&&count!==profile.slots.length)||
    expected!==count||page.cards.length!==count||!isDeviceId(device))
    throw Error('Use the original supervised wide Letter Pop Out test sheet.');
  const trims=profile.slots.slice(0,count).map(({x,y,rotation})=>rotation?rect(x,y,88,63):rect(x,y,63,88));
  const printed=trims.map((trim,i)=>({trim,bleed:grow(trim,.5),rotation:profile.slots[i].rotation}));
  if(fingerprint(sheet.sheet_trims)!==fingerprint(trims)||
    fingerprint(page.cards.map(({trim,bleed,rotation})=>({trim,bleed,rotation})))!==fingerprint(printed)||
    fingerprint(sheet.paths)!==fingerprint(trims.map(trim=>roundedPath(trim,2.5))))
    throw Error('The printed and cut paths must match the approved test positions.');
  const ordered=profile.sequence?profile.sequence.filter(slot=>slot<=count).map(slot=>trims[slot-1]):trims;
  const job={device,firmware:profile.firmware,protocol:profile.id,profile:profile.id,
    media_handling:MATLESS_POP_OUT,signature:plan.signature,tool:profile.tool,
    paths:ordered.map(trim=>cutPolyline(trim,2.5).map(([x,y])=>[Math.round((y-reg.top)*20),Math.round((x-reg.left)*20)]))};
  if(artwork){
    const hash=createHash('sha256').update(Buffer.concat(compilePopOutPaths(job.paths,profile))).digest('hex');
    const hashes=(order===CARD_TWO_LEFT8_ORDER||order===SPEED4_TRIAL_ORDER)?koala260Left8Hashes:
      order===FINAL_THREE_BRIDGE7_ORDER?koala260Bridge7Hashes:
      order===FINAL_THREE_BRIDGE6_ORDER?koala260Bridge6Hashes:
      order===FINAL_THREE_BRIDGE55_ORDER?koala260Bridge55Hashes:
      order===FINAL_THREE_BRIDGE5_ORDER?koala260Bridge5Hashes:
      order===KOALA_260_ORDER?koala260Hashes:reverseArtworkHashes;
    if(hash!==hashes[count-1])
      throw Error('The artwork sheet must reproduce the historical reverse-order cut exactly.');
  }
  return job;
}

function findLayout(base,input,selection,target,records,allowAlternative){
  const optimize=input.cut_registration==='auto';
  const choices=[];
  const manual=selection==='custom'&&input.cut_placements!==undefined;
  // Explicit Custom placements retain their chosen frame and are checked strictly.
  for(const profile of optimize&&!manual?REGISTRATION_PROFILES:[base]){
    const c={...base,inset:profile.inset,arm:profile.arm,stroke:profile.stroke};
    let g;
    try{g=sheetGeometry(c);}catch(error){if(optimize&&!manual)continue;throw error;}
    const sign=(capacity,layout)=>fingerprint({schema:SCHEMA,config:c,registration:g.registration,capacity,slots:layout.slots,
      ...(g.proof?{media_geometry:g.proof}:{})});
    const add=(capacity,layout)=>{
      const signature=sign(capacity,layout),validation=records.find(r=>r.signature===signature)??null;
      const qualified=!g.proof&&Boolean(validation&&(!c.native||validation.native===true));
      choices.push({capacity,layout,c,g,signature,validation,qualified});
    };
    if(manual){
      const layout=placementLayout(input.cut_placements,c,g);
      if(layout.slots.length!==target)throw Error('The number of custom placements must match the requested capacity.');
      add(target,layout);
      continue;
    }
    for(const entry of candidates(c,g,optimize))add(...entry);
    const saved=records.filter(r=>r.paper===c.paper);
    // Preserve Phase 2 signatures, including records saved before trim coordinates were recorded.
    if(optimize&&saved.some(r=>!r.slots&&!r.custom_placements))
      for(const entry of candidates(c,g))add(...entry);
    for(const record of saved){
      if(!(record.slots||record.custom_placements))continue;
      try{
        const layout=placementLayout(record.slots||record.custom_placements,c,g);
        if(layout.slots.length===record.capacity&&sign(record.capacity,layout)===record.signature)add(record.capacity,layout);
      }catch{/* Measurements from a different layout remain available in their original batches. */}
    }
  }
  const possible=[...new Set(choices.map(x=>x.capacity))].sort((a,b)=>b-a);
  choices.sort((a,b)=>Number(b.qualified)-Number(a.qualified)||b.capacity-a.capacity||b.c.inset-a.c.inset||
    (b.layout.rank??b.layout.score)-(a.layout.rank??a.layout.score)||a.signature.localeCompare(b.signature));
  let selected=selection==='auto'?choices.find(x=>x.qualified||x.capacity<=(optimize?9:6)):choices.find(x=>x.capacity===target);
  const unavailable=!selected;
  if(!selected&&allowAlternative&&!manual&&selection!=='custom')selected=choices.find(x=>x.capacity<=9);
  if(!selected)throw Error(`The requested layout cannot fit with these dimensions, orientations, margins and registration exclusions. This search found layouts for ${possible.length?possible.join(', '):'no'} cards per sheet.`);
  return {...selected,possible,unavailable,maximumTrial:possible.find(n=>n<=9)??null,
    maximumValidated:Math.max(0,...choices.filter(x=>x.qualified).map(x=>x.capacity))||null};
}

export function planCut(input,entries,records=[],{allowAlternative=false,popOutSpecimen=false,popOutWide=false}={}){
  const artwork=input.cut_artwork_trial===true&&!popOutSpecimen&&!popOutWide;
  const artworkProduction=artwork&&input.cut_artwork_production===true;
  if(artwork){
    input={...input,paper:'Letter',cut_media_handling:MATLESS_POP_OUT,cut_preset:'authentic',cut_radius:2.5,
      cut_bleed:.5,cut_gap:1,cut_landscape:false,face_mode:'fronts',cut_layout:'custom',cut_capacity:7,
      cut_placements:WIDE_POP_OUT_PROFILE.slots,cut_orientation:'mixed',cut_registration:'manual',
      cut_inset:10,cut_arm:10,cut_stroke:.5,cut_duplex_proof:false,cut_calibration:false,
      cut_native:false,page_range:'',packaging:'per_page'};
    popOutWide=true;
  }
  const base=settingsOf(input);
  if(popOutSpecimen){
    if(!isMatless(base)||base.paper!=='Letter'||base.landscape||base.face_mode!=='fronts')
      throw Error('Prepare the Pop Out specimen on single-sided portrait Letter cardstock.');
    base.pop_out_specimen=true;
  }
  if(popOutWide){
    if(!isMatless(base)||base.paper!=='Letter'||base.landscape||base.face_mode!=='fronts'||
      base.card_width!==63||base.card_height!==88||base.radius!==2.5||base.bleed!==.5||base.gap!==1)
      throw Error('Use the fixed single-sided full-size Pop Out sheet settings.');
    base.pop_out_wide=true;
  }
  const selection=choice(String(input.cut_layout??'auto'),['auto','6','7','8','9','custom'],'layout');
  const packaging=choice(input.packaging??'combined',['combined','per_page'],'download format');
  const count=printCount(entries,base),limit=base.face_mode==='separate'?2000:1000;
  if(artwork&&!artworkProduction&&count!==7)throw Error('Select exactly seven card fronts for the supervised artwork sheet.');
  if(artworkProduction&&!count)throw Error('Add at least one card front to prepare a Print & Cut job.');
  const materialId=artworkProduction&&['koala-260','koala-matless'].includes(input.artwork_material)?input.artwork_material:null;
  const bleed=input.artwork_bleed_mm??(materialId==='koala-260'?.5:null);
  if(materialId&&bleed!==null&&(!Number.isFinite(bleed)||bleed<0||bleed>3||Math.round(bleed*10)!==bleed*10))
    throw Error('Choose artwork bleed from 0 to 3 mm in 0.1 mm increments.');
  const compensation=artwork?{
    method:artworkProduction?'auto':choice(input.cut_artwork_method??'auto',['auto','edge','mirror','off'],'artwork compensation'),
    ...(materialId&&bleed!==null?{bleed_mm:bleed}:{}),
    enlarge:!artworkProduction&&input.cut_artwork_enlarge===true,
  }:null;
  if(!Number.isInteger(count)||count<0||count>limit)throw Error(`Print up to ${limit} card faces per batch.`);
  const target=selection==='custom'?number(input.cut_capacity??6,1,MAX_SLOTS,'Custom capacity'):Number(selection);
  if(selection==='custom'&&!Number.isInteger(Number(input.cut_capacity??6)))throw Error('Enter a whole number for custom capacity.');
  const {c,g,layout,capacity,signature,validation,possible,unavailable,maximumTrial,maximumValidated}=
    findLayout(base,input,selection,target,records,allowAlternative);
  const stale=!validation&&records.some(r=>r.paper===c.paper&&r.capacity===capacity&&isMatless({settings:r.settings})===isMatless(c));
  const settings={...c,registration:g.registration};
  const positions=layout.slots.map(b=>{
    const trim=grow(b,-c.bleed);
    return {front:{bleed:rect(b.x,b.y,b.w,b.h),rotation:b.rotation,trim},
      back:c.face_mode==='duplex'?{bleed:backOf(b,c,g),rotation:(360-b.rotation)%360,trim:backOf(trim,c,g)}:null,
      path:roundedPath(trim,c.radius),mat_trim:g.toMat(trim)};
  });
  const copies=[];
  entries.forEach((entry,index)=>{
    if(!Number.isInteger(entry.quantity)||entry.quantity<1)throw Error('Invalid copy count.');
    for(let copy=1;copy<=entry.quantity;copy++){
      copies.push({index,copy,face:c.face_mode==='backs'?'back':'front'});
      if(c.face_mode==='separate'&&entry.back_path)copies.push({index,copy,face:'back'});
    }
  });
  const pages=[],sheets=[];
  const placements=(items,side)=>items.map((copy,i)=>{
    const entry=entries[copy.index];
    const back=side==='back'||c.face_mode==='separate'&&copy.face==='back';
    return {...positions[i][side],entry:copy.index,copy:copy.copy,face:back?'back':copy.face,
      available:!back||!!entry.back_path,name:entry.name,card_id:entry.card_id??null,
      version_id:entry.version_id??(entry.preview?null:entry.id),item_id:entry.preview?entry.id:null};
  });
  for(let start=0;start<copies.length;start+=capacity){
    const items=copies.slice(start,start+capacity),number=sheets.length+1;
    const front=pages.length+1;
    pages.push({number:front,sheet:number,side:'first',cards:placements(items,'front'),marks:g.marks});
    if(c.face_mode==='duplex')pages.push({number:front+1,sheet:number,side:'reverse',cards:placements(items,'back'),marks:[]});
    const occupied=positions.slice(0,items.length);
    sheets.push({number,front,back:c.face_mode==='duplex'?front+1:null,
      paths:occupied.map(p=>p.path),[g.proof?'sheet_trims':'mat_trims']:occupied.map(p=>p.mat_trim)});
  }
  if(input.cut_calibration===true){
    const box=rect((g.width-100)/2,(g.height-100)/2,100,100);
    pages.push({number:pages.length+1,side:'scale',cards:[],marks:[],proof:{box}});
  }
  if(input.cut_duplex_proof===true){
    if(c.face_mode!=='duplex')throw Error('Choose paired duplex pages before adding an alignment proof.');
    const {x,y,w,h}=g.printable;
    const targets=[[.2,.2],[.8,.2],[.5,.5],[.2,.8],[.8,.8]].map(([u,v])=>rect(x+w*u-4,y+h*v-4,8,8));
    for(const reverse of [false,true]){
      const crosses=reverse?targets.map(r=>backOf(r,c,g)):targets;
      if(crosses.some(r=>!inside(r,g.printable)))throw Error('Duplex proof targets exceed the entered printable area.');
      pages.push({number:pages.length+1,side:reverse?'alignment-reverse':'alignment-first',cards:[],marks:[],proof:{crosses}});
    }
  }
  const trialPages=input.cut_trial===true&&!validation&&!input.page_range?
    pages.filter(p=>p.sheet&&p.sheet<=3).map(p=>p.number):null;
  const selected_pages=unavailable?null:trialPages?.length?trialPages:printPageRange(input.page_range,pages.length);
  const slots=positions.map(({front})=>({x:front.trim.x,y:front.trim.y,rotation:front.rotation}));
  const custom_placements=selection==='custom'&&input.cut_placements!==undefined?
    slots:null;
  const layoutProfile=REGISTRATION_PROFILES.find(p=>p.inset===c.inset&&p.arm===c.arm&&p.stroke===c.stroke);
  const nativeProfile=portraitRegistration(g.registration,c.paper);
  const bottomBleed=artworkProduction&&materialId==='koala-260'&&compensation.method!=='off'?{artwork_bottom_bleed_mm:.25}:{};
  return {schema:SCHEMA,mode:'cut',settings,selection,...bottomBleed,signature:artwork?fingerprint({signature,compensation,...bottomBleed}):signature,
    ...(materialId?{material_profile:{id:materialId,revision:materialId==='koala-260'?KOALA_260_REVISION:1}}:{}),
    ...(artwork?{artwork_trial:true,compensation}:{}),...(artworkProduction?{artwork_production:true}:{}),
    validation:g.proof?null:validation,stale,capacity,custom_placements,
    slots,unavailable,requested_capacity:Number.isFinite(target)?target:null,maximum_trial:maximumTrial,
    maximum_validated:maximumValidated,registration_profile:popOutWide?'Captured wide Letter marks':
      (g.proof?layoutProfile:nativeProfile)?.name??'Manual marks',
    native_geometry:Boolean(nativeProfile)&&capacity<=9,
    ...(g.proof?{media_geometry:g.proof}:{}),
    width:g.width,height:g.height,printable:g.printable,cuttable:g.cuttable,exclusions:g.exclusions,
    ...c,packaging,count,selected_pages,output_pages:selected_pages?.length??pages.length,total_pages:pages.length,
    pages,sheets,available_capacities:possible,occupied_percent:round(100*capacity*c.card_width*c.card_height/(g.width*g.height))};
}

export function trialEvidence(value){
  const trials=number(value.trials,3,100,'Consecutive successful sheets');
  if(!Number.isInteger(trials))throw Error('Enter a whole number of successful sheets.');
  const trim=number(value.trim_error,0,.25,'Largest absolute trim error in mm');
  const alignment=number(value.alignment_error,0,.25,'Largest alignment error in mm');
  const notes=text(value.notes??'','measurement notes');
  if(value.physical!==true||value.without_tape!==true||!notes)throw Error('Confirm real, consecutive tests without tape and enter measurement notes.');
  return {kind:'operator-attested',trials,trim_error:trim,alignment_error:alignment,without_tape:true,notes};
}
