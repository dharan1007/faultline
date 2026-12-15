import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {capture} from './qualification-fixture.mjs';
const root=process.argv[2];assert.ok(root);
const read=async name=>JSON.parse(await readFile(join(root,name),'utf8'));
for(const name of ['report.json','opt-in-report.json']){
  const report=await read(name);
  assert.equal(report.schema,'faultline.ci-report.v1');
  assert.equal(report.final.status,'FAIL');
  assert.equal(report.containment.unexpectedNetworkRequests,0);
  const serialized=JSON.stringify(report);
  for(const source of Object.values(capture.source))assert.equal(serialized.includes(source),false);
}
assert.equal((await read('report.json')).browser,'chromium');
assert.equal((await read('opt-in-report.json')).browser,'firefox');
const bundle=await read('reproduction.json');
assert.equal(bundle.schema,'faultline.reproduction.v1');
assert.equal(bundle.payload.runner,'faultline-webmcp@0.9.1');
console.log('Synthetic Action output contracts PASS.');
