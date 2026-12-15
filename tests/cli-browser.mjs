import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {promisify} from 'node:util';
import {mkdtemp,writeFile,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createServer} from 'node:http';
import {chromium,firefox,webkit} from 'playwright';
import {WORKBENCH_CONTEXT_OPTIONS} from '../bin/playwright-context.mjs';

const browserName=process.env.FAULTLINE_TEST_BROWSER??'chromium';
const browserTypes={chromium,firefox,webkit};
assert.ok(Object.hasOwn(browserTypes,browserName),'unsupported test browser');

async function verifyServiceWorkerBlocked(){
  let workerRequests=0,workerEvents=0,browser;
  const server=createServer((request,response)=>{
    if(request.url==='/sw.js'){
      workerRequests++;response.setHeader('content-type','application/javascript');
      response.end("self.addEventListener('install',()=>self.skipWaiting());");return;
    }
    response.setHeader('content-type','text/html');response.end('<!doctype html><title>Service worker policy check</title>');
  });
  await new Promise((resolve,reject)=>server.listen(0,'127.0.0.1',resolve).once('error',reject));
  try{
    browser=await browserTypes[browserName].launch({headless:true});
    const context=await browser.newContext(WORKBENCH_CONTEXT_OPTIONS);
    context.on('serviceworker',()=>workerEvents++);
    const page=await context.newPage();await page.goto(`http://127.0.0.1:${server.address().port}/`);
    const registrations=await page.evaluate(async()=>{
      try{await navigator.serviceWorker.register('/sw.js');}catch{}
      return (await navigator.serviceWorker.getRegistrations()).length;
    });
    assert.equal(registrations,0);assert.equal(workerRequests,0);assert.equal(workerEvents,0);
    await context.close();
  }finally{
    try{if(browser)await browser.close();}finally{await new Promise(resolve=>server.close(resolve));}
  }
}

const execFileAsync=promisify(execFile);const cli=new URL('../bin/faultline.mjs',import.meta.url);
const dir=await mkdtemp(join(tmpdir(),'faultline-cli-browser-'));
const capture={
  schema:'faultline.capture.v1',capturedAt:'2026-09-11T00:00:00.000Z',
  source:{url:'http://127.0.0.1/profile',title:'Browser CLI fixture',html:'<label>Name <input id="name"></label><button id="save" aria-disabled="true">Save</button><section id="noise"><p>unrelated diagnostics</p></section>',css:'button{display:block} #noise{color:gray} section{margin:20px}',js:"const name=document.querySelector('#name'),save=document.querySelector('#save');name.addEventListener('input',()=>save.dataset.name=name.value);save.addEventListener('click',()=>save.setAttribute('aria-disabled',save.dataset.name==='alice'?'true':'false'));console.debug('unrelated');"},
  oracle:{kind:'dom_attribute',selector:'#save',property:'aria-disabled',equals:'true',action:{kind:'sequence',steps:[{kind:'set_value',selector:'#name',value:'alice'},{kind:'click',selector:'#save'}]},delayMs:0},
  environment:{browser:'chromium',playwrightVersion:'1.55.0',viewport:{width:1280,height:720}},
  provenance:{adapter:'@faultline/playwright-capture',testTitle:'browser CLI preserves failure',testFile:'tests/cli-browser.mjs'},
  diagnostics:{externalDependencies:[],consoleErrors:[],pageErrors:[]}
};
try{
  await verifyServiceWorkerBlocked();
  const input=join(dir,'capture.json'),out=join(dir,'report.json'),bundle=join(dir,'bundle.json');await writeFile(input,JSON.stringify(capture));
  const {stdout,stderr}=await execFileAsync(process.execPath,[fileURLToPath(cli),'analyze',input,'--trust-source','--browser',browserName,'--axes','html,css,js','--max-trials','80','--out',out,'--bundle',bundle],{encoding:'utf8',timeout:60000,maxBuffer:2*1024*1024});
  assert.equal(stderr,'');const inline=JSON.parse(stdout),report=JSON.parse(await readFile(out,'utf8')),exported=JSON.parse(await readFile(bundle,'utf8'));
  assert.equal(inline.schema,'faultline.ci-report.v1');assert.equal(report.final.status,'FAIL');assert.equal(report.containment.unexpectedNetworkRequests,0);assert.equal(report.containment.pageErrors,0);assert.equal(report.reductions.length,3);assert.ok(report.reductions.some(item=>item.afterBytes<item.beforeBytes),'at least one axis must be causally reduced');assert.ok(report.reductions.every(item=>item.afterBytes<=item.beforeBytes));assert.equal(exported.schema,'faultline.reproduction.v1');assert.equal(exported.payload.expected,'FAIL');assert.match(exported.payload.case.html,/save/);
  const verification=await execFileAsync(process.execPath,[fileURLToPath(cli),'verify',bundle,'--trust-source','--browser',browserName],{encoding:'utf8',timeout:60000,maxBuffer:2*1024*1024});
  const verified=JSON.parse(verification.stdout);assert.equal(verified.schema,'faultline.verification.v1');assert.equal(verified.status,'FAIL');assert.equal(verified.sha256,exported.sha256);
  await assert.rejects(execFileAsync(process.execPath,[fileURLToPath(cli),'verify',bundle],{encoding:'utf8',timeout:60000}),error=>error.code===4&&/TRUSTED_SOURCE_REQUIRED/.test(error.stderr));
  await assert.rejects(execFileAsync(process.execPath,[fileURLToPath(cli),'analyze',input],{encoding:'utf8',timeout:60000}),error=>error.code===4&&/TRUSTED_SOURCE_REQUIRED/.test(error.stderr));
  const tampered=join(dir,'tampered.json');await writeFile(tampered,JSON.stringify({...exported,payload:{...exported.payload,revision:'r999'}}));
  await assert.rejects(execFileAsync(process.execPath,[fileURLToPath(cli),'verify',tampered,'--trust-source'],{encoding:'utf8',timeout:60000}),error=>error.code===2&&/REPRODUCTION_DIGEST_MISMATCH/.test(error.stderr));
  console.log('FAULTLINE CLI browser PASS: reduction, evidence export, independent replay, trust checks and digest tamper rejection.');
}finally{await rm(dir,{recursive:true,force:true});}
