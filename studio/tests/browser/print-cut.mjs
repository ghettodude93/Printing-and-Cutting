// Optional browser check using local Playwright and installed Microsoft Edge.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createRequire} from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createStudio} from '../../server.mjs';

const require=createRequire(import.meta.url);
const {chromium}=require(process.env.CARD_STUDIO_PLAYWRIGHT||'playwright');
const python=process.env.CARDFORGE_PYTHON||'python3';
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'card-studio-browser-'));
let app,browser;
try{
  const image=path.join(dir,'synthetic.png');
  execFileSync(python,['-c','from PIL import Image; import sys; Image.new("RGB",(315,440),"navy").save(sys.argv[1])',image]);
  app=createStudio({library:dir,seed:false,status:{available:false},runner:{python},accessEnvironment:{}});
  const host=await app.listen(0);
  const {id,cards}=app.store.createDeck({name:'Browser QA'},[{name:'Synthetic card',quantity:7}]);
  app.store.addVersion(cards[0].id,{image_path:image,summary:{name:'Synthetic card'}});
  const browserOptions=process.env.CARD_STUDIO_EDGE?{executablePath:process.env.CARD_STUDIO_EDGE}:{channel:'msedge'};
  browser=await chromium.launch({...browserOptions,headless:true});
  const page=await browser.newPage({viewport:{width:1400,height:1150}});
  const browserErrors=[];
  page.on('pageerror',error=>browserErrors.push(error.message));
  await page.goto(host+'/#deck/'+id);
  async function openPrint(){
    await page.getByText('Synthetic card',{exact:true}).first().waitFor();
    await page.locator('[data-menu=deck-output] summary').click();
    await page.locator('[data-action=print-deck]').click();
  }
  await openPrint();
  await page.locator('#print-preview').getByText(/cards per sheet/).waitFor();
  const mode=page.locator('[name=production_mode]');
  assert.equal(await mode.inputValue(),'standard');
  await page.locator('[name=gap]').fill('3');
  await mode.selectOption('cut');
  await page.getByText('physical calibration required',{exact:false}).waitFor();
  assert.equal(await page.locator('[name=cut_layout] option').count(),6);
  await page.locator('[name=cut_layout]').selectOption('9');
  await page.getByText('The requested layout cannot fit',{exact:false}).waitFor();
  await page.locator('[name=cut_layout]').selectOption('6');
  await page.locator('#print-preview svg image').first().waitFor();
  if(process.env.CARD_STUDIO_SCREENSHOT)await page.screenshot({path:process.env.CARD_STUDIO_SCREENSHOT});
  await page.locator('#print-form [type=submit]').click();
  await page.getByText('Sheet 1',{exact:true}).waitFor();
  await page.getByRole('button',{name:'Confirm printed',exact:true}).first().click();
  await page.getByRole('button',{name:'Confirm loaded and oriented',exact:true}).first().click();
  await page.getByRole('button',{name:'Simulate Scan & Cut',exact:true}).first().click();
  await page.getByText('simulated cut complete',{exact:true}).waitFor();
  await mode.selectOption('standard');
  assert.equal(await page.locator('[name=gap]').inputValue(),'3');
  await mode.selectOption('cut');
  await page.locator('[data-cut-remember]').check();
  await page.reload();
  await openPrint();
  await page.getByText('physical calibration required',{exact:false}).waitFor();
  assert.equal(await mode.inputValue(),'cut');
  assert.deepEqual(browserErrors,[]);
  console.log('Print & Cut Edge workflow passed.');
}finally{
  if(browser)await browser.close();
  if(app)await app.close();
  fs.rmSync(dir,{recursive:true,force:true});
}
