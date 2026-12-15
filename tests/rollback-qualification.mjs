import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {resolve,extname,sep} from 'node:path';
import {chromium} from 'playwright';
import {verifyReleaseTree} from '../scripts-verify-release.mjs';

const [previous,previousSha,candidateSha,buildDigest]=process.argv.slice(2);
assert.ok(previous&&previousSha&&candidateSha&&buildDigest,'Previous tree and both exact identities are required.');
const current=resolve('public'),old=resolve(previous);
const candidate=await verifyReleaseTree(current,candidateSha,buildDigest);
const readJson=async(root,file)=>JSON.parse(await readFile(resolve(root,file),'utf8'));
const oldRelease=await readJson(old,'release.json'),oldManifest=await readJson(old,'integrity.json');
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
assert.equal(oldRelease.source.sha,previousSha);
assert.equal(oldRelease.source.provenance,'source-bound');
assert.equal(hash(await readFile(resolve(old,'integrity.json'))),oldRelease.evidence.integrity.sha256);
for(const [path,record] of Object.entries(oldManifest.assets)){
  const bytes=await readFile(resolve(old,'.'+path));
  assert.equal(hash(bytes),record.sha256);assert.equal(bytes.length,record.bytes);
}
let active=current;
const server=createServer(async(req,res)=>{
  try{
    const path=new URL(req.url,'http://127.0.0.1').pathname;
    const file=resolve(active,'.'+(path==='/'?'/index.html':path));
    if(!file.startsWith(active+sep))throw Error('PATH');
    res.setHeader('cache-control','no-store');
    res.setHeader('content-type',({'.js':'application/javascript','.html':'text/html','.json':'application/json','.css':'text/css'})[extname(file)]??'application/octet-stream');
    res.end(await readFile(file));
  }catch{res.statusCode=404;res.end();}
});
await new Promise((ok,fail)=>server.listen(0,'127.0.0.1',ok).once('error',fail));
let browser;
try{
  browser=await chromium.launch({headless:true});
  const page=await browser.newPage();
  const origin='http://127.0.0.1:'+server.address().port;
  await page.goto(origin);await page.waitForFunction(()=>window.faultline);
  const saved=await page.evaluate(()=>{
    const api=window.faultline,state=api.inspect();
    const edited=api.applySource({expectedRevision:state.revision,targetAxis:'html',source:state.case.html+'\n<!-- rollback qualification -->'});
    return {revision:edited.revision,case:edited.case,pins:edited.pins};
  });
  const observations=[];
  for(const [directory,sha] of [[old,previousSha],[current,candidateSha]]){
    active=directory;
    const response=await page.request.get(origin+'/release.json');
    assert.equal((await response.json()).source.sha,sha);
    await page.reload();await page.waitForFunction(()=>window.faultline);
    const restored=await page.evaluate(()=>{const s=window.faultline.inspect();return {revision:s.revision,case:s.case,pins:s.pins};});
    assert.deepEqual(restored,saved);observations.push({sourceSha:sha,revision:restored.revision});
  }
  console.log(JSON.stringify({schema:'faultline.local-rollback.v1',candidateBuildSha256:candidate.buildSha256,previousSha,observations,scope:'local static byte switch and cooperating v3 storage; no hosted rollback'}));
}finally{try{if(browser)await browser.close();}finally{await new Promise(ok=>server.close(ok));}}
