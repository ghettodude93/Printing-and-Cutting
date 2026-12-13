import {pythonExecutable} from './python-runtime.mjs';
import fs from 'node:fs';import path from 'node:path';import {createHash} from 'node:crypto';import {execFile} from 'node:child_process';import {promisify} from 'node:util';
const run=promisify(execFile);
export const DEFAULT_BORDER={style:'black',width_mm:1.2};
// Real Magic scans (Scryfall/uploads) keep their own border; `corners` only chooses whether their
// transparent rounded corners print as paper or are filled black to a square 90° corner.
export const SCAN_SOURCES=['official','imported'];
export function borderSettings(value,{inherit=false}={}){
 if(value==null)return inherit?{}:{...DEFAULT_BORDER};if(typeof value!=='object'||Array.isArray(value))throw Error('Invalid outer border settings.');
 if(Object.keys(value).some(k=>!['style','width_mm','corners'].includes(k)))throw Error('Unknown outer border setting.');
 const corners=value.corners??(inherit?'inherit':'rounded');if(!['rounded','square',...(inherit?['inherit']:[])].includes(corners))throw Error('Choose rounded or square corners for original Magic scans.');
 // Decks store only the non-default square choice; cards store any explicit override of the deck.
 const extra=corners==='square'||(inherit&&corners==='rounded')?{corners}:{};
 const style=value.style??(inherit?'inherit':'black');if(inherit&&style==='inherit')return extra;
 if(!['none','black','classic','modern','white','silver','gold'].includes(style))throw Error('Choose a supported outer border.');
 const width_mm=Number(value.width_mm??(['classic','white','silver','gold'].includes(style)?2:1.2));if(!Number.isFinite(width_mm)||width_mm<0||width_mm>2.2)throw Error('Border width must be between 0 and 2.2 mm.');return style==='none'||width_mm===0?{style:'none',width_mm:0,...extra}:{style,width_mm,...extra};
}
const parsed=value=>typeof value==='string'?JSON.parse(value||'null'):value??null;
// Effective finish for one version: a card override wins per field (border style, scan corners) over its deck.
export function resolveBorder(sourceType,cardRaw,deckRaw){
 const card=borderSettings(parsed(cardRaw)||{},{inherit:true}),deck=borderSettings(parsed(deckRaw));
 if(SCAN_SOURCES.includes(sourceType))return (card.corners??deck.corners)==='square'?{style:'none',width_mm:0,corners:'square'}:{style:'none',width_mm:0};
 const chosen=card.style?card:deck;return {style:chosen.style,width_mm:chosen.width_mm};
}
export class BorderFinish{
 constructor(store,root,{python=pythonExecutable(root)}={}){Object.assign(this,{store,root,python});this.active=0;this.waiters=[];this.inflight=new Map();this.code=createHash('sha256').update(fs.readFileSync(path.join(root,'cardforge/borders.py'))).digest('hex');}
 settings(version){const card=this.store.get('SELECT * FROM cards WHERE id=?',version.card_id),deck=card&&this.store.get('SELECT * FROM decks WHERE id=?',card.deck_id);return resolveBorder(version.source_type,card?.border_settings,deck?.border_settings);}
 async image(version,{back=false,frame=false,settings:requestedSettings=null,thumbnail=false}={}){
  const face=back?JSON.parse(version.faces_json||'[]').find(f=>f.label==='back'):null,source=back?face?.[frame?'frame_path':'image_path']:version[frame?'frame_path':'image_path'];if(!source)return source;
  const scan=SCAN_SOURCES.includes(version.source_type),requested=requestedSettings||this.settings(version),settings=scan?(requested.corners==='square'?{style:'none',width_mm:0,corners:'square'}:{style:'none',width_mm:0}):requested;if(!thumbnail&&settings.style==='none'&&!(scan&&settings.corners==='square'))return source;
  const stat=fs.statSync(source),parsed=path.parse(source),reportPath=path.join(parsed.dir,parsed.name.replace(/\.frame$/i,'')+'.report.json'),report=fs.existsSync(reportPath)?JSON.parse(fs.readFileSync(reportPath,'utf8')):{};
  const metadata=typeof version.summary==='string'?JSON.parse(version.summary):version.summary||{},card=metadata.faces?.[back?1:0]||metadata.card_faces?.[back?1:0]||metadata;
  const key=createHash('sha256').update(JSON.stringify({source,size:stat.size,mtime:stat.mtimeMs,settings,code:this.code,report,card:{power:card.power,loyalty:card.loyalty},official:scan,frame,thumbnail})).digest('hex');const directory=path.join(this.store.directory,'border-cache');fs.mkdirSync(directory,{recursive:true});const destination=path.join(directory,key+(thumbnail?'.thumb.webp':'.png'));if(fs.existsSync(destination))return destination;if(this.inflight.has(key))return this.inflight.get(key);
  const task=(async()=>{if(this.active>=2)await new Promise(resolve=>this.waiters.push(resolve));this.active++;
   try{if(fs.existsSync(destination))return destination;const input=path.join(directory,key+'.json');fs.writeFileSync(input,JSON.stringify({source,destination,settings,report,card,official:scan,frame,thumbnail}));await run(this.python,[path.join(this.root,'cardforge/borders.py'),input],{timeout:60000,maxBuffer:1000000});return destination;}finally{this.active--;this.waiters.shift()?.();}
  })();this.inflight.set(key,task);try{return await task;}finally{this.inflight.delete(key);}
 }
 async version(version,{settings=this.settings(version)}={}){const image_path=await this.image(version,{settings}),faces=JSON.parse(version.faces_json||'[]');for(const face of faces)if(face.label==='back')face.image_path=await this.image(version,{back:true,settings});return {...version,image_path,faces_json:JSON.stringify(faces),border_settings:settings,original_image_path:version.image_path};}
 async entries(entries){return Promise.all(entries.map(async entry=>{const version=this.store.get('SELECT * FROM versions WHERE id=?',entry.id),finished=await this.version(version),back=JSON.parse(finished.faces_json).find(f=>f.label==='back')?.image_path||null;return {...entry,image_path:entry.image_path===version.image_path?finished.image_path:back,back_path:entry.back_path?back:null,border_settings:finished.border_settings,original_image_path:entry.image_path};}));}
}
