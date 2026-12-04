import {execFileSync} from 'node:child_process';
import {createStudio} from './server.mjs';
import {pythonExecutable} from './python-runtime.mjs';

let app,stopping=false;
async function stop(){
  if(stopping)return;
  stopping=true;
  try{if(app)await app.close();}
  finally{process.exit(0);}
}

try{
  const python=pythonExecutable();
  execFileSync(python,['-c','import PIL, reportlab, numpy'],
    {stdio:'pipe',timeout:12000,windowsHide:true});
  app=createStudio({runner:{python}});
  const address=await app.listen();
  console.log('CARD_STUDIO_URL='+address);
  process.stdin.resume();
  process.stdin.once('data',stop);
  process.stdin.once('end',stop);
  process.on('SIGINT',stop);
  process.on('SIGTERM',stop);
}catch(e){
  console.error('Card Studio startup failed. Check Node.js 22.13+, Python, requirements.txt and library access. '+e.message);
  process.exitCode=1;
}
