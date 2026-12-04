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
  const cutterId='baa33ebb118780af90077a44e17900c0';
  let cutRequests=0;
  const guidedModes=[];
  const nativeCutter={available:true,bench:true,
    discover:async()=>({devices:[{id:cutterId,model:'Portrait 4 fixture'}],bench:true,message:'Fixture ready.'}),
    discoverPopOut:async()=>[{id:cutterId}],
    probePopOut:async device=>({device,firmware:'Portrait 4 V1.05',status:'unloaded'}),
    sessionPopOut:async(job,mode,_signal,work)=>{
      assert.deepEqual(job.tool,{depth:5,force:20,speed:3,passes:1});
      assert.equal(job.paths.length,7);
      assert.match(job.profile,/-wide-reverse$/);
      guidedModes.push(mode);
      return work({registerPopOut:async()=>true,cutPopOut:async()=>({observed:true})});
    },
    session:async(id,_signal,work)=>{
      assert.equal(id,cutterId);
      return work({firmware:async()=>'Portrait 4 V1.05',status:async()=>'ready',
        checkBlade:async job=>({commandedDepth:job.tool.depth,depthReadback:false}),
        register:async()=>true,cut:async()=>{cutRequests++;return {observed:true};}});
    }};
  app=createStudio({library:dir,seed:false,status:{available:false},runner:{python},accessEnvironment:{},nativeCutter,
    listPrinters:async()=>[{name:'Epson ET-2900 fixture',driver:'Fixture driver'}]});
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
  assert.equal(await page.getByText('Advanced Settings — Optional',{exact:true}).locator('..').getAttribute('open'),null);
  assert.equal(await page.locator('[name=cut_layout] option').count(),7);
  await page.locator('[name=cut_layout]').selectOption('artwork');
  await page.getByRole('button',{name:'Prepare final artwork preview'}).click();
  const artwork=page.getByRole('link',{name:'Preview final artwork PDF'});
  await artwork.waitFor();
  assert.equal((await page.request.get(host+await artwork.getAttribute('href'))).headers()['content-type'],'application/pdf');
  await page.getByText(/Competing artwork splits the available gaps/).waitFor();
  await page.locator('[name=cut_layout]').selectOption('9');
  await page.getByText('Showing an alternative with 8.',{exact:false}).waitFor();
  assert.equal(await page.locator('#print-form [type=submit]').isDisabled(),true);
  await page.getByRole('button',{name:'Use 8 cards'}).click();
  await page.getByText('8 per full sheet',{exact:false}).waitFor();
  await page.getByRole('button',{name:'Zoom in'}).click();
  assert.equal(await page.locator('.cut-sheet-viewport.zoom-1').count(),1);
  await page.getByRole('button',{name:'Fit to page'}).click();
  await page.locator('[name=cut_layout]').selectOption('6');
  await page.getByText('6 per full sheet',{exact:false}).waitFor();
  await page.locator('#print-preview svg image').first().waitFor();
  const aligned=await page.locator('#print-preview svg image').evaluateAll(images=>images.every(image=>{
    const trim=image.nextElementSibling.getBBox(),art=image.getBBox(),transform=image.transform.baseVal.consolidate().matrix;
    const corners=[[art.x,art.y],[art.x+art.width,art.y],[art.x,art.y+art.height],[art.x+art.width,art.y+art.height]]
      .map(([x,y])=>new DOMPoint(x,y).matrixTransform(transform));
    const xs=corners.map(p=>p.x),ys=corners.map(p=>p.y);
    return [[Math.min(...xs),trim.x],[Math.max(...xs),trim.x+trim.width],
      [Math.min(...ys),trim.y],[Math.max(...ys),trim.y+trim.height]].every(([a,b])=>Math.abs(a-b)<.0001);
  }));
  assert.equal(aligned,true);
  if(process.env.CARD_STUDIO_SCREENSHOT)await page.screenshot({path:process.env.CARD_STUDIO_SCREENSHOT});
  await page.locator('#print-form [type=submit]').click();
  await artwork.waitFor({state:'hidden'});
  await page.getByText('Sheet 1',{exact:true}).waitFor();
  await page.getByRole('button',{name:'Confirm printed',exact:true}).first().click();
  await page.getByRole('button',{name:'Confirm loaded and oriented',exact:true}).first().click();
  await page.getByText('Sheet diagnostics',{exact:true}).first().click();
  await page.getByRole('button',{name:'Simulate Scan & Cut',exact:true}).first().click();
  await page.getByText('Sheet diagnostics',{exact:true}).first().click();
  await page.getByText('simulated cut complete',{exact:true}).waitFor();
  await mode.selectOption('standard');
  assert.equal(await page.locator('[name=gap]').inputValue(),'3');
  page.on('dialog',dialog=>dialog.accept(dialog.type()==='prompt'?
    (dialog.message().includes('largest absolute')?'0.1':'Fixture edges and alignment measured'):''));
  await page.keyboard.press('Escape');
  await page.getByRole('link',{name:'Settings',exact:true}).click();
  await page.getByRole('button',{name:'Check cutter',exact:true}).click();
  await page.getByRole('button',{name:'Authorize this cutter',exact:true}).click();
  await page.getByText('Authorized cutter connected',{exact:true}).waitFor();
  assert.equal(await page.locator('[name=cut_native_depth]').inputValue(),'5');
  assert.equal(await page.locator('[name=cut_native_force]').inputValue(),'20');
  await page.locator('[name=productionMode]').selectOption('cut');
  await page.getByRole('button',{name:'Save defaults',exact:true}).click();
  await page.getByText('Settings saved to your library.',{exact:true}).waitFor();
  await page.getByRole('link',{name:'Calibration Center',exact:true}).click();
  await page.getByRole('button',{name:'Adjust AutoBlade',exact:true}).click();
  await page.getByText(/Commanded depth 2/).waitFor();
  await page.getByRole('button',{name:'Confirm the depth indicator',exact:true}).click();
  await page.getByText('Physical depth indication recorded.',{exact:true}).waitFor();
  await page.getByRole('button',{name:'Prepare Test',exact:true}).click();
  const proof=page.getByTitle('Calibration test preview',{exact:true});
  await proof.waitFor();
  const firstProof=await proof.getAttribute('src');
  assert.ok(firstProof.includes('/api/calibration/pdf/'));
  await page.getByRole('button',{name:'Prepare Test',exact:true}).click();
  assert.equal(await proof.getAttribute('src'),firstProof);
  await page.locator('[name=test_kind]').selectOption('single');
  await page.getByRole('button',{name:'Prepare Test',exact:true}).click();
  await page.getByRole('button',{name:'Open cutter test',exact:true}).click();
  await page.getByRole('button',{name:'Confirm printed',exact:true}).click();
  await page.getByRole('button',{name:'Confirm loaded and oriented',exact:true}).click();
  await page.getByRole('button',{name:'Native registration only',exact:true}).click();
  await page.getByText(/Optical registration acknowledged/).waitFor();
  assert.equal(cutRequests,0);
  await page.getByRole('button',{name:'Native trial cut',exact:true}).click();
  await page.getByRole('button',{name:'Record measured cut',exact:true}).click();
  await page.getByText(/cut complete \(operator confirmed\)/).waitFor();
  assert.equal(cutRequests,1);
  await page.goto(host+'/#deck/'+id);
  await openPrint();
  await page.getByText('physical calibration required',{exact:false}).waitFor();
  assert.equal(await mode.inputValue(),'cut');
  assert.equal(await page.locator('[name=cut_layout]').inputValue(),'auto');
  assert.equal(await page.locator('[name=cut_native_depth]').inputValue(),'5');
  await page.setViewportSize({width:390,height:850});
  const layout=await page.locator('#print-form').evaluate(el=>({scroll:el.scrollWidth,width:el.clientWidth}));
  assert.ok(layout.scroll<=layout.width+2);
  await page.setViewportSize({width:1300,height:1000});
  await page.keyboard.press('Escape');
  const deck=app.store.deck(id);
  const bootstrap=await (await page.request.get(host+'/api/bootstrap')).json();
  const tray=await page.request.post(host+'/api/print-tray',{headers:{'X-Studio-Token':bootstrap.token},data:{
    items:[{version_id:deck.cards[0].active_version_id,art_set_id:deck.active_art_set_id,quantity:7}],
  }});
  assert.equal(tray.status(),201);
  await page.goto(host+'/#print');
  await page.getByRole('button',{name:'Print & Cut',exact:true}).click();
  await page.getByRole('heading',{name:'Ready to print'}).waitFor();
  await page.waitForFunction(()=>document.querySelector('.guided-pdf')?.naturalWidth===1020);
  if(process.env.CARD_STUDIO_GUIDED_SCREENSHOT)await page.screenshot({path:process.env.CARD_STUDIO_GUIDED_SCREENSHOT});
  const guidedPDF=await page.getByRole('link',{name:'Open printable PDF'}).getAttribute('href');
  assert.equal((await page.request.get(host+guidedPDF)).headers()['content-type'],'application/pdf');
  await page.getByRole('button',{name:'I have this printed sheet'}).click();
  assert.deepEqual(guidedModes,[]);
  await page.getByRole('button',{name:'Cut',exact:true}).click();
  await page.getByRole('heading',{name:'Cut complete'}).waitFor();
  await page.getByRole('button',{name:'Finish job'}).click();
  await page.getByRole('heading',{name:'Complete',exact:true}).waitFor();
  await page.getByRole('link',{name:'All sheets'}).click();
  await page.locator('.guided-saved').filter({hasText:'Accepted'}).first().waitFor();
  assert.deepEqual(guidedModes,['trial']);
  assert.deepEqual(browserErrors,[]);
  console.log('Print & Cut Edge workflow passed, including native queue controls against a protocol fixture.');
}finally{
  if(browser)await browser.close();
  if(app)await app.close();
  fs.rmSync(dir,{recursive:true,force:true});
}
