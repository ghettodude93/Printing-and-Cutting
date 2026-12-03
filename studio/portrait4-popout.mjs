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

const wideProfiles={forward:WIDE_POP_OUT_PROFILE,reverse:REVERSE_POP_OUT_PROFILE,'top-row-speed2':TOP_ROW_SPEED2_POP_OUT_PROFILE};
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

function compileContour(points){
  const [first]=points;
  const frames=[framed(setting[0]),framed(`M${first}`)];
  const lengths=points.slice(1).map(([feed,carriage],index)=>
    Math.hypot(feed-points[index][0],carriage-points[index][1]));
  const perimeter=lengths.reduce((sum,length)=>sum+length,0);
  if(perimeter<=sectionLength[0]+sectionLength[1])throw Error('The Pop Out contour is too short to retain.');
  let position=first,travelled=0,mode=0,next=sectionLength[0],deltas=[];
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
      if(mode===0&&perimeter-next<=sectionLength[1]){next=Infinity;break;}
      const offset=next-travelled;
      drawTo(start.map((coordinate,axis)=>Math.round(coordinate+(end[axis]-coordinate)*offset/length)));
      flush();
      mode=1-mode;
      frames.push(framed(setting[mode]));
      next+=sectionLength[mode];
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
  for(const points of paths)for(const frame of compileContour(normalizePath(points,occupied,profile.bounds))){
    // Captured application writes carry complete records in small blocks.
    if(size+frame.length>128){packets.push(Buffer.concat(frames,size));frames=[];size=0;}
    frames.push(frame);
    size+=frame.length;
  }
  if(size)packets.push(Buffer.concat(frames,size));
  return packets;
}
