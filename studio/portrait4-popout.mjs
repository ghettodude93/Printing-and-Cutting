// Portrait 4 V1.05, captured registered US Letter Pop Out Cut.
// Device coordinates are integer 0.05 mm steps in feed, carriage order.
export const POP_OUT_PROFILE=Object.freeze({
  id:'portrait4-v105-letter-popout-capture',
  firmware:'Portrait 4 V1.05',
  span:Object.freeze([4770,3683]),search:Object.freeze([118,118]),
  bounds:Object.freeze([4771,3683]),
  marks:Object.freeze({left:15.5,top:15,right:199.65,bottom:253.5,square:5.5,arm:20,stroke:.5}),
  specimen:Object.freeze({x:76.45,y:95.7,w:63,h:88,radius:2.5}),
  tool:Object.freeze({depth:5,force:20,speed:3,passes:1})
});

// The official wider job registered and cut on the same V1.05 firmware. Its
// centered contour locates the device origin at (10, 10) on the printed page.
export const WIDE_POP_OUT_PROFILE=Object.freeze({
  id:'portrait4-v105-letter-popout-wide',firmware:POP_OUT_PROFILE.firmware,
  span:Object.freeze([4888,3918]),search:Object.freeze([118,118]),
  bounds:Object.freeze([4888,3918]),registrationMode:200,
  marks:Object.freeze({left:10,top:10,right:205.9,bottom:254.4,square:5.5,arm:10,stroke:.5}),
  tool:POP_OUT_PROFILE.tool,diagnostic:'popout-wide-sheet',edgeGuard:.5,helperScope:'wide-',
  slots:Object.freeze([
    [11.45,35.9,0],[76.45,35.9,0],[141.45,35.9,0],
    [18.95,125.9,90],[108.95,125.9,90],
    [27.4,190.9,90],[117.4,190.9,90]
  ].map(([x,y,rotation])=>Object.freeze({x,y,rotation})))
});

export const REVERSE_POP_OUT_PROFILE=Object.freeze({...WIDE_POP_OUT_PROFILE,id:'portrait4-v105-letter-popout-wide-reverse',
  helperScope:'wide-reverse-',sequence:Object.freeze([7,6,5,4,3,2,1])});
export const TOP_ROW_SPEED2_POP_OUT_PROFILE=Object.freeze({...WIDE_POP_OUT_PROFILE,id:'portrait4-v105-letter-popout-wide-top-row-speed2',
  helperScope:'wide-top-row-speed2-',sequence:Object.freeze([7,6,5,4,1,2,3]),tool:Object.freeze({...WIDE_POP_OUT_PROFILE.tool,speed:2})});

export const DEPTH4_POP_OUT_PROFILE=Object.freeze({...REVERSE_POP_OUT_PROFILE,id:'portrait4-v105-letter-popout-wide-reverse-depth4',
  helperScope:'wide-reverse-depth4-',tool:Object.freeze({...REVERSE_POP_OUT_PROFILE.tool,depth:4})});

export const DEPTH4_FORCE21_POP_OUT_PROFILE=Object.freeze({...DEPTH4_POP_OUT_PROFILE,id:'portrait4-v105-letter-popout-wide-reverse-depth4-force21',
  helperScope:'wide-reverse-depth4-force21-',tool:Object.freeze({...DEPTH4_POP_OUT_PROFILE.tool,force:21})});

const DEPTH4_FORCE23_POP_OUT_PROFILE=Object.freeze({...DEPTH4_POP_OUT_PROFILE,id:'portrait4-v105-letter-popout-wide-reverse-depth4-force23',
  helperScope:'wide-reverse-depth4-force23-',tool:Object.freeze({...DEPTH4_POP_OUT_PROFILE.tool,force:23})});

const DEPTH4_FORCE25_POP_OUT_PROFILE=Object.freeze({...DEPTH4_POP_OUT_PROFILE,id:'portrait4-v105-letter-popout-wide-reverse-depth4-force25',
  helperScope:'wide-reverse-depth4-force25-',tool:Object.freeze({...DEPTH4_POP_OUT_PROFILE.tool,force:25})});

const DEPTH4_FORCE28_POP_OUT_PROFILE=Object.freeze({...DEPTH4_POP_OUT_PROFILE,id:'portrait4-v105-letter-popout-wide-reverse-depth4-force28',
  helperScope:'wide-reverse-depth4-force28-',tool:Object.freeze({...DEPTH4_POP_OUT_PROFILE.tool,force:28})});

const DEPTH5_FORCE15_POP_OUT_PROFILE=Object.freeze({...REVERSE_POP_OUT_PROFILE,id:'portrait4-v105-letter-popout-wide-reverse-depth5-force15',
  helperScope:'wide-reverse-depth5-force15-',tool:Object.freeze({...REVERSE_POP_OUT_PROFILE.tool,force:15})});

const DEPTH5_FORCE12_POP_OUT_PROFILE=Object.freeze({...REVERSE_POP_OUT_PROFILE,id:'portrait4-v105-letter-popout-wide-reverse-depth5-force12',
  helperScope:'wide-reverse-depth5-force12-',tool:Object.freeze({...REVERSE_POP_OUT_PROFILE.tool,force:12})});

const DEPTH5_FORCE10_POP_OUT_PROFILE=Object.freeze({...REVERSE_POP_OUT_PROFILE,id:'portrait4-v105-letter-popout-wide-reverse-depth5-force10',
  helperScope:'wide-reverse-depth5-force10-',tool:Object.freeze({...REVERSE_POP_OUT_PROFILE.tool,force:10})});

const wideProfiles={'reverse-depth5-force10':DEPTH5_FORCE10_POP_OUT_PROFILE,'reverse-depth5-force12':DEPTH5_FORCE12_POP_OUT_PROFILE,'reverse-depth5-force15':DEPTH5_FORCE15_POP_OUT_PROFILE,'reverse-depth4-force28':DEPTH4_FORCE28_POP_OUT_PROFILE,'reverse-depth4-force25':DEPTH4_FORCE25_POP_OUT_PROFILE,'reverse-depth4-force23':DEPTH4_FORCE23_POP_OUT_PROFILE,'reverse-depth4-force21':DEPTH4_FORCE21_POP_OUT_PROFILE,'reverse-depth4':DEPTH4_POP_OUT_PROFILE,forward:WIDE_POP_OUT_PROFILE,reverse:REVERSE_POP_OUT_PROFILE,'top-row-speed2':TOP_ROW_SPEED2_POP_OUT_PROFILE};
const WIDE_BRIDGE3_PROFILE=Object.freeze({...DEPTH5_FORCE12_POP_OUT_PROFILE,
  id:'portrait4-v105-letter-popout-wide-reverse-depth5-force12-bridge3',
  helperScope:'wide-reverse-depth5-force12-bridge3-',retainingLength:60});
wideProfiles['reverse-depth5-force12-bridge3']=WIDE_BRIDGE3_PROFILE;
const WIDE_LEFT_BRIDGE4_PROFILE=Object.freeze({...WIDE_BRIDGE3_PROFILE,
  id:'portrait4-v105-letter-popout-wide-reverse-depth5-force12-left-bridge4',
  helperScope:'wide-reverse-depth5-force12-left-bridge4-',widerLeftBridges:true});
wideProfiles['reverse-depth5-force12-left-bridge4']=WIDE_LEFT_BRIDGE4_PROFILE;
const WIDE_LEFT_TOP_BRIDGE4_PROFILE=Object.freeze({...WIDE_BRIDGE3_PROFILE,
  id:'portrait4-v105-letter-popout-wide-reverse-depth5-force12-left-top-bridge4',
  helperScope:'wide-reverse-depth5-force12-left-top-bridge4-',widerLeftTopBridges:true});
export const KOALA_260_ORDER='reverse-depth5-force12-left-top-bridge4';
wideProfiles[KOALA_260_ORDER]=WIDE_LEFT_TOP_BRIDGE4_PROFILE;
const FINAL_THREE_BRIDGE_ORDER='reverse-depth5-force12-final-three-bridge4';
wideProfiles[FINAL_THREE_BRIDGE_ORDER]=Object.freeze({...WIDE_LEFT_TOP_BRIDGE4_PROFILE,
  id:'portrait4-v105-letter-popout-wide-'+FINAL_THREE_BRIDGE_ORDER,
  helperScope:'wide-'+FINAL_THREE_BRIDGE_ORDER+'-',widerFinalThreeBridges:true});
export const FINAL_THREE_BRIDGE5_ORDER='reverse-depth5-force12-final-three-bridge5';
wideProfiles[FINAL_THREE_BRIDGE5_ORDER]=Object.freeze({...wideProfiles[FINAL_THREE_BRIDGE_ORDER],
  id:'portrait4-v105-letter-popout-wide-'+FINAL_THREE_BRIDGE5_ORDER,
  helperScope:'wide-'+FINAL_THREE_BRIDGE5_ORDER+'-',finalThreeBridgeWidth:100});
export const FINAL_THREE_BRIDGE55_ORDER='reverse-depth5-force12-final-three-bridge55';
wideProfiles[FINAL_THREE_BRIDGE55_ORDER]=Object.freeze({...wideProfiles[FINAL_THREE_BRIDGE5_ORDER],
  id:'portrait4-v105-letter-popout-wide-'+FINAL_THREE_BRIDGE55_ORDER,
  helperScope:'wide-'+FINAL_THREE_BRIDGE55_ORDER+'-',finalThreeBridgeWidth:110});
export const FINAL_THREE_BRIDGE6_ORDER='reverse-depth5-force12-final-three-bridge6';
wideProfiles[FINAL_THREE_BRIDGE6_ORDER]=Object.freeze({...wideProfiles[FINAL_THREE_BRIDGE55_ORDER],
  id:'portrait4-v105-letter-popout-wide-'+FINAL_THREE_BRIDGE6_ORDER,
  helperScope:'wide-'+FINAL_THREE_BRIDGE6_ORDER+'-',finalThreeBridgeWidth:120});
export const FINAL_THREE_BRIDGE7_ORDER='reverse-depth5-force12-final-three-bridge7';
wideProfiles[FINAL_THREE_BRIDGE7_ORDER]=Object.freeze({...wideProfiles[FINAL_THREE_BRIDGE6_ORDER],
  id:'portrait4-v105-letter-popout-wide-'+FINAL_THREE_BRIDGE7_ORDER,
  helperScope:'wide-'+FINAL_THREE_BRIDGE7_ORDER+'-',finalThreeBridgeWidth:140});
export const CARD_TWO_LEFT8_ORDER='reverse-depth5-force12-card-two-left8';
wideProfiles[CARD_TWO_LEFT8_ORDER]=Object.freeze({...wideProfiles[FINAL_THREE_BRIDGE7_ORDER],
  id:'portrait4-v105-letter-popout-wide-'+CARD_TWO_LEFT8_ORDER,
  helperScope:'wide-'+CARD_TWO_LEFT8_ORDER+'-',cardTwoLeftBridgeWidth:160});
export const SPEED4_TRIAL_ORDER='reverse-depth5-force12-card-two-left8-speed4';
wideProfiles[SPEED4_TRIAL_ORDER]=Object.freeze({...wideProfiles[CARD_TWO_LEFT8_ORDER],
  id:'portrait4-v105-letter-popout-wide-'+SPEED4_TRIAL_ORDER,
  helperScope:'wide-'+SPEED4_TRIAL_ORDER+'-',
  tool:Object.freeze({...wideProfiles[CARD_TWO_LEFT8_ORDER].tool,speed:4})});
export const isArtworkOrder=order=>order==='reverse'||order===KOALA_260_ORDER||order===FINAL_THREE_BRIDGE5_ORDER||order===FINAL_THREE_BRIDGE55_ORDER||order===FINAL_THREE_BRIDGE6_ORDER||order===FINAL_THREE_BRIDGE7_ORDER||order===CARD_TWO_LEFT8_ORDER||order===SPEED4_TRIAL_ORDER;

export const isArtworkProtocol=id=>Object.entries(wideProfiles).some(([order,profile])=>
  isArtworkOrder(order)&&profile.id===id);

export function artworkBridgeRows(order){
  if(!isArtworkOrder(order))return [];
  const profile=widePopOutProfile(order);
  const base=(profile.retainingLength??sectionLength[1])/20;
  return profile.slots.map((_,index)=>{
    const width=index<3&&profile.widerFinalThreeBridges?(profile.finalThreeBridgeWidth??80)/20:null;
    return {position:index+1,top:width??(profile.widerLeftTopBridges?4:base),
      right:width??base,bottom:width??base,left:(index===1&&profile.cardTwoLeftBridgeWidth?profile.cardTwoLeftBridgeWidth/20:null)??width??(profile.widerLeftTopBridges?4:base)};
  });
}

export function widePopOutProfile(order){
  if(typeof order!=='string'||!Object.hasOwn(wideProfiles,order))throw Error('Choose a supported supervised Pop Out cut order.');
  return wideProfiles[order];
}
export function savedPopOutOrder(scope){
  return scope?.popOutOrder??(scope?.reversePopOut===true?'reverse':'forward');
}

export function popOutProfile(id){
  return [POP_OUT_PROFILE,...Object.values(wideProfiles)].find(profile=>profile.id===id);
}

const ETX=Buffer.from([3]);
const sectionLength=[400,40];
const setting=['ZF127,1','ZF95,1'];

function framed(text){return Buffer.from(text+'\x03','ascii');}

export function popOutDrawFrame(deltas){
  if(!Array.isArray(deltas)||!deltas.length||deltas.length>32)throw Error('Invalid Pop Out draw block size.');
  for(const [feed,carriage] of deltas){
    if(!Number.isInteger(feed)||!Number.isInteger(carriage)||Math.abs(feed)>1675||Math.abs(carriage)>1675)
      throw Error('Pop Out relative draw exceeds the encoded range.');
  }
  const narrow=deltas.every(([feed,carriage])=>Math.abs(feed)<112&&Math.abs(carriage)<112);
  const payload=[];
  for(const [feed,carriage] of deltas){
    if(narrow){payload.push(feed+144,carriage+144);continue;}
    const packed=(carriage+1676)*3352+feed+1676;
    payload.push(32+packed%224,32+Math.floor(packed/224)%224,32+Math.floor(packed/(224*224)));
  }
  return Buffer.concat([Buffer.from(narrow?'BE1':'BE2'),Buffer.from(payload),ETX]);
}

function normalizePath(points,occupied,bounds){
  if(!Array.isArray(points)||points.length<5||points.length>150)throw Error('Invalid Pop Out contour.');
  const normalized=[];
  for(const point of points){
    if(!Array.isArray(point)||point.length!==2||!point.every((value,axis)=>
      Number.isInteger(value)&&value>=0&&value<=bounds[axis]))
      throw Error('A Pop Out coordinate exceeds the captured work envelope.');
    if(!normalized.length||point.some((value,axis)=>value!==normalized.at(-1)[axis]))normalized.push([...point]);
  }
  if(normalized.length<5||normalized[0].some((value,axis)=>value!==normalized.at(-1)[axis]))
    throw Error('The Pop Out contour must close at device precision.');
  const feed=normalized.map(point=>point[0]),carriage=normalized.map(point=>point[1]);
  const box=[Math.min(...feed),Math.max(...feed),Math.min(...carriage),Math.max(...carriage)];
  if(box[0]===box[1]||box[2]===box[3]||occupied.some(([f0,f1,c0,c1])=>
    box[0]<=f1&&box[1]>=f0&&box[2]<=c1&&box[3]>=c0))throw Error('Pop Out contours overlap or collapse.');
  occupied.push(box);
  return normalized;
}

function compileContour(points,retainingLength,widerLeftBridges,widerLeftTopBridges,widerOtherEdges,straightBridgeWidth=80,leftBridgeWidth=straightBridgeWidth){
  const [first]=points;
  const frames=[framed(setting[0]),framed(`M${first}`)];
  const lengths=points.slice(1).map(([feed,carriage],index)=>
    Math.hypot(feed-points[index][0],carriage-points[index][1]));
  const perimeter=lengths.reduce((sum,length)=>sum+length,0);
  if(perimeter<=sectionLength[0]+sectionLength[1])throw Error('The Pop Out contour is too short to retain.');
  const pitch=sectionLength[0]+sectionLength[1];
  const firstCentre=sectionLength[0]+sectionLength[1]/2;
  const widened=new Map();
  if(widerLeftTopBridges){
    // GPGL points are [feed, carriage]. Their minima are the physical top and left.
    const top=Math.min(...points.map(point=>point[0]));
    const left=Math.min(...points.map(point=>point[1]));
    const bottom=Math.max(...points.map(point=>point[0]));
    const right=Math.max(...points.map(point=>point[1]));
    let start=0;
    for(const [index,length] of lengths.entries()){
      const a=points[index],b=points[index+1];
      if(a[0]===top&&b[0]===top||a[1]===left&&b[1]===left||
        widerOtherEdges&&(a[0]===bottom&&b[0]===bottom||a[1]===right&&b[1]===right)){
        for(let interval=0,centre=firstCentre;centre<start+length;interval++,centre+=pitch)
          if(centre-40>=start&&centre+40<=start+length){
            const requested=a[1]===left&&b[1]===left?leftBridgeWidth:straightBridgeWidth;
            const fits=width=>centre-width/2>=start&&centre+width/2<=start+length;
            widened.set(interval,fits(requested)?requested:fits(straightBridgeWidth)?straightBridgeWidth:80);
          }
      }
      start+=length;
    }
  }
  // On the approved portrait slots these three bridges lie wholly on the left straight.
  const width=interval=>widened.get(interval)??(widerLeftBridges&&interval>=7&&interval<=9?80:retainingLength);
  const boundary=(interval,mode)=>firstCentre+pitch*interval+(mode?1:-1)*width(interval)/2;
  let position=first,travelled=0,mode=0,interval=0,next=boundary(interval,mode),deltas=[];
  function drawTo(point){
    const delta=point.map((value,axis)=>value-position[axis]);
    if(delta.every(value=>value===0))return;
    deltas.push(delta);
    position=point;
    if(deltas.length===32)flush();
  }
  function flush(){
    if(deltas.length)frames.push(popOutDrawFrame(deltas));
    deltas=[];
  }
  for(const [index,length] of lengths.entries()){
    const start=points[index],end=points[index+1];
    while(next<=travelled+length&&next<perimeter){
      if(mode===0&&perimeter-next<=width(interval)){next=Infinity;break;}
      const offset=next-travelled;
      drawTo(start.map((coordinate,axis)=>Math.round(coordinate+(end[axis]-coordinate)*offset/length)));
      flush();
      mode=1-mode;
      frames.push(framed(setting[mode]));
      if(mode===0)interval++;
      next=boundary(interval,mode);
    }
    drawTo(end);
    travelled+=length;
  }
  flush();
  if(mode!==0||position.some((value,axis)=>value!==first[axis]))throw Error('The Pop Out contour did not finish closed at full cut setting.');
  // The captured output resets the setting immediately before the next contour.
  return frames;
}

export function compilePopOutPaths(paths,profile=POP_OUT_PROFILE){
  if(!Array.isArray(paths)||!paths.length||paths.length>9)throw Error('Pop Out requires one to nine actual sheet paths.');
  const occupied=[];
  const packets=[];
  let frames=[],size=0;
  const finalThreeStart=paths.length-Math.min(paths.length,3);
  for(const [index,points] of paths.entries())for(const frame of compileContour(
    normalizePath(points,occupied,profile.bounds),profile.retainingLength??sectionLength[1],
    profile.widerLeftBridges&&index>=4,profile.widerLeftTopBridges,
    profile.widerFinalThreeBridges&&index>=finalThreeStart,
    index>=finalThreeStart?profile.finalThreeBridgeWidth:undefined,
    index===paths.length-2?profile.cardTwoLeftBridgeWidth:undefined)){
    // Captured application writes carry complete records in small blocks.
    if(size+frame.length>128){packets.push(Buffer.concat(frames,size));frames=[];size=0;}
    frames.push(frame);
    size+=frame.length;
  }
  if(size)packets.push(Buffer.concat(frames,size));
  return packets;
}
