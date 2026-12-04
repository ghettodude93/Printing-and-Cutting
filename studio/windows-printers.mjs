import path from 'node:path';
import fs from 'node:fs/promises';
import os from 'node:os';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';

const run=promisify(execFile);
const powershell=()=>path.join(process.env.SystemRoot||'C:\\Windows','System32','WindowsPowerShell','v1.0','powershell.exe');

export async function windowsPrinters(){
  if(process.platform!=='win32')return [];
  const script=`$ErrorActionPreference='Stop'
    [Console]::OutputEncoding=[Text.Encoding]::UTF8
    $printers=@(Get-Printer -ErrorAction Stop | Sort-Object Name | Select-Object -First 100 Name,DriverName,@{n='Status';e={$_.PrinterStatus.ToString()}})
    ConvertTo-Json -InputObject $printers -Compress`;
  try{
    const {stdout}=await run(powershell(),['-NoProfile','-NonInteractive','-Command',script],
      {windowsHide:true,timeout:10000,maxBuffer:100000});
    return JSON.parse(stdout).map(({Name,DriverName,Status})=>({name:Name,driver:DriverName,status:Status}));
  }catch{throw Error('Windows could not list its print queues. Check the Print Spooler and the Epson driver.');}
}

async function withPrintPage(config,source,member,work){
  if(!member||member.size>100*1024*1024)throw Error('The saved PDF page is too large or unavailable.');
  const workspace=await fs.mkdtemp(path.join(os.tmpdir(),'card-studio-print-'));
  try{
    const pdf=path.join(workspace,'page.pdf'),request=path.join(workspace,'request.json');
    const handle=await fs.open(source,'r');
    try{
      const bytes=Buffer.alloc(member.size),{bytesRead}=await handle.read(bytes,0,bytes.length,member.offset);
      if(bytesRead!==bytes.length||!bytes.subarray(0,5).equals(Buffer.from('%PDF-')))throw Error('The original print page could not be read.');
      await fs.writeFile(pdf,bytes,{flag:'wx'});
    }finally{await handle.close();}
    await fs.writeFile(request,JSON.stringify({...config,pdf}),{flag:'wx'});
    return await work(request,workspace);
  }finally{await fs.rm(workspace,{recursive:true,force:true});}
}

export async function windowsPrint(root,config,source,member){
  if(process.platform!=='win32')throw Error('Direct printing requires Windows.');
  return withPrintPage(config,source,member,async request=>{
    try{
      const {stdout}=await run(powershell(),['-NoProfile','-NonInteractive','-ExecutionPolicy','RemoteSigned','-File',path.join(root,'deploy','windows','Print-Page.ps1'),request],
        {windowsHide:true,timeout:120000,maxBuffer:12000});
      return JSON.parse(stdout);
    }catch(error){
      const detail=String(error.stderr??'').split(/\r?\n/).find(line=>line.includes('Card Studio:'));
      throw Error(detail?.slice(detail.indexOf('Card Studio:')+13).trim().slice(0,240)||
        'Windows could not confirm print submission. Check the printer and its queue before retrying.');
    }
  });
}

export async function windowsPrintPreview(root,config,source,member){
  if(process.platform!=='win32')throw Error('The built-in PDF preview requires Windows.');
  return withPrintPage(config,source,member,async(request,workspace)=>{
    const raster=path.join(workspace,'preview.png');
    await run(powershell(),['-NoProfile','-NonInteractive','-ExecutionPolicy','RemoteSigned','-File',
      path.join(root,'deploy','windows','Print-Page.ps1'),request,'-ValidateOnly','-Preview','-RasterOutput',raster],
    {windowsHide:true,timeout:30000,maxBuffer:12000});
    return fs.readFile(raster);
  });
}

export async function captureWindowsPrinter(root,queue,{prompt=false}={}){
  if(process.platform!=='win32')throw Error('Windows driver settings are available only on Windows.');
  const workspace=await fs.mkdtemp(path.join(os.tmpdir(),'card-studio-printer-'));
  try{
    const request=path.join(workspace,'request.json');
    await fs.writeFile(request,JSON.stringify({queue}),{flag:'wx'});
    const {stdout}=await run(powershell(),[...(prompt?['-STA']:[]),'-NoProfile','-NonInteractive','-ExecutionPolicy','RemoteSigned','-File',
      path.join(root,'deploy','windows','Print-Page.ps1'),request,'-CaptureDriver',...(prompt?['-PromptDriver']:[])],
      {windowsHide:!prompt,timeout:prompt?180000:15000,maxBuffer:200000});
    return JSON.parse(stdout).data;
  }finally{await fs.rm(workspace,{recursive:true,force:true});}
}

export async function windowsPrintJob(root,config){
  if(process.platform!=='win32')throw Error('Print queue controls require Windows.');
  const workspace=await fs.mkdtemp(path.join(os.tmpdir(),'card-studio-queue-'));
  try{
    const request=path.join(workspace,'request.json');
    await fs.writeFile(request,JSON.stringify(config),{flag:'wx'});
    const {stdout}=await run(powershell(),['-NoProfile','-NonInteractive','-ExecutionPolicy','RemoteSigned','-File',
      path.join(root,'deploy','windows','Print-Page.ps1'),request,'-QueueAction'],{windowsHide:true,timeout:15000,maxBuffer:8000});
    return JSON.parse(stdout);
  }finally{await fs.rm(workspace,{recursive:true,force:true});}
}
