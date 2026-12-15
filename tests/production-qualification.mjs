import {spawnSync} from 'node:child_process';

function run(file,env={}){
  const result=spawnSync(process.execPath,[file],{
    stdio:'inherit',env:{...process.env,...env},timeout:180000
  });
  if(result.error||result.status!==0){
    console.error(file,result.error?.message??('exit '+result.status));
    process.exit(result.status||1);
  }
}
run('tests/production-boundaries.mjs');
for(const browser of ['chromium','firefox','webkit']){
  console.log('CLI contract browser:',browser);
  run('tests/cli-browser.mjs',{FAULTLINE_TEST_BROWSER:browser});
}
