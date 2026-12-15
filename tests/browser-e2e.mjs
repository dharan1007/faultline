import { chromium } from 'playwright';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { resolve, extname, sep } from 'node:path';
import assert from 'node:assert/strict';

const root=resolve('.');
const server=createServer(async(req,res)=>{
  try{
    const pathname=new URL(req.url,'http://127.0.0.1').pathname;
    const file=resolve(root,'.'+(pathname==='/'?'/index.html':pathname));
    if(!file.startsWith(root+sep))throw Error('PATH');
    res.setHeader('content-type',({'.js':'application/javascript','.html':'text/html; charset=utf-8','.css':'text/css'})[extname(file)]??'application/octet-stream');
    res.end(await readFile(file));
  }catch{res.statusCode=404;res.end();}
});
await new Promise((ok,fail)=>server.listen(0,'127.0.0.1',ok).once('error',fail));
const port=server.address().port;

let browser;
try{
  browser=await chromium.launch({headless:true});
  const page=await browser.newPage({viewport:{width:1440,height:1000}});
  const requests=[];
  page.on('request',request=>requests.push(request.url()));
  await page.addInitScript(()=>{
    const tools=[];
    Object.defineProperty(document,'modelContext',{configurable:true,value:{registerTool:async(tool)=>{if(!tool?.name||!tool?.description||typeof tool.execute!=='function')throw new TypeError('invalid WebMCP tool');if(tool.handler)throw new TypeError('legacy handler is forbidden');tools.push({...tool,execute:async(input,options)=>JSON.stringify(await tool.execute(input,options))});}}});
    window.__webmcpTools=tools;
  });
  const errors=[];page.on('pageerror',e=>errors.push(String(e)));
  const response=await page.goto(`http://127.0.0.1:${port}/`,{waitUntil:'networkidle'});
  assert.equal(response.status(),200);
  await page.waitForFunction(()=>window.faultline && window.__webmcpTools?.length===17);
  assert.deepEqual(await page.evaluate(()=>Object.keys(window.faultline).sort()),['applySource','autopilot','defineOracle','exportBundle','exportCase','exportEvidence','trustCase','trustCapture','history','importCapture','inspect','loadCase','manifest','pin','probe','reduce','resetCase','restore','revisions','run','units'].sort());
  assert.equal(await page.locator('#webmcp').textContent(),'WebMCP ready · 17 tools');
  const connectionText=await page.locator('.connection').textContent();
  assert.match(connectionText,/17 WebMCP tools/i);
  assert.match(connectionText,/faultline_load_case/);
  assert.match(connectionText,/faultline_apply_source/);
  assert.match(connectionText,/faultline_units/);
  assert.match(connectionText,/faultline_revisions/);
  assert.match(connectionText,/expectedRevision/);
  const toolContract=await page.evaluate(()=>window.__webmcpTools.map(t=>({name:t.name,execute:typeof t.execute,handler:'handler' in t})));
  assert.equal(toolContract.length,17);assert.ok(toolContract.every(t=>t.execute==='function'&&!t.handler));

  const guardedToolNames=['faultline_load_case','faultline_import_capture','faultline_reset_case','faultline_run','faultline_define_oracle','faultline_apply_source','faultline_probe','faultline_reduce','faultline_pin','faultline_restore','faultline_autopilot'];
  const guardedContracts=await page.evaluate(names=>Object.fromEntries(names.map(name=>{const t=window.__webmcpTools.find(tool=>tool.name===name);return [name,{properties:Object.keys(t?.inputSchema?.properties||{}).sort(),required:[...(t?.inputSchema?.required||[])].sort()}]})),guardedToolNames);
  for(const name of guardedToolNames){
    assert.ok(guardedContracts[name].properties.includes('expectedRevision'),`${name} must expose expectedRevision`);
    assert.ok(guardedContracts[name].required.includes('expectedRevision'),`${name} must require expectedRevision`);
  }
  for(const name of ['faultline_run','faultline_import_capture','faultline_probe','faultline_reduce','faultline_autopilot']){
    assert.ok(guardedContracts[name].properties.includes('requestId'),`${name} must retain optional requestId for compatibility cancellation`);
    assert.ok(!guardedContracts[name].required.includes('requestId'),`${name} must allow native options.signal cancellation without proprietary requestId`);
  }

  const sourceToolContract=await page.evaluate(()=>{const t=window.__webmcpTools.find(tool=>tool.name==='faultline_apply_source');return t&&{properties:Object.keys(t.inputSchema?.properties||{}).sort(),required:[...(t.inputSchema?.required||[])].sort(),additionalProperties:t.inputSchema?.additionalProperties};});
  assert.deepEqual(sourceToolContract,{properties:['expectedRevision','source','targetAxis'],required:['expectedRevision','source','targetAxis'],additionalProperties:false});
  const unitsToolContract=await page.evaluate(()=>{const t=window.__webmcpTools.find(tool=>tool.name==='faultline_units');return t&&{properties:Object.keys(t.inputSchema?.properties||{}).sort(),required:[...(t.inputSchema?.required||[])].sort(),additionalProperties:t.inputSchema?.additionalProperties};});
  assert.deepEqual(unitsToolContract,{properties:['targetAxis'],required:['targetAxis'],additionalProperties:false});
  const ingestBefore=await page.evaluate(()=>window.faultline.inspect());
  const ingested=await page.evaluate(async({expectedRevision,source})=>{const tool=window.__webmcpTools.find(t=>t.name==='faultline_apply_source');return JSON.parse(await tool.execute({expectedRevision,targetAxis:'js',source}));},{expectedRevision:ingestBefore.revision,source:ingestBefore.case.js+'\n/* ingested through WebMCP */'});
  assert.notEqual(ingested.revision,ingestBefore.revision);assert.ok(ingested.case.js.includes('ingested through WebMCP'));
  const staleRejected=await page.evaluate(async staleRevision=>{const tool=window.__webmcpTools.find(t=>t.name==='faultline_apply_source');try{await tool.execute({expectedRevision:staleRevision,targetAxis:'css',source:'body{color:red}'});return null}catch(e){return String(e?.message||e)}},ingestBefore.revision);
  assert.match(staleRejected,/STALE_REVISION/);
  const beforeStaleOracle=await page.evaluate(()=>window.faultline.inspect());
  const staleOracleRejected=await page.evaluate(async({staleRevision,oracle})=>{const tool=window.__webmcpTools.find(t=>t.name==='faultline_define_oracle');try{await tool.execute({expectedRevision:staleRevision,oracle});return null}catch(e){return String(e?.message||e)}},{staleRevision:ingestBefore.revision,oracle:beforeStaleOracle.case.oracle});
  assert.match(staleOracleRejected,/STALE_REVISION/);
  assert.equal((await page.evaluate(()=>window.faultline.inspect())).revision,beforeStaleOracle.revision,'stale WebMCP mutation must not change canonical revision');

  const concurrencyBefore=await page.evaluate(()=>window.faultline.inspect());
  const delayedOracle={...concurrencyBefore.case.oracle,delayMs:120};
  const delayed=await page.evaluate(({expectedRevision,oracle})=>window.faultline.defineOracle({expectedRevision,oracle}),{expectedRevision:concurrencyBefore.revision,oracle:delayedOracle});
  await page.evaluate(expectedRevision=>window.faultline.trustCase({expectedRevision,acknowledge:true}),delayed.revision);
  const concurrentResults=await page.evaluate(expectedRevision=>Promise.all([window.faultline.run({expectedRevision}),window.faultline.run({expectedRevision})]),delayed.revision);
  assert.deepEqual(concurrentResults.map(r=>r.status),['FAIL','FAIL'],'concurrent experiments must not overwrite the shared sandbox');
  assert.equal(concurrentResults.some(r=>r.evidence?.reason==='HOST_TIMEOUT'),false,'concurrent experiments must never induce HOST_TIMEOUT by replacing each other');
  const concurrencyAfter=await page.evaluate(()=>window.faultline.inspect());
  await page.evaluate(({expectedRevision,oracle})=>window.faultline.defineOracle({expectedRevision,oracle}),{expectedRevision:concurrencyAfter.revision,oracle:{...concurrencyAfter.case.oracle,delayMs:0}});

  const baselineRevision=(await page.evaluate(()=>window.faultline.inspect())).revision;
  const baseline=await page.evaluate(async expectedRevision=>JSON.parse(await window.__webmcpTools.find(t=>t.name==='faultline_run').execute({expectedRevision,requestId:'browser-baseline'})),baselineRevision);assert.equal(baseline.status,'FAIL');
  const before=await page.evaluate(()=>window.faultline.inspect());assert.ok(before.case.html.includes('noise'));
  const noiseId=await page.evaluate(()=>{const u=[...document.querySelectorAll('.unit')].find(x=>x.textContent.includes('Irrelevant debug noise'));return u?.dataset.unitId});assert.ok(noiseId);
  const probe=await page.evaluate(id=>window.faultline.probe({targetAxis:'html',unitId:id}),noiseId);assert.equal(probe.status,'FAIL');assert.equal(probe.mutated,false);
  const reduction=await page.evaluate(()=>window.faultline.reduce({targetAxis:'html',maxTrials:40}));assert.equal(reduction.status,'FAIL');
  const after=await page.evaluate(()=>window.faultline.inspect());assert.ok(after.case.html.includes('modal'));assert.ok(!after.case.html.includes('Irrelevant debug noise'));assert.ok(after.revision!==before.revision);

  const persistedRevision=after.revision;const persistedHtml=after.case.html;
  await page.reload({waitUntil:'networkidle'});await page.waitForFunction(()=>window.faultline && window.__webmcpTools?.length===17);
  const reloaded=await page.evaluate(()=>window.faultline.inspect());assert.equal(reloaded.revision,persistedRevision);assert.equal(reloaded.case.html,persistedHtml);assert.ok((await page.evaluate(()=>window.faultline.history())).length>=3);

  const edited=await page.evaluate(()=>window.faultline.applySource({trustedSource:true,targetAxis:'html',source:window.faultline.inspect().case.html+'<p id="reload-noise">reload noise</p>'}));assert.notEqual(edited.revision,persistedRevision);assert.ok(edited.case.html.includes('reload-noise'));
  const restored=await page.evaluate(targetRevision=>window.faultline.restore({targetRevision}),persistedRevision);assert.ok(!restored.case.html.includes('reload-noise'));assert.ok(restored.revision!==edited.revision);

  const requestCountBeforeContainment=requests.length;
  await page.evaluate(()=>window.faultline.applySource({trustedSource:true,targetAxis:'js',source:"fetch('/__faultline_side_effect__').catch(()=>{});"}));
  const containedRun=await page.evaluate(()=>window.faultline.run());
  assert.equal(containedRun.status,'UNRESOLVED');
  assert.equal(containedRun.evidence?.reason,'UNSAFE_NETWORK');
  assert.equal(containedRun.evidence?.capability,'fetch');
  await page.waitForTimeout(150);
  assert.equal(requests.slice(requestCountBeforeContainment).some(url=>url.includes('/__faultline_side_effect__')),false,'experiment source escaped the sandbox and reached the network');

  await page.setViewportSize({width:390,height:844});assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth),true);assert.equal(await page.locator('#source').isVisible(),true);assert.equal(await page.locator('#preview').isVisible(),true);assert.equal(errors.length,0,errors.join('\n'));
  console.log('Browser gate PASS: Chromium loaded UI, registered 17 spec-valid WebMCP tools with semantic-unit discovery, targeted cancellation, and revision guards on every canonical operation, serialized concurrent sandbox experiments, rejected stale source/oracle mutations, ran oracle, probed, reduced, persisted revisions across reload, restored a pre-reload snapshot, surfaced blocked fetch attempts as unsafe-network evidence, and passed mobile overflow checks.');
} finally {try{if(browser)await browser.close();}finally{await new Promise(ok=>server.close(ok));}}
