import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const read=path=>readFileSync(path,'utf8');
test('production build includes runtime assets and integrity evidence',()=>{
  const build=read('scripts-build.mjs');
  for(const file of ['index.html','src/runtime.js','src/ui.js','src/reducer-engine.js','src/sandbox-policy.js','src/capture-contract.js','vendor/acorn.js'])assert.ok(build.includes(file));
  assert.match(build,/integrity\.json/);assert.match(build,/release\.json/);assert.match(build,/createHash\('sha256'\)/);
});
test('qualification workflow has read-only permissions and runs the release gates',()=>{
  const workflow=read('.github/workflows/qualify.yml');
  assert.match(workflow,/workflow_dispatch/);assert.match(workflow,/contents: read/);
  for(const command of ['npm ci --ignore-scripts','npm test','npm run check','npm run test:browser','npm run build','npm run sbom','npm run verify:package'])assert.ok(workflow.includes(command),command);
  assert.doesNotMatch(workflow,/secrets\.|deploy|promote|publish|contents: write/i);
});
test('release identity distinguishes source revision and verified clean state',()=>{
  const build=read('scripts-build.mjs');assert.match(build,/VERCEL_GIT_COMMIT_SHA/);assert.match(build,/GITHUB_SHA/);
  assert.match(build,/git/);assert.match(build,/unverified/);assert.match(build,/porcelain/);
});
