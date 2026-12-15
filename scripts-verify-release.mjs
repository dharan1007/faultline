import {createHash} from 'node:crypto';
import {lstat,readFile,readdir,realpath} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';

const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
const shaPattern=/^[0-9a-f]{40}$/;
const digestPattern=/^[0-9a-f]{64}$/;
function requireCondition(condition,code){if(!condition)throw new Error(code);}
async function inventory(root,relative=''){
  const entries=[];
  for(const item of await readdir(join(root,relative),{withFileTypes:true})){
    const path=relative?relative+'/'+item.name:item.name;
    requireCondition(!item.isSymbolicLink(),'SYMLINK_IN_RELEASE');
    if(item.isDirectory())entries.push(...await inventory(root,path));
    else{
      requireCondition(item.isFile(),'INVALID_RELEASE_ENTRY');
      const bytes=await readFile(join(root,...path.split('/')));
      entries.push({path:'/'+path,bytes:bytes.length,sha256:hash(bytes)});
    }
  }
  return entries.sort((a,b)=>a.path<b.path?-1:a.path>b.path?1:0);
}
export async function verifyReleaseTree(directory,expectedSha,expectedDigest){
  requireCondition(shaPattern.test(expectedSha??''),'EXPECTED_SHA_REQUIRED');
  if(expectedDigest!==undefined)requireCondition(digestPattern.test(expectedDigest),'INVALID_EXPECTED_DIGEST');
  const supplied=resolve(directory);
  requireCondition(!(await lstat(supplied)).isSymbolicLink(),'SYMLINK_IN_RELEASE');
  const root=await realpath(supplied),files=await inventory(root);
  const byPath=new Map(files.map(file=>[file.path,file]));
  const readJson=async path=>JSON.parse(await readFile(join(root,path),'utf8'));
  const release=await readJson('release.json'),manifest=await readJson('integrity.json');
  requireCondition(release.schemaVersion===1&&release.service==='faultline-webmcp'&&
    release.source?.sha===expectedSha&&release.source?.provenance==='source-bound'&&
    release.source?.verification?.headMatches===true&&release.source?.verification?.clean===true&&
    release.source?.verification?.trackedBytesMatch===true,
    'SOURCE_IDENTITY_MISMATCH');
  requireCondition(manifest.schemaVersion===1&&manifest.service===release.service&&
    manifest.version===release.version&&manifest.assets&&typeof manifest.assets==='object','INVALID_MANIFEST');
  const integrity=byPath.get('/integrity.json');
  requireCondition(release.evidence?.integrity?.path==='/integrity.json'&&
    release.evidence.integrity.sha256===integrity?.sha256&&release.evidence.integrity.bytes===integrity?.bytes,
    'INTEGRITY_DESCRIPTOR_MISMATCH');
  const assets=Object.entries(manifest.assets);
  requireCondition(files.length===assets.length+2,'UNEXPECTED_RELEASE_FILES');
  for(const [path,expected] of assets){
    requireCondition(/^\/[A-Za-z0-9_.\/-]+$/.test(path)&&!path.split('/').includes('..')&&
      path!=='/release.json'&&path!=='/integrity.json','INVALID_ASSET_PATH');
    const actual=byPath.get(path);
    requireCondition(actual&&actual.sha256===expected?.sha256&&actual.bytes===expected?.bytes,'ASSET_INTEGRITY_MISMATCH');
  }
  const buildSha256=hash(JSON.stringify(files));
  if(expectedDigest!==undefined)requireCondition(buildSha256===expectedDigest,'BUILD_DIGEST_MISMATCH');
  return {schema:'faultline.release-verification.v1',sourceSha:expectedSha,version:release.version,buildSha256,files};
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  const [directory,sha,digest,...extra]=process.argv.slice(2);
  try{
    requireCondition(directory&&sha&&!extra.length,'USAGE: node scripts-verify-release.mjs <directory> <sha> [build-sha256]');
    process.stdout.write(JSON.stringify(await verifyReleaseTree(directory,sha,digest),null,2)+'\n');
  }catch(error){process.stderr.write(String(error.message)+'\n');process.exitCode=1;}
}
