import {constants} from 'node:fs';
import {copyFile,mkdir,readFile,writeFile} from 'node:fs/promises';
import {resolve,dirname,join} from 'node:path';
import {verifyReleaseTree} from './scripts-verify-release.mjs';

const [source,destination,sha,digest,...extra]=process.argv.slice(2);
try{
  if(!source||!destination||!sha||!digest||extra.length)throw Error('USAGE: node scripts-stage-release.mjs <tree> <new-directory> <sha> <build-sha256>');
  const receipt=await verifyReleaseTree(source,sha,digest);
  // An existing destination is never overwritten. Promotion to a host is a separate owner action.
  const target=resolve(destination);
  await mkdir(target);
  for(const file of receipt.files){
    const relative=file.path.slice(1),output=join(target,...relative.split('/'));
    await mkdir(dirname(output),{recursive:true});
    await copyFile(join(resolve(source),...relative.split('/')),output,constants.COPYFILE_EXCL);
  }
  const verified=await verifyReleaseTree(target,sha,digest);
  process.stdout.write(JSON.stringify({schema:'faultline.staged-handoff.v1',sourceSha:sha,buildSha256:verified.buildSha256,files:verified.files.length})+'\n');
}catch(error){process.stderr.write(String(error.message)+'\n');process.exitCode=1;}
