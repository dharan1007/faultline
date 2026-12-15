import {createServer} from 'node:http';
import {readFile,writeFile,mkdtemp,rm} from 'node:fs/promises';
import {resolve,extname,sep,join} from 'node:path';
import {tmpdir} from 'node:os';
import {promisify} from 'node:util';
import {execFile} from 'node:child_process';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
import {chromium,firefox,webkit} from 'playwright';

// Synthetic cases. Both servers bind exclusively to loopback on available ports.
const root=resolve('.');let sinkHits=0;
const sink=createServer((req,res)=>{sinkHits++;res.writeHead(204).end();});
const app=createServer(async(req,res)=>{
  try{
    const path=new URL(req.url,'http://127.0.0.1').pathname;
    if(!/^\/(?:index\.html|src\/[\w-]+\.js|vendor\/acorn\.js)?$/.test(path)){res.writeHead(404).end();return;}
    const file=resolve(root,'.'+(path==='/'?'/index.html':path));
    if(!file.startsWith(root+sep)){res.writeHead(403).end();return;}
    const body=await readFile(file);res.setHeader('content-type',extname(file)==='.js'?'text/javascript':'text/html');res.end(body);
  }catch{res.writeHead(404).end();}
});
const listen=server=>new Promise((ok,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',()=>ok(server.address().port));});
const close=server=>new Promise(ok=>server.close(ok));
const appPort=await listen(app),sinkPort=await listen(sink),origin=`http://127.0.0.1:${appPort}`;
const directory=await mkdtemp(join(tmpdir(),'faultline-remediation-'));
const execute=promisify(execFile);
const normal={html:'<button id="save" aria-disabled="true">Save</button>',css:'',js:"document.querySelector('#save').onclick=()=>document.querySelector('#save').setAttribute('aria-disabled','false');",oracle:{kind:'dom_attribute',selector:'#save',property:'aria-disabled',equals:'false',action:{kind:'click',selector:'#save'}}};
const navigation={html:'<main id="payload">Synthetic</main>',css:'',js:`Reflect.get(window,'location').href='http://127.0.0.1:${sinkPort}/sink'`,oracle:{kind:'dom_exists',selector:'#payload',equals:true,action:{kind:'none'}}};
const capture={schema:'faultline.capture.v1',source:{html:navigation.html,css:navigation.css,js:navigation.js},oracle:navigation.oracle,provenance:{adapter:'synthetic'}};
try{
  for(const [name,type] of [['chromium',chromium],['firefox',firefox],['webkit',webkit]]){
    const browser=await type.launch({headless:true});
    try{
      const context=await browser.newContext();const page=await context.newPage();
      await page.goto(origin);await page.waitForFunction(()=>Boolean(window.faultline));
      const result=await page.evaluate(async candidate=>{
        const state=window.faultline.loadCase({expectedRevision:window.faultline.inspect().revision,case:candidate});
        const run=await window.faultline.run({expectedRevision:state.revision});
        let importError;try{await window.faultline.importCapture({expectedRevision:state.revision,capture:{schema:'faultline.capture.v1',source:{html:candidate.html,css:candidate.css,js:candidate.js},oracle:candidate.oracle,provenance:{adapter:'synthetic'}}});}catch(e){importError=e.message;}
        return {state,run,importError,preview:document.querySelector('#preview').srcdoc};
      },navigation);
      assert.equal(result.state.sourceTrusted,false);assert.equal(result.run.status,'UNRESOLVED');
      assert.equal(result.run.evidence.reason,'TRUSTED_SOURCE_REQUIRED');assert.equal(result.importError,'TRUSTED_SOURCE_REQUIRED');
      assert.equal(result.preview.includes('Reflect.get'),false);assert.equal(sinkHits,0);
      const dynamicWorker=await page.evaluate(async port=>{
        const next={html:'<p id="target">Target</p>',css:'',js:`try{navigator['service'+'Worker'].register('http://127.0.0.1:${port}/worker.js').catch(()=>{});}catch{}`,oracle:{kind:'dom_exists',selector:'#target',equals:true,action:{kind:'none'}}};
        const state=window.faultline.loadCase({expectedRevision:window.faultline.inspect().revision,case:next,trustedSource:true});
        return window.faultline.run({expectedRevision:state.revision});
      },sinkPort);
      assert.equal(dynamicWorker.status,'UNRESOLVED');
      assert.equal(dynamicWorker.evidence.reason,'UNSAFE_NETWORK');
      assert.equal(dynamicWorker.evidence.capability,'service-worker');
      assert.equal(sinkHits,0);
      await page.evaluate(()=>{
        const candidate={html:'<p id="inline">Target</p><script>document.querySelector("#inline").dataset.executed="yes"</script>',css:'',js:'',oracle:{kind:'dom_exists',selector:'#inline',equals:true,action:{kind:'none'}}};
        window.faultline.loadCase({expectedRevision:window.faultline.inspect().revision,case:candidate,trustedSource:true});
      });
      const preview=page.frameLocator('#preview').locator('#inline');
      await preview.waitFor();assert.equal(await preview.getAttribute('data-executed'),null);
      await page.locator('#preview-run').click();
      await page.frameLocator('#preview').locator('#inline[data-executed="yes"]').waitFor();
      const artifact=await page.evaluate(async candidate=>{
        const state=window.faultline.loadCase({expectedRevision:window.faultline.inspect().revision,case:candidate,trustedSource:true});
        return window.faultline.exportEvidence({expectedRevision:state.revision});
      },normal);
      assert.equal(artifact.payload.expected,'FAIL');
      const second=await context.newPage();await second.goto(origin);await second.waitForFunction(()=>Boolean(window.faultline));
      const conflict=await second.evaluate(()=>{try{window.faultline.resetCase();return 'unexpected';}catch(e){return e.message;}});
      assert.equal(conflict,'STORAGE_READ_ONLY');await second.close();
      const file=join(directory,`${name}.json`);await writeFile(file,JSON.stringify(artifact));
      const cli=resolve('bin/faultline.mjs');
      const verified=await execute(process.execPath,[cli,'verify',file,'--trust-source','--browser',name],{timeout:60000});
      assert.equal(JSON.parse(verified.stdout).status,'FAIL');
      const tampered=structuredClone(artifact);tampered.payload.evidence.actual='changed';
      tampered.sha256=createHash('sha256').update(JSON.stringify(tampered.payload)).digest('hex');
      await writeFile(file,JSON.stringify(tampered));
      await assert.rejects(execute(process.execPath,[cli,'verify',file,'--trust-source','--browser',name],{timeout:60000}),e=>e.code===3&&/IDENTITY_MISMATCH/.test(e.stderr));
      await writeFile(file,JSON.stringify(capture));
      await assert.rejects(execute(process.execPath,[cli,'analyze',file,'--trust-source','--browser',name],{timeout:60000}),e=>e.code===4&&/SANDBOX_ESCAPE/.test(e.stderr));
      assert.equal(sinkHits,0,'CLI routing must prevent the loopback navigation request');
      await context.close();console.log(`Remediation ${name} ${browser.version()} PASS`);
    }finally{await browser.close();}
  }
  const browser=await chromium.launch({headless:true});
  try{
    const context=await browser.newContext();const page=await context.newPage();
    const legacy={state:{revision:'r7',value:normal,history:[]},axis:'html',pins:[],experimentLedger:[]};
    await page.addInitScript(legacy=>{
      if(!sessionStorage.getItem('seeded')){localStorage.setItem('faultline-prod-v2',JSON.stringify(legacy));sessionStorage.setItem('seeded','1');}
      const set=Storage.prototype.setItem;Storage.prototype.setItem=function(key,value){if(key==='faultline-prod-v3')throw new DOMException('quota','QuotaExceededError');return set.call(this,key,value);};
    },legacy);
    await page.goto(origin);await page.waitForFunction(()=>Boolean(window.faultline));
    await page.reload();await page.waitForFunction(()=>Boolean(window.faultline));
    const recovered=await page.evaluate(()=>({revision:window.faultline.inspect().revision,legacy:localStorage.getItem('faultline-prod-v2'),newState:localStorage.getItem('faultline-prod-v3')}));
    assert.equal(recovered.revision,'r7');assert.ok(recovered.legacy);assert.equal(recovered.newState,null);
    await context.close();console.log('Remediation quota migration PASS');
  }finally{await browser.close();}
}finally{await close(app);await close(sink);await rm(directory,{recursive:true,force:true});}
