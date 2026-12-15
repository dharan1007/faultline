import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {resolve,extname,sep} from 'node:path';
import {chromium,firefox,webkit} from 'playwright';

const root=resolve('.');
const read=path=>readFile(resolve(root,'tests/corpus',path));
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const [multicol,inline,font]=await Promise.all([read('wpt-multicol.html'),read('wpt-inline-offset.html'),read('Ahem.ttf')]);
const style=source=>/<style>([\s\S]*?)<\/style>/.exec(source.toString())[1];
const inlineScript=/<script>([\s\S]*?)<\/script>/.exec(inline.toString())[1];
const cases=[
  {name:'wpt-multicol',origin:'mozilla-2089710',original:multicol,
    html:multicol.toString().slice(multicol.toString().indexOf('<div class="flex">'),multicol.toString().indexOf('<script')).trim(),
    css:style(multicol),
    js:"const wrong=[...document.querySelectorAll('[data-expected-height]')].some(node=>Math.abs(node.offsetHeight-Number(node.dataset.expectedHeight))>=1);document.documentElement.dataset.wptMismatch=String(wrong);"},
  {name:'wpt-inline-offset',origin:'webkit-329858',original:inline,
    html:'<div id="tests"></div>',
    css:style(inline)+'\n@font-face{font-family:Ahem;src:url("data:font/ttf;base64,'+font.toString('base64')+'")}',
    js:"document.fonts.load('20px Ahem').then(()=>{let failures=0;const test=fn=>{try{fn();}catch{failures++;}};const assert_equals=(a,b)=>{if(a!==b)throw new Error('mismatch');};"+inlineScript+";document.documentElement.dataset.wptMismatch=String(failures>0);});",
    delayMs:1500}
];
const server=createServer(async(req,res)=>{
  try{
    const path=new URL(req.url,'http://127.0.0.1').pathname;
    const file=resolve(root,'.'+(path==='/'?'/index.html':path));
    if(!file.startsWith(root+sep))throw Error('PATH');
    res.setHeader('content-type',({'.js':'application/javascript','.html':'text/html','.css':'text/css'})[extname(file)]??'application/octet-stream');
    res.end(await readFile(file));
  }catch{res.statusCode=404;res.end();}
});
await new Promise((ok,fail)=>server.listen(0,'127.0.0.1',ok).once('error',fail));
try{
  const results=[];
  for(const [engine,type] of Object.entries({chromium,firefox,webkit})){
    const browser=await type.launch({headless:true});
    try{
      const page=await browser.newPage();await page.goto('http://127.0.0.1:'+server.address().port);
      await page.waitForFunction(()=>window.faultline);
      for(const item of cases){
        const direct=await browser.newPage();
        await direct.setContent('<!doctype html><style>'+item.css+'</style><body>'+item.html);
        await direct.addScriptTag({content:item.js});
        await direct.waitForFunction(()=>document.documentElement.dataset.wptMismatch!==undefined);
        const directObservation=await direct.evaluate(()=>document.documentElement.dataset.wptMismatch);
        await direct.close();
        const candidate={html:item.html,css:item.css,js:item.js,oracle:{kind:'dom_attribute',selector:'html',property:'data-wpt-mismatch',equals:'true',action:{kind:'none'},delayMs:item.delayMs??0}};
        const observed=await page.evaluate(async candidate=>{
          const state=window.faultline.loadCase({case:candidate,trustedSource:true});
          const first=await window.faultline.run({expectedRevision:state.revision});
          const second=await window.faultline.run({expectedRevision:state.revision});
          return {first,second};
        },candidate);
        assert.ok(['PASS','FAIL'].includes(observed.first.status),item.name+' did not complete: '+JSON.stringify(observed.first));
        assert.ok(['true','false'].includes(observed.first.evidence.actual),item.name+' did not finish its observation');
        assert.equal(observed.first.evidence.actual,directObservation,item.name+' differs between direct and workbench execution');
        const stable=observed.first.status===observed.second.status&&observed.first.evidence.actual===observed.second.evidence.actual;
        let reduction=null;
        if(stable&&observed.first.status==='FAIL'){
          reduction=await page.evaluate(()=>window.faultline.reduce({expectedRevision:window.faultline.inspect().revision,targetAxis:'html',maxTrials:8}));
        }
        results.push({engine,version:browser.version(),case:item.name,origin:item.origin,originalSha256:sha(item.original),
          baseline:[observed.first.status,observed.second.status],actual:observed.first.evidence.actual,directObservation,stable,
          reduction:reduction?{minimality:reduction.minimality,trials:reduction.trials}:null});
      }
      await page.close();
    }finally{await browser.close();}
  }
  console.log(JSON.stringify({schema:'faultline.public-corpus-qualification.v1',results}));
}finally{await new Promise(ok=>server.close(ok));}
