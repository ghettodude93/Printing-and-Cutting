import {pythonExecutable} from './python-runtime.mjs';
import crypto from 'node:crypto';import fs from 'node:fs';import path from 'node:path';import {execFile} from 'node:child_process';import {promisify} from 'node:util';
const run=promisify(execFile);
// User-supplied illustrations: decoded from data URLs, checked by file signature, saved with provenance.
export const MAX_ART_UPLOAD_BYTES=30*1024*1024;
export const ART_UPLOAD_BODY_LIMIT=90*1024*1024;
const signature=bytes=>bytes.length>12&&bytes[0]===0x89&&bytes.subarray(1,4).toString('latin1')==='PNG'?'.png':bytes.length>3&&bytes[0]===0xff&&bytes[1]===0xd8&&bytes[2]===0xff?'.jpg':bytes.length>12&&bytes.subarray(0,4).toString('latin1')==='RIFF'&&bytes.subarray(8,12).toString('latin1')==='WEBP'?'.webp':'';
export function decodeArtUpload(upload,label='Artwork'){
 const item=typeof upload==='string'?{data:upload}:upload;
 if(!item||typeof item.data!=='string')throw Error(`${label}: choose a PNG, JPEG or WebP image.`);
 const match=/^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/=\s]+)$/.exec(item.data);if(!match)throw Error(`${label}: upload a PNG, JPEG or WebP image.`);
 const bytes=Buffer.from(match[2],'base64');if(!bytes.length)throw Error(`${label} is empty.`);if(bytes.length>MAX_ART_UPLOAD_BYTES)throw Error(`${label} exceeds ${MAX_ART_UPLOAD_BYTES/1024/1024} MB.`);
 const ext=signature(bytes);if(!ext)throw Error(`${label} is not a valid PNG, JPEG or WebP file.`);
 const name=String(item.name||'').replace(/[\u0000-\u001f\\/]/g,'').slice(0,180)||'artwork'+ext;
 return {bytes,ext,name,sha256:crypto.createHash('sha256').update(bytes).digest('hex')};
}
// Expected illustration count: one per face for double-faced layouts, otherwise one.
export const illustratedFaces=metadata=>['transform','modal_dfc'].includes(metadata?.layout)?2:1;
// Writes originals as uploaded-art-N.source.ext, then prepares print-ready copies (upscaled only when below the art window).
export async function saveArtUploads(uploads,directory,{root,python=pythonExecutable(root)}){
 fs.mkdirSync(directory,{recursive:true});
 const sources=uploads.map((upload,i)=>{const file=path.join(directory,`uploaded-art-${i}.source${upload.ext}`);fs.writeFileSync(file,upload.bytes);return file;});
 let stdout;try{({stdout}=await run(python,[path.join(root,'studio/prepare_upload.py'),...sources],{timeout:120000,maxBuffer:1000000}));}
 catch(e){const reason=String(e.stderr||e.message).trim().split('\n').at(-1).replace(/^\w+(Error|Exception):\s*/,'');throw Error('Could not read the uploaded artwork: '+reason);}
 return JSON.parse(stdout.trim().split('\n').at(-1)).map((info,i)=>({face_index:i,path:info.prepared,sha256:info.prepared_sha256,original_name:uploads[i].name,original_path:info.source,original_sha256:info.source_sha256,native_dimensions:info.native_dimensions,prepared_dimensions:info.prepared_dimensions,upscaled:info.upscaled,scale_factor:info.scale_factor,method:info.method}));
}
