import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { appendFile, copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const script = new URL('../scripts-vendor.mjs', import.meta.url);

test('parser staging verifies the locked dependency and staged bytes', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'faultline-vendor-'));
  const source = join(directory, 'node_modules', 'acorn', 'dist', 'acorn.mjs');
  const target = join(directory, 'vendor', 'acorn.js');
  const invoke = () => spawnSync(process.execPath, [fileURLToPath(script)], { cwd: directory, encoding: 'utf8' });
  const verify = () => spawnSync(process.execPath, ['--input-type=module', '-e',
    `const {verifyAcornVendor}=await import(${JSON.stringify(script.href)});verifyAcornVendor();`
  ], { cwd: directory, encoding: 'utf8' });
  try {
    await mkdir(join(directory, 'node_modules', 'acorn', 'dist'), { recursive: true });
    for (const file of ['package-lock.json', 'node_modules/acorn/package.json', 'node_modules/acorn/dist/acorn.mjs']) {
      await copyFile(join(root, file), join(directory, file));
    }
    assert.equal(invoke().status, 0);
    assert.equal(verify().status, 0);
    assert.deepEqual(await readFile(target), await readFile(source));

    await appendFile(target, '\n');
    assert.match(verify().stderr, /ACORN_VENDOR_DIGEST_MISMATCH/);
    assert.equal(invoke().status, 0);

    await appendFile(source, '\n');
    assert.match(invoke().stderr, /ACORN_MODULE_DIGEST_MISMATCH/);
    await copyFile(join(root, 'node_modules/acorn/dist/acorn.mjs'), source);

    const lockPath = join(directory, 'package-lock.json');
    const lock = JSON.parse(await readFile(lockPath, 'utf8'));
    lock.packages['node_modules/acorn'].integrity = '';
    await writeFile(lockPath, JSON.stringify(lock));
    assert.match(invoke().stderr, /ACORN_LOCK_MISMATCH/);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
