import test from 'node:test';
import assert from 'node:assert/strict';
import {ddminReduce,semanticUnits,assertSemanticSource} from '../src/reducer-engine.js';
import {validateCaptureArtifact,validateSourceAxes,sanitizeCaptureUrl} from '../src/capture-contract.js';
import {navigationRisk} from '../src/sandbox-policy.js';

test('service worker access is rejected before a candidate can report FAIL',()=>{
  assert.equal(navigationRisk({js:"navigator.serviceWorker.register('/worker.js')"})?.capability,'service-worker');
  assert.equal(navigationRisk({js:"navigator['serviceWorker'].register('/worker.js')"})?.capability,'service-worker');
  assert.equal(navigationRisk({html:"<script>navigator.serviceWorker.register('/worker.js')</script>"})?.axis,'html');
  assert.equal(navigationRisk({js:"const label='serviceWorker';"}) ,null);
});

// Synthetic finite predicates used to verify the declared deletion relation.
test('all failing three-unit truth tables respect terminal deletion and pin closure',async()=>{
  const units=[{id:'a',parentId:null,depth:0},{id:'b',parentId:'a',depth:1},{id:'c',parentId:null,depth:0}];
  const mask=items=>items.reduce((n,item)=>n|(1<<units.indexOf(item)),0);
  for(let table=128;table<256;table++)for(let pins=0;pins<8;pins++){
    const protectedItems=units.filter((_,i)=>pins&(1<<i));
    const evaluate=async kept=>(table&(1<<mask(kept)))?'FAIL':'PASS';
    const result=await ddminReduce(units,evaluate,{protectedItems,maxTrials:100});
    assert.equal(result.minimality,'TERMINAL_1_MINIMAL');
    assert.ok(protectedItems.every(item=>result.items.includes(item)));
    const protectedClosure=new Set(protectedItems);
    for(const item of protectedItems){let parent=item.parentId;while(parent){const p=units.find(u=>u.id===parent);protectedClosure.add(p);parent=p.parentId;}}
    for(const unit of units){let parent=unit.parentId;while(parent){const p=units.find(u=>u.id===parent);if(protectedItems.includes(p))protectedClosure.add(unit);parent=p.parentId;}}
    for(const item of result.items){
      if(protectedClosure.has(item)||protectedItems.some(p=>p.parentId===item.id))continue;
      const removed=new Set([item.id]);for(const u of units)if(removed.has(u.parentId))removed.add(u.id);
      const next=result.items.filter(u=>!removed.has(u.id));
      assert.equal(await evaluate(next),'PASS',`table=${table} pins=${pins} delete=${item.id}`);
    }
  }
});
test('nonmonotonic witness, unresolved trials and invalid JavaScript remain honest',async()=>{
  const units=[{id:'a',parentId:null},{id:'b',parentId:'a'},{id:'c',parentId:null}];
  const result=await ddminReduce(units,async kept=>[1,5,7].includes(kept.reduce((n,u)=>n|(1<<units.indexOf(u)),0))?'FAIL':'PASS',{maxTrials:20});
  assert.deepEqual(result.items.map(x=>x.id),['a']);assert.equal(result.minimality,'TERMINAL_1_MINIMAL');
  const uncertain=await ddminReduce(['a'],async kept=>kept.length?'FAIL':'UNRESOLVED',{maxTrials:10});
  assert.equal(uncertain.minimality,'VERIFICATION_INCOMPLETE');
  assert.deepEqual(semanticUnits('js','function broken( {'),[]);
  assert.throws(()=>assertSemanticSource('js','function broken( {'),/JAVASCRIPT_PARSE_ERROR/);
});
test('overlapping pins preserve the entire pinned subtree',async()=>{
  const units=[{id:'a',parentId:null},{id:'b',parentId:'a'},{id:'c',parentId:'b'},{id:'d',parentId:'b'},{id:'noise',parentId:null}];
  const result=await ddminReduce(units,async()=> 'FAIL',{protectedItems:[units[0],units[2]],maxTrials:30});
  assert.deepEqual(result.items.map(u=>u.id),['a','b','c','d']);
});
test('source, oracle and metadata are bounded before normalization',()=>{
  assert.throws(()=>validateSourceAxes({html:'é'.repeat(600000),css:'',js:''}),/SOURCE_TOO_LARGE/);
  const capture={schema:'faultline.capture.v1',source:{html:'',css:'',js:''},oracle:{kind:'dom_exists',selector:'#x',equals:true,action:{kind:'none'}},provenance:{adapter:'test'}};
  assert.throws(()=>validateCaptureArtifact({...capture,oracle:{...capture.oracle,equals:{nested:true}}}),/INVALID_ORACLE/);
  assert.throws(()=>validateCaptureArtifact({...capture,oracle:{...capture.oracle,selector:'x'.repeat(5000)}}),/INVALID_ORACLE/);
  assert.throws(()=>validateCaptureArtifact({...capture,environment:{extra:{nested:true}}}),/INVALID_CAPTURE/);
  assert.equal(sanitizeCaptureUrl('https://user:password@example.invalid/path?canary=1#part'),'https://example.invalid/path');
});
