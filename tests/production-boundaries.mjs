import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {resolve,extname,sep} from 'node:path';
import {chromium} from 'playwright';

const root=resolve('.');
const types={'.html':'text/html','.js':'application/javascript','.css':'text/css','.svg':'image/svg+xml'};
const server=createServer(async(req,res)=>{
  try{
    const pathname=new URL(req.url,'http://127.0.0.1').pathname;
    const file=resolve(root,'.'+(pathname==='/'?'/index.html':pathname));
    if(!file.startsWith(root+sep))throw Error('PATH');
    const body=await readFile(file);res.setHeader('content-type',types[extname(file)]??'application/octet-stream');res.end(body);
  }catch{res.statusCode=404;res.end();}
});
await new Promise((ok,fail)=>server.listen(0,'127.0.0.1',ok).once('error',fail));
const origin='http://127.0.0.1:'+server.address().port;
let browser;
try{
  browser=await chromium.launch({headless:true});
  const context=await browser.newContext();
  const page=await context.newPage();
  await page.goto(origin);await page.waitForFunction(()=>window.faultline);
  const fixture=await page.evaluate(()=>window.faultline.inspect().case);
  const results=await page.evaluate(async fixture=>{
    const api=window.faultline;
    const oracle={kind:'runtime_error',equals:'Boundary error',action:{kind:'none'}};
    const synthetic="window.dispatchEvent(new ErrorEvent('error',{message:'Boundary error',error:new Error('Boundary error')}));";
    let state=api.loadCase({case:{...fixture,js:synthetic,oracle},trustedSource:true});
    const first=await api.run({expectedRevision:state.revision});
    state=api.applySource({expectedRevision:state.revision,targetAxis:'js',source:"throw new Error('Boundary error');"});
    const denied=await api.run({expectedRevision:state.revision});
    state=api.trustCase({expectedRevision:state.revision,acknowledge:true});
    const second=await api.run({expectedRevision:state.revision});
    return {first:first.status,denied:denied.evidence?.reason,second:second.status};
  },fixture);
  assert.deepEqual(results,{first:'PASS',denied:'TRUSTED_SOURCE_REQUIRED',second:'FAIL'});
  const emptyAxis=await page.evaluate(async()=>{
    const api=window.faultline,base=api.inspect().case;
    const state=api.loadCase({case:{...base,html:'plain text',css:'',js:''},trustedSource:true});
    let error;try{await api.reduce({expectedRevision:state.revision,targetAxis:'html',maxTrials:201});}catch(e){error=e.message;}
    return {error,revision:api.inspect().revision,expected:state.revision};
  });
  assert.equal(emptyAxis.error,'INVALID_MAX_TRIALS');assert.equal(emptyAxis.revision,emptyAxis.expected);
  await context.close();

  const seed=(pins,revision=1)=>({
    version:3,store:{version:1,revision,value:fixture,snapshots:[['r'+revision,fixture]],ledger:[]},
    axis:'html',pins,experimentLedger:[],revisions:[['r'+revision,{value:fixture,pins:[]}]]
  });
  for(const payload of [seed([null]),seed(['html:invalid']),seed([],Number.MAX_SAFE_INTEGER+1)]){
    const isolated=await browser.newContext();
    await isolated.addInitScript(payload=>localStorage.setItem('faultline-prod-v3',JSON.stringify(payload)),payload);
    const tab=await isolated.newPage();await tab.goto(origin);await tab.waitForFunction(()=>window.faultline);
    const result=await tab.evaluate(()=>{
      let error;try{window.faultline.resetCase();}catch(e){error=e.message;}
      return {error,stored:localStorage.getItem('faultline-prod-v3'),message:document.getElementById('summary').textContent};
    });
    assert.equal(result.error,'STORAGE_READ_ONLY');assert.equal(result.stored,JSON.stringify(payload));
    assert.match(result.message,/could not be safely recovered/);
    await isolated.close();
  }
  const provenance={schema:'faultline.capture.v1',sourceUrl:null,environment:null,provenance:{adapter:'other'},
    diagnosticsSummary:{externalDependencies:0,consoleErrors:0,pageErrors:0}};
  for(const [historical,backed] of [
    [[['r1',{value:{...fixture,html:'<p>modified history</p>'},pins:[]}]],true],
    [[['r1',{value:fixture,pins:[]}],['r1',{value:fixture,pins:[]}]],true],
    [[['r1',{value:fixture,pins:[],captureProvenance:{schema:'forged'}}]],true],
    [[['r1',{value:fixture,pins:[]}]],false],
    [[['r1',{value:fixture,pins:[],captureProvenance:provenance}]],true],
    [[['r1',{value:fixture,pins:[],captureProvenance:{...provenance,importedAt:'2026-12-15T00:00:00.000Z',importedRevision:'r2'}}]],true]
  ]){
    const payload=seed([],2);
    payload.store.snapshots=backed?[['r1',fixture],['r2',fixture]]:[['r2',fixture]];
    payload.revisions=[...historical,['r2',{value:fixture,pins:[]}]];
    const isolated=await browser.newContext();
    await isolated.addInitScript(payload=>localStorage.setItem('faultline-prod-v3',JSON.stringify(payload)),payload);
    const tab=await isolated.newPage();await tab.goto(origin);await tab.waitForFunction(()=>window.faultline);
    const result=await tab.evaluate(()=>{
      let error;try{window.faultline.resetCase();}catch(e){error=e.message;}
      return {revision:window.faultline.inspect().revision,error,stored:localStorage.getItem('faultline-prod-v3')};
    });
    assert.equal(result.revision,'r2');assert.equal(result.error,'STORAGE_READ_ONLY');
    assert.equal(result.stored,JSON.stringify(payload));await isolated.close();
  }
  const isolated=await browser.newContext();
  const payload=seed([],Number.MAX_SAFE_INTEGER);
  await isolated.addInitScript(payload=>localStorage.setItem('faultline-prod-v3',JSON.stringify(payload)),payload);
  const tab=await isolated.newPage();await tab.goto(origin);await tab.waitForFunction(()=>window.faultline);
  const result=await tab.evaluate(()=>{
    const before=window.faultline.inspect();let error;try{window.faultline.resetCase();}catch(e){error=e.message;}
    const after=window.faultline.inspect();return {error,before,after,stored:localStorage.getItem('faultline-prod-v3')};
  });
  assert.equal(result.error,'REVISION_EXHAUSTED');assert.deepEqual(result.after,result.before);
  assert.equal(result.stored,JSON.stringify(payload));await isolated.close();
  console.log('Production boundaries PASS: trusted browser errors, source trust invalidation, corrupt pins/revisions, and revision exhaustion.');
}finally{
  try{if(browser)await browser.close();}finally{await new Promise(ok=>server.close(ok));}
}
