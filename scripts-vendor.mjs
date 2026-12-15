import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

// This file digest is pinned alongside the lockfile's package tarball SRI.
// The SRI covers the tarball, so it cannot directly verify an extracted file.
const ACORN_VERSION = '8.18.0';
const ACORN_SRI = 'sha512-lGq+9yr1/GuAWaVYIHRjvvySG5/4VfKIvC8EWxStPdcDh/Ka7FG3twP6v4d5BkravUilhIAsG4Qj83t02LWUPQ==';
const ACORN_MODULE_SHA256 = '953573b8fdab71599749ea5f2b33d3e760c2116178f9423ee7458dbe39d59453';
const sourcePath = 'node_modules/acorn/dist/acorn.mjs';
const targetPath = 'vendor/acorn.js';
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');

export function verifyAcornVendor({ materialize = false } = {}) {
  const lock = JSON.parse(readFileSync('package-lock.json', 'utf8'));
  const locked = lock.packages?.['node_modules/acorn'];
  if (locked?.version !== ACORN_VERSION || locked.integrity !== ACORN_SRI) {
    throw new Error('ACORN_LOCK_MISMATCH');
  }
  const installed = JSON.parse(readFileSync('node_modules/acorn/package.json', 'utf8'));
  if (installed.version !== ACORN_VERSION) throw new Error('ACORN_VERSION_MISMATCH');
  const source = readFileSync(sourcePath);
  if (sha256(source) !== ACORN_MODULE_SHA256) throw new Error('ACORN_MODULE_DIGEST_MISMATCH');
  if (materialize) {
    mkdirSync(dirname(targetPath), { recursive: true });
    if (!existsSync(targetPath) || !source.equals(readFileSync(targetPath))) writeFileSync(targetPath, source);
  }
  if (sha256(readFileSync(targetPath)) !== ACORN_MODULE_SHA256) throw new Error('ACORN_VENDOR_DIGEST_MISMATCH');
  return { version: ACORN_VERSION, sha256: ACORN_MODULE_SHA256, packageIntegrity: ACORN_SRI };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const verified = verifyAcornVendor({ materialize: true });
  console.log(`Browser parser verified: acorn ${verified.version}, sha256=${verified.sha256}`);
}
