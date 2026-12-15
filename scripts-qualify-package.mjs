import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {createRequire} from 'node:module';
import {mkdtemp,mkdir,readFile,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {capture} from './tests/qualification-fixture.mjs';

const execute=promisify(execFile);
const npmCli=process.env.npm_execpath;
assert.ok(npmCli,'Run through npm so the active npm CLI is explicit.');
const temporary=await mkdtemp(join(tmpdir(),'faultline-package-qualification-'));
const consumer=join(temporary,'consumer');
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
const run=async(args,cwd=process.cwd(),timeout=180000)=>execute(process.execPath,args,{cwd,timeout,maxBuffer:8*1024*1024,encoding:'utf8'});
try{
  await mkdir(consumer);
  await writeFile(join(consumer,'package.json'),JSON.stringify({name:'faultline-qualification-consumer',version:'1.0.0',private:true}));
  const packed=await run([npmCli,'pack','--ignore-scripts','--json','--pack-destination',temporary]);
  const [entry]=JSON.parse(packed.stdout);
  const archive=join(temporary,entry.filename);
  const archiveSha256=hash(await readFile(archive));
  await run([npmCli,'install','--ignore-scripts','--no-audit','--no-fund','--prefix',consumer,archive]);
  const require=createRequire(join(consumer,'package.json'));
  const captureModule=await import(pathToFileURL(require.resolve('faultline-webmcp/capture')).href);
  const reducer=await import(pathToFileURL(require.resolve('faultline-webmcp/reducer')).href);
  const adapter=await import(pathToFileURL(require.resolve('faultline-webmcp/playwright-capture')).href);
  assert.equal(typeof captureModule.normalizeCaptureArtifact,'function');
  assert.ok(reducer.semanticUnits('html',capture.source.html).length>0);
  assert.ok(Object.keys(adapter).length>0);
  const cli=join(consumer,'node_modules','faultline-webmcp','bin','faultline.mjs');
  const input=join(temporary,'capture.json'),bundle=join(temporary,'reproduction.json');
  await writeFile(input,JSON.stringify(capture));
  const help=await run([cli,'--help'],consumer);assert.match(help.stdout,/analyze/);
  for(const command of ['validate','inspect']){
    const result=await run([cli,command,input],consumer);assert.ok(JSON.parse(result.stdout));
    assert.equal(result.stdout.includes(capture.source.js),false);
  }
  const missing=await run([cli,'analyze',input],consumer).then(()=>null,error=>error);
  assert.equal(missing?.code,4);assert.match(missing.stderr,/TRUSTED_SOURCE_REQUIRED/);
  const analyzed=await run([cli,'analyze',input,'--trust-source','--axes','html','--max-trials','20','--bundle',bundle],consumer);
  assert.equal(JSON.parse(analyzed.stdout).final.status,'FAIL');
  const reproduction=JSON.parse(await readFile(bundle,'utf8'));
  const engines=[];
  for(const browser of ['chromium','firefox','webkit']){
    const result=await run([cli,'verify',bundle,'--trust-source','--browser',browser],consumer);
    assert.equal(JSON.parse(result.stdout).status,'FAIL');engines.push(browser);
  }
  reproduction.payload.evidence.actual='tampered';
  reproduction.sha256=hash(JSON.stringify(reproduction.payload));
  await writeFile(bundle,JSON.stringify(reproduction));
  const tampered=await run([cli,'verify',bundle,'--trust-source'],consumer).then(()=>null,error=>error);
  assert.equal(tampered?.code,3);assert.match(tampered.stderr,/IDENTITY_MISMATCH/);
  console.log(JSON.stringify({schema:'faultline.installed-qualification.v1',package:entry.name,version:entry.version,archiveSha256,exports:true,validation:true,inspection:true,trustRejection:true,analysis:true,replayEngines:engines,tamperRejection:true}));
}finally{await rm(temporary,{recursive:true,force:true});}
