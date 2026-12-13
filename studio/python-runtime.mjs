import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const checkout=fileURLToPath(new URL('..',import.meta.url));

export function pythonExecutable(root=checkout){
  if(process.env.CARDFORGE_PYTHON)return process.env.CARDFORGE_PYTHON;
  if(process.platform==='win32'){
    const local=path.join(root,'.venv','Scripts','python.exe');
    return fs.existsSync(local)?local:'python.exe';
  }
  return 'python3';
}
