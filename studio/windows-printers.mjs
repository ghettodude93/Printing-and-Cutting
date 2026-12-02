import path from 'node:path';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';

const run=promisify(execFile);

export async function windowsPrinters(){
  if(process.platform!=='win32')return [];
  const powershell=path.join(process.env.SystemRoot||'C:\\Windows','System32','WindowsPowerShell','v1.0','powershell.exe');
  const script=`$ErrorActionPreference='Stop'
    [Console]::OutputEncoding=[Text.Encoding]::UTF8
    $printers=@(Get-Printer -ErrorAction Stop | Sort-Object Name | Select-Object -First 100 Name,DriverName)
    ConvertTo-Json -InputObject $printers -Compress`;
  try{
    const {stdout}=await run(powershell,['-NoProfile','-NonInteractive','-Command',script],
      {windowsHide:true,timeout:10000,maxBuffer:100000});
    return JSON.parse(stdout).map(({Name,DriverName})=>({name:Name,driver:DriverName}));
  }catch{throw Error('Windows could not list its print queues. Check the Print Spooler and the Epson driver.');}
}
