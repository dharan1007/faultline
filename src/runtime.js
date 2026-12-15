import { semanticUnits, removeUnits, ddminReduce, createRevisionStore, assertSemanticSource, assertSourceComplexity } from './reducer-engine.js';
import { navigationRisk } from './sandbox-policy.js';
import { CAPTURE_SCHEMA, CAPTURE_LIMITS, normalizeCaptureArtifact, validateSourceAxes, validateOracleBounds } from './capture-contract.js';

const $ = id => document.getElementById(id);
const clone = v => JSON.parse(JSON.stringify(v));
const STORAGE_KEY = 'faultline-prod-v3';
const LEGACY_STORAGE_KEY = 'faultline-prod-v2';
const MAX_RUNTIME_REVISIONS = 16;
const MAX_EXPERIMENT_LEDGER = 200;
const PERSISTENCE_PROFILES=[
  {storeSnapshots:32,storeLedger:64,runtimeRevisions:16,experiments:200},
  {storeSnapshots:16,storeLedger:32,runtimeRevisions:8,experiments:100},
  {storeSnapshots:8,storeLedger:16,runtimeRevisions:4,experiments:50},
  {storeSnapshots:4,storeLedger:8,runtimeRevisions:2,experiments:25},
  {storeSnapshots:2,storeLedger:4,runtimeRevisions:1,experiments:10},
  {storeSnapshots:1,storeLedger:1,runtimeRevisions:1,experiments:1}
];
const ORACLE_KINDS=['dom_property','dom_attribute','computed_style','dom_exists','runtime_error'];
const ACTION_KINDS=['none','click','set_value','set_checked','sequence'];
const ACTION_STEP_KINDS=['click','set_value','set_checked','wait'];
const MAX_SEQUENCE_WAIT_MS=2000;
const HOST_TIMEOUT_MS=5000;
const REQUEST_ID_PATTERN=/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
const fixture = {
  html:'<dialog id="modal" open><button id="save">Save</button></dialog><p id="noise">Irrelevant debug noise</p>',
  css:'#modal{display:block;position:fixed;z-index:10} #noise{color:gray} button{padding:8px}',
  js:"document.querySelector('#save').addEventListener('click',()=>{ document.querySelector('#modal').open = true; });\nconsole.debug('noise');",
  oracle:{kind:'dom_property',selector:'#modal',property:'open',equals:true,action:{kind:'click',selector:'#save'},delayMs:0}
};

const sourceIdentity=c=>JSON.stringify([c.html,c.css,c.js]);
// Trust is held only in this page session and applies to the exact source.
let trustedSourceIdentity=sourceIdentity(fixture);
const isTrustedSource=c=>sourceIdentity(c)===trustedSourceIdentity;
function requireTrustedSource(c){if(!isTrustedSource(c))throw new Error('TRUSTED_SOURCE_REQUIRED');}
function compatibleFailure(reference,observation){
  if(reference?.status!=='FAIL'||observation?.status!=='FAIL')return false;
  const a=reference.evidence,b=observation.evidence;
  return Boolean(a?.actionCompleted&&b?.actionCompleted&&a.kind===b.kind&&a.selector===b.selector&&a.property===b.property&&JSON.stringify(a.actual)===JSON.stringify(b.actual)&&JSON.stringify(a.error??null)===JSON.stringify(b.error??null));
}
// A single page owns writes for the lifetime of its Web Lock.
let ownsStorage=false,persistenceBlocked=false;
let releaseStorageLock=()=>{};
await new Promise(resolve=>{
  if(!navigator.locks?.request){resolve();return;}
  navigator.locks.request('faultline-storage-writer-v3',{ifAvailable:true},async lock=>{
    if(!lock){resolve();return;}
    ownsStorage=true;resolve();await new Promise(release=>{releaseStorageLock=release;});ownsStorage=false;
  }).catch(()=>resolve());
});
addEventListener('pagehide',()=>{ownsStorage=false;releaseStorageLock();},{once:true});
addEventListener('pageshow',event=>{if(event.persisted)location.reload();});
addEventListener('storage',event=>{if(event.key===STORAGE_KEY||event.key===null)persistenceBlocked=true;});
function assertWritable(){if(!ownsStorage||persistenceBlocked)throw new Error('STORAGE_READ_ONLY');}
let store = createRevisionStore(fixture);
let axis = 'html';
let pins = new Set();
let selectedUnitId = null;
let experimentLedger = [];
let captureProvenance = null;
let experimentQueue = Promise.resolve();
let previewBootstrapId = null;
const activeWebMCPOperations = new Map();
const CANCELLABLE_WEBMCP_TOOLS = new Set(['faultline_run','faultline_probe','faultline_reduce','faultline_autopilot','faultline_import_capture']);
const revisions = new Map([['r1',{value:clone(fixture),pins:[],captureProvenance:null}]]);

function value(){ return store.inspect().value; }
function revision(){ return store.inspect().revision; }
function normalizeExpected(v){ const s=String(v); if(s==='true')return true;if(s==='false')return false;if(s==='null')return null;if(s==='undefined')return undefined;if(s!==''&&!Number.isNaN(Number(s)))return Number(s);return v; }
function unitsFor(targetAxis=axis, source=value()[targetAxis]){ return semanticUnits(targetAxis,source); }
function pinKey(targetAxis,unitId){ return `${targetAxis}|${unitId}`; }
function directPinnedUnitIds(targetAxis){
  const prefix=`${targetAxis}|`;
  return [...pins].filter(key=>key.startsWith(prefix)).map(key=>key.slice(prefix.length));
}
function normalizedUnitSignature(unit){
  const text=String(unit?.text??'').trim();
  if(unit?.axis==='html'){
    const open=/^<\s*[A-Za-z][^>]*>/.exec(text)?.[0];
    return (open||text).replace(/\s+/g,' ').trim();
  }
  if(unit?.axis==='css'&&unit?.kind==='rule'){
    const brace=text.indexOf('{');
    return (brace>=0?text.slice(0,brace):text).replace(/\s+/g,' ').trim();
  }
  return text.replace(/\s+/g,' ').trim();
}
function unitDescriptor(unit,byId){
  const ancestors=[];
  let parent=unit?.parentId?byId.get(unit.parentId):null;
  while(parent){const signature=parent.axis==='js'?normalizedUnitSignature(parent).split('{',1)[0].trim():normalizedUnitSignature(parent);ancestors.unshift(parent.kind+':'+signature);parent=parent.parentId?byId.get(parent.parentId):null;}
  return {kind:unit.kind,signature:normalizedUnitSignature(unit),ancestors};
}
function descriptorKey(descriptor){return JSON.stringify([descriptor.kind,descriptor.signature,descriptor.ancestors]);}
function capturePinDescriptors(targetAxis,source){
  const units=unitsFor(targetAxis,source),byId=new Map(units.map(unit=>[unit.id,unit]));
  return directPinnedUnitIds(targetAxis).map(id=>{
    const unit=byId.get(id);
    if(!unit)throw new Error('PIN_REMAP_FAILED');
    return unitDescriptor(unit,byId);
  });
}
function resolvePinDescriptors(targetAxis,source,descriptors){
  if(!descriptors.length)return [];
  const units=unitsFor(targetAxis,source),byId=new Map(units.map(unit=>[unit.id,unit]));
  const buckets=new Map();
  for(const unit of units){const key=descriptorKey(unitDescriptor(unit,byId));const bucket=buckets.get(key)||[];bucket.push(unit.id);buckets.set(key,bucket);}
  return descriptors.map(descriptor=>{
    const matches=buckets.get(descriptorKey(descriptor))||[];
    if(matches.length!==1)throw new Error('PIN_REMAP_FAILED');
    return matches[0];
  });
}
function annotatedUnits(targetAxis=axis,source=value()[targetAxis],directIds=directPinnedUnitIds(targetAxis)){
  const raw=unitsFor(targetAxis,source),byId=new Map(raw.map(unit=>[unit.id,unit])),direct=new Set(directIds),protectedAncestors=new Set();
  for(const id of direct){
    let cursor=byId.get(id);
    while(cursor?.parentId){protectedAncestors.add(cursor.parentId);cursor=byId.get(cursor.parentId);}
  }
  return raw.map(unit=>{let parent=unit.parentId,protectedByAncestor=false;
    while(parent){if(direct.has(parent)){protectedByAncestor=true;break;}parent=byId.get(parent)?.parentId;}
    return {...unit,pinned:direct.has(unit.id),protectedByDescendant:protectedAncestors.has(unit.id),protectedByAncestor};});
}
function validExperiment(entry){return Boolean(entry&&typeof entry==='object'&&/^[a-z_]{1,40}$/.test(entry.kind)&&/^[A-Z_]{1,50}$/.test(entry.status)&&/^r[1-9]\d*$/.test(entry.revision)&&typeof entry.at==='string'&&entry.at.length<=40&&(!entry.evidence||typeof entry.evidence==='object'));}
function validPinList(list,candidate){
  if(!Array.isArray(list)||list.length>4096||new Set(list).size!==list.length)return false;
  const byAxis=new Map();
  for(const key of list){
    if(typeof key!=='string')return false;
    const separator=key.indexOf('|'),targetAxis=key.slice(0,separator),id=key.slice(separator+1);
    if(separator<0||!['html','css','js'].includes(targetAxis)||!id)return false;
    if(!byAxis.has(targetAxis))byAxis.set(targetAxis,new Set(semanticUnits(targetAxis,candidate[targetAxis]).map(unit=>unit.id)));
    if(!byAxis.get(targetAxis).has(id))return false;
  }
  return true;
}
function validCaptureProvenance(value,maxRevision){
  if(value===null||value===undefined)return true;
  if(typeof value!=='object'||Array.isArray(value)||value.schema!==CAPTURE_SCHEMA||value.sourceUrl!==null)return false;
  const allowed=new Set(['schema','sourceUrl','environment','provenance','diagnosticsSummary','importedAt','importedRevision']);
  if(Object.keys(value).some(key=>!allowed.has(key)))return false;
  if(value.environment!==null&&(!value.environment||Object.keys(value.environment).length!==1||
    !['chromium','firefox','webkit'].includes(value.environment.browser)))return false;
  if(!value.provenance||Object.keys(value.provenance).length!==1||
    !['@faultline/playwright-capture','other'].includes(value.provenance.adapter))return false;
  const summary=value.diagnosticsSummary;
  if(!summary||Object.keys(summary).length!==3||
    !['externalDependencies','consoleErrors','pageErrors'].every(key=>Number.isInteger(summary[key])&&summary[key]>=0&&summary[key]<=CAPTURE_LIMITS.diagnosticsEntries))return false;
  const match=typeof value.importedRevision==='string'&&/^r([1-9]\d*)$/.exec(value.importedRevision);
  if(!match||!Number.isSafeInteger(Number(match[1]))||Number(match[1])>maxRevision||
    typeof value.importedAt!=='string'||value.importedAt.length>40||!Number.isFinite(Date.parse(value.importedAt)))return false;
  return true;
}
function validRevisionEntry(entry,maxRevision=Infinity){
  const match=Array.isArray(entry)&&entry.length===2&&/^r([1-9]\d*)$/.exec(String(entry[0]));
  if(!match||!Number.isSafeInteger(Number(match[1]))||Number(match[1])>maxRevision||!entry[1]?.value)return false;
  try{validateCase(entry[1].value);return validPinList(entry[1].pins===undefined?[]:entry[1].pins,entry[1].value)&&
    validCaptureProvenance(entry[1].captureProvenance,Number(match[1]))}catch{return false}
}
function trimRuntimeHistory(){
  while(revisions.size>MAX_RUNTIME_REVISIONS){
    const oldest=revisions.keys().next().value;
    if(oldest===revision())break;
    revisions.delete(oldest);
  }
  if(experimentLedger.length>MAX_EXPERIMENT_LEDGER) experimentLedger.splice(0,experimentLedger.length-MAX_EXPERIMENT_LEDGER);
}
function rememberRevision(rev,snapshot){ const next=clone(snapshot);if(!Object.hasOwn(next,'captureProvenance'))next.captureProvenance=clone(captureProvenance);revisions.set(rev,next);trimRuntimeHistory(); }
function rememberExperiment(entry){ experimentLedger.push(entry);trimRuntimeHistory();return entry; }
function abortError(){ return new DOMException('WebMCP execution aborted','AbortError'); }
function throwIfAborted(signal){ if(signal?.aborted)throw abortError(); }
function requireRequestId(input){ const requestId=String(input?.requestId??'');if(!REQUEST_ID_PATTERN.test(requestId))throw new Error('INVALID_REQUEST_ID');return requestId; }
function optionalRequestId(input){ const raw=input?.requestId;if(raw===undefined||raw===null||raw==='')return null;return requireRequestId(input); }
function combineAbortSignals(...signals){
  const active=signals.filter(Boolean);
  if(!active.length)return {signal:undefined,cleanup:()=>{}};
  if(active.length===1)return {signal:active[0],cleanup:()=>{}};
  if(typeof AbortSignal.any==='function')return {signal:AbortSignal.any(active),cleanup:()=>{}};
  const controller=new AbortController();
  const abort=()=>controller.abort();
  const listening=[];
  for(const signal of active){if(signal.aborted){controller.abort();break;}signal.addEventListener('abort',abort,{once:true});listening.push(signal);}
  return {signal:controller.signal,cleanup:()=>{for(const signal of listening)signal.removeEventListener('abort',abort);}};
}
async function executeWebMCPOperation(tool,execute,input,options={}){
  const requestId=optionalRequestId(input);
  if(requestId&&activeWebMCPOperations.has(requestId))throw new Error('REQUEST_ID_IN_USE');
  const controller=requestId?new AbortController():null;
  const combinedSignal=combineAbortSignals(options?.signal,controller?.signal);
  const signal=combinedSignal.signal;
  if(requestId)activeWebMCPOperations.set(requestId,{requestId,tool,startedAt:new Date().toISOString(),controller});
  let abortListener=null;
  try{
    throwIfAborted(signal);
    const abortPromise=signal?new Promise((_,reject)=>{abortListener=()=>reject(abortError());signal.addEventListener('abort',abortListener,{once:true});}):null;
    const task=Promise.resolve().then(()=>execute(input,{signal}));
    return await (abortPromise?Promise.race([task,abortPromise]):task);
  }finally{
    if(signal&&abortListener)signal.removeEventListener('abort',abortListener);
    combinedSignal.cleanup();
    if(requestId)activeWebMCPOperations.delete(requestId);
  }
}
function cancelActiveWebMCP({requestId}={}){
  const id=requireRequestId({requestId});
  const operation=activeWebMCPOperations.get(id);
  if(!operation)return {status:'NOT_FOUND',operations:[]};
  const summary={requestId:operation.requestId,tool:operation.tool,startedAt:operation.startedAt};
  operation.controller.abort();
  return {status:'CANCEL_REQUESTED',operations:[summary]};
}
function abortAllWebMCP(){ for(const operation of activeWebMCPOperations.values())operation.controller.abort(); }
function validateAction(action,{allowSequence=true,allowWait=false}={}){
  if(!action||typeof action!=='object'||Array.isArray(action))throw new Error('INVALID_ORACLE');
  const supported=allowWait?[...ACTION_KINDS,'wait']:ACTION_KINDS;
  if(!supported.includes(action.kind)||Object.keys(action).some(key=>!['kind','selector','value','checked','steps','durationMs'].includes(key)))throw new Error('INVALID_ORACLE');
  if(action.kind==='wait'){
    if(!allowWait||Object.keys(action).some(key=>!['kind','durationMs'].includes(key))||!Number.isFinite(action.durationMs)||action.durationMs<0||action.durationMs>MAX_SEQUENCE_WAIT_MS)throw new Error('INVALID_ORACLE');
    return action;
  }
  if(action.kind==='sequence'){
    if(!allowSequence||Object.hasOwn(action,'selector')||Object.hasOwn(action,'value')||Object.hasOwn(action,'checked')||Object.hasOwn(action,'durationMs')||!Array.isArray(action.steps)||action.steps.length<1||action.steps.length>8)throw new Error('INVALID_ORACLE');
    let totalWait=0;
    for(const step of action.steps){
      if(!ACTION_STEP_KINDS.includes(step?.kind))throw new Error('INVALID_ORACLE');
      validateAction(step,{allowSequence:false,allowWait:true});
      if(step.kind==='wait')totalWait+=step.durationMs;
    }
    if(totalWait>MAX_SEQUENCE_WAIT_MS)throw new Error('INVALID_ORACLE');
    return action;
  }
  if(Object.hasOwn(action,'steps')||Object.hasOwn(action,'durationMs'))throw new Error('INVALID_ORACLE');
  if(action.kind!=='set_checked'&&Object.hasOwn(action,'checked'))throw new Error('INVALID_ORACLE');
  if(action.kind==='click'&&(typeof action.selector!=='string'||!action.selector.trim()))throw new Error('INVALID_ORACLE');
  if(action.kind==='set_value'&&(typeof action.selector!=='string'||!action.selector.trim()||typeof action.value!=='string'))throw new Error('INVALID_ORACLE');
  if(action.kind==='set_checked'&&(typeof action.selector!=='string'||!action.selector.trim()||typeof action.checked!=='boolean'||Object.hasOwn(action,'value')))throw new Error('INVALID_ORACLE');
  return action;
}
function validateOracle(oracle){
  validateOracleBounds(oracle);
  if(!oracle||typeof oracle!=='object'||Array.isArray(oracle))throw new Error('INVALID_ORACLE');
  const allowed=new Set(['kind','selector','property','equals','action','delayMs','errorPhase']);
  if(Object.keys(oracle).some(key=>!allowed.has(key))||!ORACLE_KINDS.includes(oracle.kind))throw new Error('INVALID_ORACLE');
  validateAction(oracle.action);
  if(oracle.errorPhase!==undefined&&(oracle.kind!=='runtime_error'||!['initialization','action','observation'].includes(oracle.errorPhase)))throw new Error('INVALID_ORACLE');
  if(oracle.kind!=='runtime_error'&&(typeof oracle.selector!=='string'||!oracle.selector.trim()))throw new Error('INVALID_ORACLE');
  if(['dom_property','dom_attribute','computed_style'].includes(oracle.kind)&&(typeof oracle.property!=='string'||!oracle.property.trim()))throw new Error('INVALID_ORACLE');
  if(oracle.kind==='dom_attribute'&&!(typeof oracle.equals==='string'||oracle.equals===null))throw new Error('INVALID_ORACLE');
  if(oracle.delayMs!==undefined&&(!Number.isFinite(oracle.delayMs)||oracle.delayMs<0||oracle.delayMs>2000))throw new Error('INVALID_ORACLE');
  return oracle;
}
function validateCase(candidate){
  if(!candidate||typeof candidate!=='object'||Array.isArray(candidate))throw new Error('INVALID_CASE');
  const keys=Object.keys(candidate);
  if(keys.length!==4||keys.some(key=>!['html','css','js','oracle'].includes(key)))throw new Error('INVALID_CASE');
  validateSourceAxes(candidate);
  for(const targetAxis of ['html','css','js'])assertSourceComplexity(targetAxis,candidate[targetAxis]);
  validateOracle(candidate.oracle);
  return candidate;
}
function persistencePayload(profile=PERSISTENCE_PROFILES[0]){
  trimRuntimeHistory();
  const dumped=store.dump();
  const persistedStore={...dumped,snapshots:clone(dumped.snapshots.slice(-profile.storeSnapshots)),ledger:clone(dumped.ledger.slice(-profile.storeLedger))};
  return {version:3,store:persistedStore,axis,pins:[...pins],experimentLedger:clone(experimentLedger.slice(-profile.experiments)),captureProvenance:clone(captureProvenance),revisions:[...revisions.entries()].slice(-profile.runtimeRevisions).map(([rev,snapshot])=>[rev,clone(snapshot)])};
}
function snapshotCanonical(){ return clone(persistencePayload(PERSISTENCE_PROFILES[0])); }
function restoreCanonical(snapshot){
  store=createRevisionStore(fixture,snapshot.store);
  axis=['html','css','js'].includes(snapshot.axis)?snapshot.axis:'html';
  pins=new Set(Array.isArray(snapshot.pins)?snapshot.pins:[]);
  experimentLedger=Array.isArray(snapshot.experimentLedger)?clone(snapshot.experimentLedger.slice(-MAX_EXPERIMENT_LEDGER)):[];
  captureProvenance=snapshot.captureProvenance?clone(snapshot.captureProvenance):null;
  revisions.clear();
  const maxRevision=Number(revision().slice(1));
  for(const entry of Array.isArray(snapshot.revisions)?snapshot.revisions.slice(-MAX_RUNTIME_REVISIONS):[]) if(validRevisionEntry(entry,maxRevision)) revisions.set(String(entry[0]),clone(entry[1]));
  if(!revisions.has(revision())) revisions.set(revision(),{value:clone(value()),pins:[...pins],captureProvenance:clone(captureProvenance)});
  trimRuntimeHistory();
}
function isQuotaError(error){ return error?.name==='QuotaExceededError'||error?.name==='NS_ERROR_DOM_QUOTA_REACHED'||error?.code===22||error?.code===1014; }
function writePersistence(profile=PERSISTENCE_PROFILES[0]){
  assertWritable();const encoded=JSON.stringify(persistencePayload(profile));localStorage.setItem(STORAGE_KEY,encoded);
  if(localStorage.getItem(STORAGE_KEY)!==encoded)throw new Error('PERSISTENCE_READBACK_FAILED');
}
function writePersistenceAdaptive(){
  let quotaError=null;
  for(const profile of PERSISTENCE_PROFILES){
    try{writePersistence(profile);return profile;}
    catch(error){if(!isQuotaError(error))throw error;quotaError=error;}
  }
  throw quotaError||new Error('PERSISTENCE_FAILED');
}
function persistBestEffort(){ try{writePersistenceAdaptive();return true}catch{return false} }
function persistMutation(before){
  try{writePersistenceAdaptive();}
  catch{
    restoreCanonical(before);
    throw new Error('PERSISTENCE_FAILED');
  }
}
function restoreLocal(){
  try{
    const encoded=localStorage.getItem(STORAGE_KEY);
    if(encoded&&encoded.length>10*1024*1024)throw new Error('INVALID_PERSISTED_STATE');
    const raw=encoded===null?null:JSON.parse(encoded);
    if(encoded!==null&&!raw?.store)throw new Error('INVALID_PERSISTED_STATE');
    if(raw?.store){
      validateCase(raw.store.value);
      if(!validPinList(raw.pins===undefined?[]:raw.pins,raw.store.value))throw new Error('INVALID_PERSISTED_STATE');
      if(!Array.isArray(raw.store.snapshots)||raw.store.snapshots.some(entry=>{
        if(!Array.isArray(entry)||entry.length!==2)return true;
        try{validateCase(entry[1]);return false;}catch{return true;}
      }))throw new Error('INVALID_PERSISTED_STATE');
      if(!Array.isArray(raw.store.ledger)||raw.store.ledger.some(entry=>{
        const match=typeof entry?.revision==='string'&&/^r([1-9]\d*)$/.exec(entry.revision);
        return !match||!Number.isSafeInteger(Number(match[1]))||Number(match[1])>raw.store.revision||
          typeof entry.kind!=='string'||!/^[a-z_]{1,40}$/.test(entry.kind)||typeof entry.at!=='string'||entry.at.length>40;
      }))throw new Error('INVALID_PERSISTED_STATE');
      if(!validCaptureProvenance(raw.captureProvenance,raw.store.revision))throw new Error('INVALID_PERSISTED_STATE');
      if(raw.experimentLedger!==undefined&&(!Array.isArray(raw.experimentLedger)||raw.experimentLedger.length>MAX_EXPERIMENT_LEDGER||raw.experimentLedger.some(e=>!validExperiment(e))))throw new Error('INVALID_PERSISTED_STATE');
      store=createRevisionStore(fixture,raw.store);
      axis=['html','css','js'].includes(raw.axis)?raw.axis:'html';
      pins=new Set(Array.isArray(raw.pins)?raw.pins:[]);
      experimentLedger=Array.isArray(raw.experimentLedger)?raw.experimentLedger.slice(-MAX_EXPERIMENT_LEDGER):[];
      captureProvenance=raw.captureProvenance?clone(raw.captureProvenance):null;
      revisions.clear();
      const maxRevision=Number(revision().slice(1));
      const storeSnapshots=new Map(raw.store.snapshots);
      let previous=0;
      if(!Array.isArray(raw.revisions)||raw.revisions.length>MAX_RUNTIME_REVISIONS)persistenceBlocked=true;
      for(const entry of Array.isArray(raw.revisions)?raw.revisions.slice(-MAX_RUNTIME_REVISIONS):[]) {
        if(!validRevisionEntry(entry,maxRevision)){persistenceBlocked=true;continue;}
        const [rev,snapshot]=entry,number=Number(rev.slice(1));
        const retained=storeSnapshots.get(rev);
        if(number<=previous||retained===undefined||JSON.stringify(retained)!==JSON.stringify(snapshot.value)||
          (rev===revision()&&(JSON.stringify(snapshot.value)!==JSON.stringify(value())||
            JSON.stringify(snapshot.pins??[])!==JSON.stringify([...pins])||
            JSON.stringify(snapshot.captureProvenance??null)!==JSON.stringify(captureProvenance)))){
          persistenceBlocked=true;continue;
        }
        previous=number;
        if(rev!==revision())revisions.set(rev,clone(snapshot));
      }
      if(!revisions.has(revision())) revisions.set(revision(),{value:clone(value()),pins:[...pins],captureProvenance:clone(captureProvenance)});
      trimRuntimeHistory();
      return;
    }
  }catch{ persistenceBlocked=true;return; }
  try{
    const legacy=JSON.parse(localStorage.getItem(LEGACY_STORAGE_KEY));
    if(!legacy?.state?.value)return;
    validateCase(legacy.state.value);
    if(!validPinList(legacy.pins===undefined?[]:legacy.pins,legacy.state.value)){persistenceBlocked=true;return;}
    if(legacy.experimentLedger!==undefined&&(!Array.isArray(legacy.experimentLedger)||legacy.experimentLedger.some(e=>!validExperiment(e)))){persistenceBlocked=true;return;}
    const match=/^r([1-9]\d*)$/.exec(String(legacy.state.revision||'r1'));
    const legacyRevision=match?Number(match[1]):NaN;
    if(!Number.isSafeInteger(legacyRevision)||legacyRevision<1){persistenceBlocked=true;return;}
    const currentRevision=`r${legacyRevision}`;
    store=createRevisionStore(fixture,{version:1,revision:legacyRevision,value:legacy.state.value,snapshots:[[currentRevision,legacy.state.value]],ledger:Array.isArray(legacy.state.history)?legacy.state.history:[]});
    axis=['html','css','js'].includes(legacy.axis)?legacy.axis:'html';
    pins=new Set(Array.isArray(legacy.pins)?legacy.pins:[]);
    experimentLedger=Array.isArray(legacy.experimentLedger)?legacy.experimentLedger.slice(-MAX_EXPERIMENT_LEDGER):[];
    captureProvenance=null;
    revisions.clear();
    rememberRevision(currentRevision,{value:clone(value()),pins:[...pins]});
    // Keep the only durable copy until the new record has been written and read back.
    if(persistBestEffort()){
      const saved=JSON.parse(localStorage.getItem(STORAGE_KEY));
      // Keep the legacy record as a recovery copy. Other versions may still use it.
    }
  }catch{persistenceBlocked=true;}
}

function buildSandboxDocument(c,bootstrapId,{previewOnly=false,executePreview=false}={}){
  const safeCss=String(c.css).replace(/<\/style/gi,'<\\/style');
  const candidateSource=JSON.stringify(String(c.js)).replace(/</g,'\\u003c');
  const oracle=JSON.stringify(c.oracle).replace(/</g,'\\u003c');
  return `<!doctype html><html><head><meta charset="utf-8"><style>${safeCss}</style><script>
(function(){
 const candidateSource=${candidateSource};
 const o=${oracle};
 const schedule=setTimeout.bind(window);
 const querySelector=Document.prototype.querySelector.bind(document);
 const readComputedStyle=getComputedStyle.bind(window);
 const same=Object.is;
 const resultChannel=${previewOnly?'null':'new MessageChannel()'};
 const resultPort=resultChannel?.port1||null;
 const send=resultPort?resultPort.postMessage.bind(resultPort):null;
 const runtimeErrors=[];
 let executionPhase='initialization';
 const navigationAttempts=[];
 let runtimePolicyViolation=null;
 let candidateExecutionStarted=false;
 // Opaque experiment frames cannot use service workers. Record attempted access
 // even on engines that otherwise reject registration without a visible error.
 try{
  Object.defineProperty(navigator,'serviceWorker',{configurable:false,get(){
   runtimePolicyViolation={axis:candidateExecutionStarted?'js':'html',capability:'service-worker'};
   ${previewOnly?`parent.postMessage({type:'faultline:preview-policy-blocked',bootstrapId:${JSON.stringify(bootstrapId)},risk:runtimePolicyViolation},'*');`:''}
   throw new DOMException('Service workers are unavailable in experiments','SecurityError');
  }});
 }catch{}
 const nativeFormSubmit=HTMLFormElement.prototype.submit;
 const nativeFormRequestSubmit=HTMLFormElement.prototype.requestSubmit;
 const NativeInputElement=HTMLInputElement;
 const nativeInputCheckedSetter=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'checked')?.set;
 const nativeDispatchEvent=EventTarget.prototype.dispatchEvent;
 const NativeEvent=Event;
 const captureRuntimeError=(value,type='Error')=>runtimeErrors.push({message:String(value).slice(0,2048),type:String(type).slice(0,80),phase:executionPhase});
 const reportRuntimePolicyViolation=event=>{
  if(runtimePolicyViolation)return;
  const directive=String(event.effectiveDirective||event.violatedDirective||'csp').trim().toLowerCase()||'csp';
  runtimePolicyViolation={axis:candidateExecutionStarted?'js':'html',capability:'runtime-csp-resource',directive};
  ${previewOnly?`parent.postMessage({type:'faultline:preview-policy-blocked',bootstrapId:${JSON.stringify(bootstrapId)},risk:runtimePolicyViolation},'*');`:''}
 };
 const blockedRuntimePolicy=sendResult=>{if(!runtimePolicyViolation)return false;sendResult({status:'UNRESOLVED',evidence:{reason:'UNSAFE_NETWORK',...runtimePolicyViolation}});return true;};
 const latestNavigationAttempt=()=>navigationAttempts.at(-1)||null;
 const reportNavigationAttempt=risk=>{
  const previous=latestNavigationAttempt();
  if(previous?.axis===risk.axis&&previous?.capability===risk.capability)return;
  navigationAttempts.push(risk);
  ${previewOnly?`parent.postMessage({type:'faultline:preview-navigation-blocked',bootstrapId:${JSON.stringify(bootstrapId)},risk},'*');`:''}
 };
 const formCanNavigate=(form,submitter)=>{
  if(!form||String(form.getAttribute?.('method')||form.method||'').toLowerCase()==='dialog')return false;
  return Boolean(form.noValidate||submitter?.formNoValidate||form.matches?.(':valid'));
 };
 const isSubmitControl=element=>{
  if(!element)return false;
  const tag=element.tagName;
  const type=String(element.getAttribute?.('type')||(tag==='BUTTON'?'submit':'')).toLowerCase();
  return tag==='BUTTON'?type==='submit':tag==='INPUT'&&(type==='submit'||type==='image');
 };
 const captureNavigationAttempt=event=>{
  const anchor=event.target?.closest?.('a[href],area[href]');
  if(anchor){
   const href=String(anchor.getAttribute('href')??'').trim();
   if(href&&!href.startsWith('#')){
    event.preventDefault();
    reportNavigationAttempt({axis:'html',capability:'anchor-navigation'});
    return;
   }
  }
  const submitter=event.target?.closest?.('button,input');
  const form=submitter?.form;
  if(!isSubmitControl(submitter)||!formCanNavigate(form,submitter))return;
  event.preventDefault();
  reportNavigationAttempt({axis:'html',capability:'form-navigation'});
 };
 const captureFormNavigationAttempt=event=>{
  const form=event.target;
  if(!(form instanceof HTMLFormElement)||!formCanNavigate(form,event.submitter))return;
  event.preventDefault();
  reportNavigationAttempt({axis:'html',capability:'form-navigation'});
 };
 HTMLFormElement.prototype.requestSubmit=function(submitter){
  if(String(this.getAttribute?.('method')||this.method||'').toLowerCase()==='dialog')return nativeFormRequestSubmit.call(this,submitter);
  const before=navigationAttempts.length;
  const canNavigate=formCanNavigate(this,submitter);
  const result=nativeFormRequestSubmit.call(this,submitter);
  if(canNavigate&&navigationAttempts.length===before)reportNavigationAttempt({axis:'html',capability:'form-navigation'});
  return result;
 };
 HTMLFormElement.prototype.submit=function(){
  if(String(this.getAttribute?.('method')||this.method||'').toLowerCase()==='dialog')return nativeFormSubmit.call(this);
  reportNavigationAttempt({axis:'html',capability:'form-navigation'});
 };
 const blockedNavigation=sendResult=>{const risk=latestNavigationAttempt();if(!risk)return false;sendResult({status:'UNRESOLVED',evidence:{reason:'UNSAFE_NAVIGATION',...risk}});return true;};
 addEventListener('click',captureNavigationAttempt,true);
 addEventListener('submit',captureFormNavigationAttempt,true);
 addEventListener('securitypolicyviolation',reportRuntimePolicyViolation,true);
 addEventListener('error',e=>{if(!e.isTrusted)return;captureRuntimeError(e.error?.message??e.message??e.error??'runtime error',e.error?.name??'Error');e.preventDefault()});
 addEventListener('unhandledrejection',e=>{if(!e.isTrusted)return;captureRuntimeError(e.reason?.message??e.reason??'unhandled rejection',e.reason?.name??'UnhandledRejection');e.preventDefault()});
 const executeCandidate=()=>{candidateExecutionStarted=true;try{const script=document.createElement('script');script.textContent=candidateSource;document.body.appendChild(script);script.remove()}catch(e){captureRuntimeError(e&&e.message||e)}};
 const waitActionTurn=durationMs=>new Promise(resolve=>schedule(resolve,durationMs));
 const performAtomicAction=action=>{
  if(action?.kind==='click'){const target=querySelector(action.selector);if(!target)throw new Error('ACTION_TARGET_NOT_FOUND');target.click();return}
  if(action?.kind==='set_value'){
   const target=querySelector(action.selector);
   if(!target)throw new Error('ACTION_TARGET_NOT_FOUND');
   let prototype=target,valueDescriptor=null;
   while((prototype=Object.getPrototypeOf(prototype))&&!valueDescriptor)valueDescriptor=Object.getOwnPropertyDescriptor(prototype,'value');
   if(!valueDescriptor?.set)throw new Error('ACTION_TARGET_NOT_VALUE_CONTROL');
   valueDescriptor.set.call(target,String(action.value));
   target.dispatchEvent(new Event('input',{bubbles:true,composed:true}));
   target.dispatchEvent(new Event('change',{bubbles:true}));
   return;
  }
  if(action?.kind==='set_checked'){
   const target=querySelector(action.selector);
   if(!target)throw new Error('ACTION_TARGET_NOT_FOUND');
   if(!(target instanceof NativeInputElement)||!['checkbox','radio'].includes(String(target.type).toLowerCase())||!nativeInputCheckedSetter)throw new Error('ACTION_TARGET_NOT_CHECKABLE');
   nativeInputCheckedSetter.call(target,Boolean(action.checked));
   nativeDispatchEvent.call(target,new NativeEvent('input',{bubbles:true,composed:true}));
   nativeDispatchEvent.call(target,new NativeEvent('change',{bubbles:true}));
  }
 };
 const performAction=async action=>{
  if(!action||action.kind==='none')return;
  if(action.kind!=='sequence'){performAtomicAction(action);return;}
  for(const step of action.steps){
   if(step.kind==='wait')await waitActionTurn(Number(step.durationMs));
   else {performAtomicAction(step);await waitActionTurn(0);}
   if(runtimePolicyViolation||latestNavigationAttempt())return;
  }
 };
 const measure=sendResult=>schedule(async()=>{try{
  if(blockedRuntimePolicy(sendResult)||blockedNavigation(sendResult))return;
  if(runtimeErrors.length&&o.kind!=='runtime_error'){sendResult({status:'UNRESOLVED',evidence:{reason:'INITIALIZATION_ERROR',error:runtimeErrors.at(-1)}});return;}
  executionPhase='action';await performAction(o.action);
  if(blockedRuntimePolicy(sendResult)||blockedNavigation(sendResult))return;
  if(runtimeErrors.length&&o.kind!=='runtime_error'){sendResult({status:'UNRESOLVED',evidence:{reason:'ACTION_RUNTIME_ERROR',error:runtimeErrors.at(-1)}});return;}
  executionPhase='observation';
  schedule(()=>{try{
   if(blockedRuntimePolicy(sendResult)||blockedNavigation(sendResult))return;
   let actual,error=null;
   if(o.kind==='runtime_error'){
    const matching=runtimeErrors.filter(entry=>(o.errorPhase===undefined||entry.phase===o.errorPhase)&&(o.equals===undefined||same(entry.message,String(o.equals))));
    error=matching.at(-1)||null;
    const observed=runtimeErrors.filter(entry=>o.errorPhase===undefined||entry.phase===o.errorPhase).at(-1);
    actual=error?.message??observed?.message??null;
   }else{
    const el=querySelector(o.selector);
    if(!el&&o.kind!=='dom_exists'){sendResult({status:'UNRESOLVED',evidence:{reason:'ORACLE_TARGET_NOT_FOUND',kind:o.kind,selector:o.selector,actionCompleted:true}});return;}
    if(o.kind==='dom_exists')actual=!!el;else if(o.kind==='dom_attribute')actual=el.getAttribute(o.property);else if(o.kind==='computed_style')actual=readComputedStyle(el)[o.property];else actual=el[o.property];
   }
   const expected=o.kind==='computed_style'?String(o.equals):o.kind==='runtime_error'&&o.equals!==undefined?String(o.equals):o.equals;
   const fail=o.kind==='runtime_error'?Boolean(error):same(actual,expected);
   sendResult({status:fail?'FAIL':'PASS',evidence:{actual,expected,kind:o.kind,selector:o.selector,property:o.property,actionCompleted:true,error}})
  }catch(e){sendResult({status:'UNRESOLVED',evidence:{reason:String(e&&e.message||e)}})}},Number(o.delayMs)||0)
 }catch(e){sendResult({status:'UNRESOLVED',evidence:{reason:String(e&&e.message||e)}})}},0);
 const start=()=>{${previewOnly&&!executePreview?'':'executeCandidate();'}if(send)measure(send)};
 if(resultChannel)parent.postMessage({type:'faultline:ready',bootstrapId:${JSON.stringify(bootstrapId)}},'*',[resultChannel.port2]);
 if(document.readyState==='loading')addEventListener('DOMContentLoaded',start,{once:true});else start();
})();
<\/script></head><body>${c.html}</body></html>`;
}

function executeCase(c,{signal}={}){
  return new Promise((resolve,reject)=>{
    if(signal?.aborted){reject(abortError());return;}
    const experiment=document.createElement('iframe');
    experiment.hidden=true;
    experiment.tabIndex=-1;
    experiment.setAttribute('aria-hidden','true');
    experiment.setAttribute('sandbox','allow-scripts');
    const previewPolicy=$('preview')?.getAttribute('csp');
    if(previewPolicy)experiment.setAttribute('csp',previewPolicy);
    const bootstrapId=crypto.randomUUID?.()||`${Date.now()}-${Math.random()}`;
    let done=false,resultPort=null;
    const timer=setTimeout(()=>finish({status:'UNRESOLVED',evidence:{reason:'HOST_TIMEOUT'}}),HOST_TIMEOUT_MS);
    const onReady=e=>{
      if(done||resultPort||e.source!==experiment.contentWindow||e.data?.type!=='faultline:ready'||e.data.bootstrapId!==bootstrapId||!e.ports?.[0])return;
      removeEventListener('message',onReady);
      resultPort=e.ports[0];
      resultPort.onmessage=event=>{
        const result=event.data;
        if(!result||!['PASS','FAIL','UNRESOLVED'].includes(result.status))return;
        finish({status:result.status,evidence:result.evidence||{}});
      };
      try{resultPort.start()}catch{}
    };
    const onAbort=()=>cancel();
    function cleanup(){clearTimeout(timer);removeEventListener('message',onReady);signal?.removeEventListener('abort',onAbort);if(resultPort){resultPort.onmessage=null;try{resultPort.close()}catch{}}experiment.remove();}
    function finish(result){if(done)return;done=true;cleanup();resolve(result);}
    function cancel(){if(done)return;done=true;cleanup();reject(abortError());}
    addEventListener('message',onReady);
    signal?.addEventListener('abort',onAbort,{once:true});
    document.body.appendChild(experiment);
    experiment.srcdoc=buildSandboxDocument(c,bootstrapId);
  });
}
function runCase(c=value(),{signal,authorized=false}={}){
  validateCase(c);
  if(!authorized&&!isTrustedSource(c))return Promise.resolve({status:'UNRESOLVED',evidence:{reason:'TRUSTED_SOURCE_REQUIRED'}});
  const snapshot=clone(c);
  const task=experimentQueue.then(()=>{
    throwIfAborted(signal);
    const risk=navigationRisk(snapshot);
    if(risk)return {status:'UNRESOLVED',evidence:{reason:'UNSAFE_NAVIGATION',...risk}};
    return executeCase(snapshot,{signal});
  });
  experimentQueue=task.then(()=>undefined,()=>undefined);
  return task;
}

function record(kind,result,extra={}){ assertWritable();const before=snapshotCanonical();const entry={kind,status:result.status,evidence:result.evidence||{},revision:revision(),at:new Date().toISOString(),...extra};rememberExperiment(entry);persistMutation(before);renderTrace();return entry; }
async function run({expectedRevision=revision()}={}, {signal}={}){ assertWritable();const testedRevision=expectedRevision;store.assertRevision(testedRevision);const r=await runCase(value(),{signal});throwIfAborted(signal);store.assertRevision(testedRevision);record('run',r,{revision:testedRevision});renderHealth(r.status);return {...r,testedRevision}; }
function inspect(){ const s=store.inspect(); return {revision:s.revision,sourceTrusted:isTrustedSource(s.value),case:s.value,pins:[...pins],captureProvenance:clone(captureProvenance),unitCounts:{html:unitsFor('html',s.value.html).length,css:unitsFor('css',s.value.css).length,js:unitsFor('js',s.value.js).length},latest:experimentLedger.at(-1)||null,webmcp:!!document.modelContext}; }
function units({targetAxis=axis}={}){
  if(!['html','css','js'].includes(targetAxis))throw new Error('INVALID_AXIS');
  const s=store.inspect();
  return {revision:s.revision,targetAxis,units:annotatedUnits(targetAxis,s.value[targetAxis]).map(unit=>({id:unit.id,kind:unit.kind,text:unit.text,parentId:unit.parentId,depth:unit.depth,pinned:unit.pinned,protectedByDescendant:unit.protectedByDescendant,protectedByAncestor:unit.protectedByAncestor}))};
}
function commitCase(next,event,expectedRevision=revision(),nextPins=null){
  assertWritable();validateCase(next);store.assertCanCommit(expectedRevision);const before=snapshotCanonical();
  if(nextPins)pins=nextPins;
  const result=store.commit(next,event,expectedRevision);rememberRevision(result.revision,{value:clone(result.value),pins:[...pins]});persistMutation(before);render();renderPreview();return inspect(); }
function defineOracle({expectedRevision=revision(),oracle}){ validateOracle(oracle);return commitCase({...value(),oracle:clone(oracle)},{kind:'define_oracle'},expectedRevision); }
function trustCase({expectedRevision=revision(),acknowledge=false}={}){
  store.assertRevision(expectedRevision);
  if(acknowledge!==true)throw new Error('TRUST_ACKNOWLEDGEMENT_REQUIRED');
  trustedSourceIdentity=sourceIdentity(value());render();renderPreview();return inspect();
}
function trustCapture({expectedRevision=revision(),capture,acknowledge=false}={}){
  store.assertRevision(expectedRevision);
  if(acknowledge!==true)throw new Error('TRUST_ACKNOWLEDGEMENT_REQUIRED');
  trustedSourceIdentity=sourceIdentity(normalizeCaptureArtifact(capture).case);
  render();renderPreview();return {status:'SOURCE_TRUSTED_FOR_SESSION'};
}
function applySource({expectedRevision=revision(),targetAxis=axis,source,trustedSource=false}){
  if(!['html','css','js'].includes(targetAxis))throw new Error('INVALID_AXIS');
  if(typeof source!=='string')throw new Error('INVALID_CASE');
  store.assertRevision(expectedRevision);validateCase({...value(),[targetAxis]:source});
  const descriptors=capturePinDescriptors(targetAxis,value()[targetAxis]);
  const remapped=resolvePinDescriptors(targetAxis,source,descriptors);
  const nextPins=new Set([...pins].filter(key=>!key.startsWith(targetAxis+'|')));
  for(const id of remapped)nextPins.add(pinKey(targetAxis,id));
  const result=commitCase({...value(),[targetAxis]:source},{kind:'source_edit',axis:targetAxis},expectedRevision,nextPins);
  return trustedSource===true?trustCase({expectedRevision:result.revision,acknowledge:true}):result;
}
function loadCase({expectedRevision=revision(),case:nextCase,trustedSource=false}){
  assertWritable();
  validateCase(nextCase);
  store.assertCanCommit(expectedRevision);
  const before=snapshotCanonical();
  pins.clear();
  captureProvenance=null;
  const result=store.commit(clone(nextCase),{kind:'case_load'},expectedRevision);
  rememberRevision(result.revision,{value:clone(result.value),pins:[]});
  persistMutation(before);
  render();
  renderPreview();
  return trustedSource===true?trustCase({expectedRevision:result.revision,acknowledge:true}):inspect();
}
async function importCapture({expectedRevision=revision(),capture,trustedSource=false}, {signal}={}){
  assertWritable();const normalized=normalizeCaptureArtifact(capture);
  validateCase(normalized.case);store.assertCanCommit(expectedRevision);
  throwIfAborted(signal);
  if(trustedSource!==true&&!isTrustedSource(normalized.case))throw new Error('TRUSTED_SOURCE_REQUIRED');
  const baseline=await runCase(normalized.case,{signal,authorized:true});
  const repeated=await runCase(normalized.case,{signal,authorized:true});
  if(baseline.status==='FAIL'&&!compatibleFailure(baseline,repeated))throw new Error('BASELINE_UNSTABLE');
  throwIfAborted(signal);
  store.assertCanCommit(expectedRevision);
  if(baseline.status==='PASS')throw new Error('CAPTURE_NOT_REPRODUCED');
  if(baseline.status!=='FAIL'){
    const reason=String(baseline.evidence?.reason||'UNRESOLVED').slice(0,160);
    throw new Error(`CAPTURE_UNRESOLVED:${reason}`);
  }
  const before=snapshotCanonical();
  pins.clear();
  const result=store.commit(clone(normalized.case),{kind:'capture_import',schema:CAPTURE_SCHEMA},expectedRevision);
  captureProvenance={...clone(normalized.provenance),importedAt:new Date().toISOString(),importedRevision:result.revision};
  rememberRevision(result.revision,{value:clone(result.value),pins:[],captureProvenance:clone(captureProvenance)});
  persistMutation(before);
  render();
  renderPreview();
  trustedSourceIdentity=sourceIdentity(value());renderPreview();
  renderHealth('FAIL');
  return {status:'IMPORTED',revision:result.revision,baseline:clone(baseline),captureProvenance:clone(captureProvenance)};
}
function resetCase({expectedRevision=revision()}={}){ return loadCase({expectedRevision,case:fixture,trustedSource:true}); }
async function probe({expectedRevision=revision(),targetAxis=axis,unitId}, {signal}={}){ assertWritable();requireTrustedSource(value());const testedRevision=expectedRevision;store.assertRevision(testedRevision);const source=value()[targetAxis];const unit=annotatedUnits(targetAxis,source).find(u=>u.id===unitId);if(!unit)throw new Error('UNIT_NOT_FOUND');if(unit.pinned||unit.protectedByDescendant||unit.protectedByAncestor)throw new Error('UNIT_PINNED');const candidate={...value(),[targetAxis]:removeUnits(source,[unit])};const result=await runCase(candidate,{signal,authorized:true});throwIfAborted(signal);store.assertRevision(testedRevision);record('probe',result,{axis:targetAxis,unitId,mutated:false,revision:testedRevision});return {...result,mutated:false,testedRevision,canonicalRevision:revision()}; }
function pin({expectedRevision=revision(),targetAxis=axis,unitId,pinned=true}){
  assertWritable();store.assertRevision(expectedRevision);
  const unit=unitsFor(targetAxis).find(u=>u.id===unitId);if(!unit)throw new Error('UNIT_NOT_FOUND');
  const key=pinKey(targetAxis,unitId);if(pins.has(key)===pinned)return inspect();
  store.assertCanCommit(expectedRevision);
  const before=snapshotCanonical();pinned?pins.add(key):pins.delete(key);
  const result=store.commit(value(),{kind:pinned?'pin':'unpin',axis:targetAxis,unitId},expectedRevision);
  rememberRevision(result.revision,{value:clone(result.value),pins:[...pins]});
  rememberExperiment({kind:pinned?'pin':'unpin',status:'OK',axis:targetAxis,unitId,revision:result.revision,at:new Date().toISOString()});
  persistMutation(before);render();return inspect();
}
async function reduce({expectedRevision=revision(),targetAxis=axis,maxTrials=80}={}, {signal}={}){
  assertWritable();store.assertRevision(expectedRevision);throwIfAborted(signal);
  const baseline=clone(value());
  if(!['html','css','js'].includes(targetAxis))throw new Error('INVALID_AXIS');
  if(!Number.isInteger(maxTrials)||maxTrials<1||maxTrials>200)throw new Error('INVALID_MAX_TRIALS');
  requireTrustedSource(baseline);
  const source=baseline[targetAxis];assertSemanticSource(targetAxis,source);const all=unitsFor(targetAxis,source);
  if(!all.length)return {status:'NO_UNITS',before:source.length,after:source.length,reduction:0,trials:0,removed:0,passes:0,revision:revision()};
  const pinDescriptors=capturePinDescriptors(targetAxis,source);
  const trialEvidence=[];
  let nextSource=source,reducedTrialCount=0,removedCount=0,passes=[],minimality='VERIFICATION_INCOMPLETE';
  // Two baseline observations precede the reduction budget. Final verification is reported separately.
  const stability=[];let previousIdentity=null,reference=null;
  for(let i=0;i<2;i++){
    const observation=await runCase(baseline,{signal,authorized:true});
    stability.push(observation.status);
    const identity=JSON.stringify(observation.evidence??null);
    if(previousIdentity!==null&&identity!==previousIdentity)throw new Error('BASELINE_UNSTABLE');
    previousIdentity=identity;reference=observation;
  }
  if(stability.some(status=>status!=='FAIL'))throw new Error('BASELINE_UNSTABLE');
  while(reducedTrialCount<maxTrials){
    const current=nextSource,all=unitsFor(targetAxis,current);
    const protectedIds=new Set(resolvePinDescriptors(targetAxis,current,pinDescriptors));
    const protectedItems=all.filter(unit=>protectedIds.has(unit.id));
    const result=await ddminReduce(all,async (kept,detail)=>{
      throwIfAborted(signal);
      const keptIds=new Set(kept.map(unit=>unit.id));
      const candidate=removeUnits(current,all.filter(unit=>!keptIds.has(unit.id)));
      const observation=await runCase({...baseline,[targetAxis]:candidate},{signal,authorized:true});
      const status=observation.status==='FAIL'&&!compatibleFailure(reference,observation)?'UNRESOLVED':observation.status;
      const hashCase=async text=>{const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify({...baseline,[targetAxis]:text})));return [...new Uint8Array(bytes)].map(x=>x.toString(16).padStart(2,'0')).join('');};
      const parentIds=new Set(detail.parentItems.map(unit=>unit.id));
      const parent=removeUnits(current,all.filter(unit=>!parentIds.has(unit.id)));
      trialEvidence.push({phase:detail.phase,status,pass:passes.length+1,removedRoots:detail.removedRoots.length===1?detail.removedRoots:[],removedRootCount:detail.removedRoots.length,parentCaseSha256:await hashCase(parent),caseSha256:await hashCase(candidate)});
      return status;
    },{protectedItems,maxTrials:maxTrials-reducedTrialCount});
    reducedTrialCount+=result.trialCount;
    const keptIds=new Set(result.items.map(unit=>unit.id));
    const removed=all.filter(unit=>!keptIds.has(unit.id));
    nextSource=removeUnits(current,removed);removedCount+=removed.length;
    passes.push({removed:removed.length,trialCount:result.trialCount});
    resolvePinDescriptors(targetAxis,nextSource,pinDescriptors);
    minimality=result.minimality;
    // Reparse after changes. A new parse can expose additional deletions.
    if(nextSource===current)break;
    if(reducedTrialCount>=maxTrials)minimality='BUDGET_EXHAUSTED';
  }
  throwIfAborted(signal);
  const remappedPinIds=resolvePinDescriptors(targetAxis,nextSource,pinDescriptors);
  const final=await runCase({...baseline,[targetAxis]:nextSource},{signal,authorized:true});
  throwIfAborted(signal);if(!compatibleFailure(reference,final))throw new Error('REDUCTION_LOST_FAILURE_IDENTITY');
  store.assertRevision(expectedRevision);
  if(nextSource===source){
    record('reduce',final,{axis:targetAxis,trials:reducedTrialCount,removed:0,passes:passes.length,minimality,trialEvidence});
    return {status:'FAIL',before:source.length,after:source.length,reduction:0,trials:reducedTrialCount,removed:0,passes:passes.length,revision:revision(),minimality,axes:[targetAxis],baselineRuns:2,finalVerificationRuns:1,stability,trialEvidence};
  }
  const beforeLength=source.length,after=nextSource.length,before=snapshotCanonical();
  const nextPins=new Set([...pins].filter(key=>!key.startsWith(`${targetAxis}|`)));
  for(const id of remappedPinIds)nextPins.add(pinKey(targetAxis,id));
  store.assertCanCommit(expectedRevision);pins=nextPins;
  const committed=store.commit({...baseline,[targetAxis]:nextSource},{kind:'reduce',axis:targetAxis,trials:reducedTrialCount,removed:removedCount,passes:passes.length},expectedRevision);
  rememberRevision(committed.revision,{value:clone(committed.value),pins:[...pins]});
  rememberExperiment({kind:'reduce',status:final.status,evidence:final.evidence||{},revision:committed.revision,at:new Date().toISOString(),axis:targetAxis,trials:reducedTrialCount,removed:removedCount,passes:passes.length,minimality,trialEvidence,reduction:beforeLength?1-after/beforeLength:0});
  persistMutation(before);trustedSourceIdentity=sourceIdentity(value());render();renderPreview();renderHealth(final.status);
  return {status:final.status,before:beforeLength,after,reduction:beforeLength?1-after/beforeLength:0,trials:reducedTrialCount,removed:removedCount,passes:passes.length,revision:revision(),minimality,axes:[targetAxis],baselineRuns:2,finalVerificationRuns:1,stability,trialEvidence};
}
function history({limit=100}={}){ return clone(experimentLedger.slice(-Math.max(1,Math.min(200,Number(limit)||100)))); }
function listRevisions({limit=MAX_RUNTIME_REVISIONS}={}){
  const bounded=Math.max(1,Math.min(MAX_RUNTIME_REVISIONS,Number(limit)||MAX_RUNTIME_REVISIONS));
  const events=new Map((store.inspect().history||[]).map(event=>[event.revision,event]));
  const currentRevision=revision();
  const items=[...revisions.entries()].reverse().slice(0,bounded).map(([rev,snapshot])=>{
    const c=snapshot?.value||{};
    const event=events.get(rev);
    return {
      revision:rev,
      current:rev===currentRevision,
      event:event?clone(event):null,
      summary:{
        htmlChars:String(c.html??'').length,
        cssChars:String(c.css??'').length,
        jsChars:String(c.js??'').length,
        oracleKind:c.oracle?.kind||null,
        pinCount:Array.isArray(snapshot?.pins)?snapshot.pins.length:0
      }
    };
  });
  return {currentRevision,retentionLimit:MAX_RUNTIME_REVISIONS,revisions:items};
}
function restore({expectedRevision=revision(),targetRevision}){
  assertWritable();store.assertCanCommit(expectedRevision);
  const snap=revisions.get(targetRevision);if(!snap)throw new Error('REVISION_NOT_FOUND');
  const before=snapshotCanonical();pins=new Set(snap.pins||[]);captureProvenance=snap.captureProvenance?clone(snap.captureProvenance):null;
  const result=store.commit(snap.value,{kind:'restore',from:targetRevision},expectedRevision);
  rememberRevision(result.revision,{value:clone(result.value),pins:[...pins],captureProvenance:clone(captureProvenance)});
  persistMutation(before);render();renderPreview();return inspect();
}
function exportCase(){const c=value(),safeCss=String(c.css).replace(/<\/style/gi,'<\\/style');return `<!doctype html><html><head><meta charset="utf-8"><style>${safeCss}</style></head><body>${c.html}<script>${String(c.js).replace(/<\/script/gi,'<\\/script')}<\/script></body></html>`;}
async function exportEvidence({expectedRevision=revision()}={}){
  requireTrustedSource(value());store.assertRevision(expectedRevision);
  const result=await run({expectedRevision});store.assertRevision(expectedRevision);
  if(result.status!=='FAIL')throw new Error('EXPORT_FAILURE_NOT_REPRODUCED');
  const reduction=experimentLedger.findLast(e=>e.kind==='reduce'&&e.revision===expectedRevision)||null;
  const payload={version:1,runner:'faultline-webmcp@0.9.1',revision:expectedRevision,case:clone(value()),expected:'FAIL',evidence:clone(result.evidence),reduction:reduction?clone(reduction):null,limits:{hostTimeoutMs:HOST_TIMEOUT_MS},limitations:['Predicate identity does not establish root cause.','Only execute reviewed source in a controlled environment.']};
  const bytes=new TextEncoder().encode(JSON.stringify(payload));
  const hash=new Uint8Array(await crypto.subtle.digest('SHA-256',bytes));
  return {schema:'faultline.reproduction.v1',payload,sha256:[...hash].map(x=>x.toString(16).padStart(2,'0')).join('')};
}
function exportBundle(){return {schema:'faultline.export.v1',revision:revision(),case:clone(value()),standaloneHtml:exportCase(),captureProvenance:clone(captureProvenance),history:history({limit:200})};}
function validateAxes(axes){if(!Array.isArray(axes)||axes.length<1||axes.length>3||axes.some(targetAxis=>!['html','css','js'].includes(targetAxis))||new Set(axes).size!==axes.length)throw new Error('INVALID_AXES');return axes;}
async function autopilot({expectedRevision=revision(),axes=['html','css','js'],maxTrialsPerAxis=60}={}, {signal}={}){
  validateAxes(axes);store.assertRevision(expectedRevision);throwIfAborted(signal);
  const baseline=await run({expectedRevision},{signal});
  store.assertRevision(expectedRevision);
  if(baseline.status!=='FAIL')throw new Error('BASELINE_NOT_FAILING');
  const results=[];let ownedRevision=expectedRevision;
  try{
    for(const targetAxis of axes){
      throwIfAborted(signal);store.assertRevision(ownedRevision);
      const result=await reduce({expectedRevision:ownedRevision,targetAxis,maxTrials:maxTrialsPerAxis},{signal});
      ownedRevision=result.revision;results.push({axis:targetAxis,...result});
    }
  }catch(error){
    if(!results.length)throw error;
    return {status:'PARTIAL',revision:ownedRevision,results,reason:String(error?.message||error).slice(0,120)};
  }
  return {status:results.some(result=>result.minimality&&result.minimality!=='TERMINAL_1_MINIMAL')?'PARTIAL':'COMPLETE',revision:ownedRevision,results,scope:'SEQUENTIAL_AXES'};
}

function renderHealth(status){$('health').textContent=status;$('health').dataset.state=status;}
function renderTrace(){
  const list=$('trace');list.replaceChildren();
  for(const entry of [...experimentLedger].reverse().slice(0,50)){
    const row=document.createElement('li'),title=document.createElement('strong'),meta=document.createElement('span'),detail=document.createElement('code');
    title.textContent=String(entry.kind||'event').toUpperCase()+' · '+String(entry.status||'UNKNOWN');
    meta.textContent=String(entry.revision||'')+' · '+new Date(entry.at).toLocaleTimeString();
    detail.textContent=JSON.stringify(entry.evidence||{});row.append(title,meta,detail);list.append(row);
  }
  $('summary').textContent=experimentLedger.length?experimentLedger.length+' evidence events · latest '+String(experimentLedger.at(-1).status||'UNKNOWN'):'No experiments yet.';
}
function escapeHtml(s){return String(s).replace(/[&<>]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;'}[c]));}
function renderUnits(){const list=$('units'),listed=units({targetAxis:axis}).units;list.innerHTML='';selectedUnitId=null;for(const unit of listed){const row=document.createElement('button');row.type='button';row.className='unit';row.dataset.unitId=unit.id;row.dataset.depth=String(unit.depth);row.setAttribute('aria-pressed','false');row.style.paddingInlineStart=`calc(12px + ${Math.min(unit.depth,6)} * 14px)`;const protection=unit.pinned?' · pinned':unit.protectedByDescendant?' · protected by pinned descendant':unit.protectedByAncestor?' · inside pinned source':'';row.innerHTML=`<span>${escapeHtml(unit.text.trim().replace(/\s+/g,' ').slice(0,120))}</span><small>${unit.kind} · depth ${unit.depth}${protection}</small>`;row.onclick=()=>{document.querySelectorAll('.unit').forEach(x=>x.setAttribute('aria-pressed','false'));row.setAttribute('aria-pressed','true');selectedUnitId=unit.id;$('probe').disabled=unit.pinned||unit.protectedByDescendant||unit.protectedByAncestor;$('pin').disabled=false;};list.appendChild(row)}$('unit-count').textContent=`${listed.length} units`;}
function renderPreview(executePreview=false){const preview=$('preview');if(!preview)return;
  preview.setAttribute('sandbox',executePreview&&isTrustedSource(value())?'allow-scripts':'');
  if(!isTrustedSource(value())){preview.srcdoc='<!doctype html><p>Source preview requires explicit trust.</p>';return;}
  previewBootstrapId=crypto.randomUUID?.()||`${Date.now()}-${Math.random()}`;
  preview.srcdoc=buildSandboxDocument(value(),previewBootstrapId,{previewOnly:true,executePreview});}
function installPreviewRunner(){
  const toolbar=document.querySelector('.preview-toolbar');
  if(!toolbar||$('preview-run'))return;
  const button=document.createElement('button');
  button.id='preview-run';
  button.type='button';
  button.className='btn ghost';
  button.textContent='Run preview JS';
  button.setAttribute('aria-label','Run canonical JavaScript in isolated preview');
  button.style.marginLeft='auto';
  const label=toolbar.querySelector('.preview-label');
  if(label)label.style.marginLeft='0';
  button.onclick=()=>renderPreview(true);
  toolbar.appendChild(button);
}
function handlePreviewNavigationMessage(event){
  const preview=$('preview');
  if(!preview||event.source!==preview.contentWindow||event.data?.type!=='faultline:preview-navigation-blocked'||event.data.bootstrapId!==previewBootstrapId)return;
  const risk=event.data.risk||{};
  renderHealth('UNRESOLVED');
  $('summary').textContent=`UNSAFE_NAVIGATION · ${risk.axis||'html'} · ${risk.capability||'navigation'}`;
}
function handlePreviewPolicyMessage(event){
  const preview=$('preview');
  if(!preview||event.source!==preview.contentWindow||event.data?.type!=='faultline:preview-policy-blocked'||event.data.bootstrapId!==previewBootstrapId)return;
  const risk=event.data.risk||{};
  renderHealth('UNRESOLVED');
  $('summary').textContent=`UNSAFE_NETWORK · ${risk.axis||'js'} · ${risk.capability||'runtime-csp-resource'}${risk.directive?` · ${risk.directive}`:''}`;
}
addEventListener('message',handlePreviewNavigationMessage);
addEventListener('message',handlePreviewPolicyMessage);
function syncActionControls(){const kind=$('action-kind').value;$('action-selector').disabled=kind==='none'||kind==='sequence';$('action-value').disabled=kind!=='set_value';$('action-checked').disabled=kind!=='set_checked';$('action-sequence').disabled=kind!=='sequence';}
function render(){const s=inspect();if($('trust-source'))$('trust-source').hidden=s.sourceTrusted;$('revision').textContent=s.revision;document.querySelectorAll('[data-axis]').forEach(b=>{const active=b.dataset.axis===axis;b.classList.toggle('active',active);b.setAttribute('aria-selected',String(active));});$('source').value=s.case[axis];$('reduce').textContent=`Reduce ${axis.toUpperCase()}`;$('oracle-kind').value=s.case.oracle.kind;$('oracle-selector').value=s.case.oracle.selector||'';$('oracle-property').value=s.case.oracle.property||'';$('oracle-equals').value=String(s.case.oracle.equals??'');$('action-kind').value=s.case.oracle.action?.kind||'none';$('action-selector').value=s.case.oracle.action?.selector||'';$('action-value').value=s.case.oracle.action?.value??'';$('action-checked').value=String(s.case.oracle.action?.checked??true);$('action-sequence').value=s.case.oracle.action?.kind==='sequence'?JSON.stringify(s.case.oracle.action.steps,null,2):'';syncActionControls();renderUnits();renderTrace();}

const REVISION_PROPERTY={expectedRevision:{type:'string',pattern:'^r[1-9]\\d*$'}};
const REQUEST_PROPERTY={requestId:{type:'string',pattern:'^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$'}};
const ACTION_STEP_SCHEMA={type:'object',additionalProperties:false,properties:{kind:{type:'string',enum:ACTION_STEP_KINDS},selector:{type:'string'},value:{type:'string'},checked:{type:'boolean'},durationMs:{type:'number',minimum:0,maximum:MAX_SEQUENCE_WAIT_MS}},required:['kind']};
const ACTION_SCHEMA={type:'object',additionalProperties:false,properties:{kind:{type:'string',enum:ACTION_KINDS},selector:{type:'string'},value:{type:'string'},checked:{type:'boolean'},steps:{type:'array',items:ACTION_STEP_SCHEMA,minItems:1,maxItems:8}},required:['kind']};
const ORACLE_SCHEMA={type:'object',additionalProperties:false,properties:{kind:{type:'string',enum:ORACLE_KINDS},errorPhase:{type:'string',enum:['initialization','action','observation']},selector:{type:'string'},property:{type:'string'},equals:{},action:ACTION_SCHEMA,delayMs:{type:'number',minimum:0,maximum:2000}},required:['kind','action']};
const CASE_SCHEMA={type:'object',additionalProperties:false,properties:{html:{type:'string'},css:{type:'string'},js:{type:'string'},oracle:ORACLE_SCHEMA},required:['html','css','js','oracle']};
const CAPTURE_STRING={type:'string',maxLength:CAPTURE_LIMITS.sourceBytes};
const CAPTURE_METADATA_STRING={type:'string',maxLength:2048};
const CAPTURE_DIAGNOSTIC_ARRAY={type:'array',maxItems:CAPTURE_LIMITS.diagnosticsEntries,items:CAPTURE_METADATA_STRING};
const CAPTURE_ARTIFACT_SCHEMA={type:'object',additionalProperties:false,properties:{
 schema:{type:'string',enum:[CAPTURE_SCHEMA]},
 capturedAt:CAPTURE_METADATA_STRING,
 source:{type:'object',additionalProperties:false,properties:{url:CAPTURE_METADATA_STRING,title:CAPTURE_METADATA_STRING,html:CAPTURE_STRING,css:CAPTURE_STRING,js:CAPTURE_STRING},required:['html','css','js']},
 oracle:ORACLE_SCHEMA,
 environment:{type:'object',additionalProperties:true},
 provenance:{type:'object',additionalProperties:true,properties:{adapter:CAPTURE_METADATA_STRING},required:['adapter']},
 diagnostics:{type:'object',additionalProperties:false,properties:{externalDependencies:CAPTURE_DIAGNOSTIC_ARRAY,consoleErrors:CAPTURE_DIAGNOSTIC_ARRAY,pageErrors:CAPTURE_DIAGNOSTIC_ARRAY}}
},required:['schema','source','oracle','provenance']};
const TOOL_DEFS=[
 ['faultline_inspect','Inspect the canonical failure case, revision, pins and semantic-unit counts.',{},async()=>inspect(),true,true],
 ['faultline_units','List canonical semantic units with hierarchy, direct pin state, and ancestor protection for one source axis.',{targetAxis:{type:'string',enum:['html','css','js']}},async input=>units(input),true,true,['targetAxis']],
 ['faultline_load_case','Replace the complete canonical HTML, CSS, JavaScript and oracle in one optimistic revision.',{...REVISION_PROPERTY,case:CASE_SCHEMA},async input=>loadCase({expectedRevision:input.expectedRevision,case:input.case}),false,true,['expectedRevision','case']],
 ['faultline_import_capture','Import requires explicit local source trust. Browser-only execution cannot authorize untrusted code.',{...REVISION_PROPERTY,...REQUEST_PROPERTY,capture:CAPTURE_ARTIFACT_SCHEMA},async(input,options)=>importCapture({expectedRevision:input.expectedRevision,capture:input.capture},options),false,true,['expectedRevision','capture']],
 ['faultline_reset_case','Reset to the built-in fixture as one guarded canonical revision while preserving recoverable history.',{...REVISION_PROPERTY},async input=>resetCase(input),false,false,['expectedRevision']],
 ['faultline_run','Execute the locked deterministic failure oracle against the inspected canonical revision. Native WebMCP options.signal cancellation is supported; requestId is an optional compatibility handle for faultline_cancel_active.',{...REVISION_PROPERTY,...REQUEST_PROPERTY},async(input,options)=>run(input,options),false,true,['expectedRevision']],
 ['faultline_cancel_active','Cancel one active long-running FAULTLINE WebMCP operation by its caller-owned requestId without affecting unrelated work.',{...REQUEST_PROPERTY},async input=>cancelActiveWebMCP(input),false,false,['requestId']],
 ['faultline_define_oracle','Replace the deterministic failure oracle using an optimistic revision guard.',{...REVISION_PROPERTY,oracle:ORACLE_SCHEMA},async input=>defineOracle(input),false,true,['expectedRevision','oracle']],
 ['faultline_apply_source','Replace one canonical HTML, CSS, or JavaScript source axis using an optimistic revision guard.',{...REVISION_PROPERTY,targetAxis:{type:'string',enum:['html','css','js']},source:{type:'string'}},async input=>applySource({expectedRevision:input.expectedRevision,targetAxis:input.targetAxis,source:input.source}),false,true,['expectedRevision','targetAxis','source']],
 ['faultline_probe','Test removing one semantic unit from the inspected canonical revision without mutating canonical state; the probe evidence trail is persisted. Native WebMCP options.signal cancellation is supported; requestId is optional.',{...REVISION_PROPERTY,...REQUEST_PROPERTY,targetAxis:{type:'string',enum:['html','css','js']},unitId:{type:'string'}},async(input,options)=>probe(input,options),false,true,['expectedRevision','targetAxis','unitId']],
 ['faultline_reduce','Delta-debug one source axis while preserving the failing oracle and rejecting stale revisions. Native WebMCP options.signal cancellation is supported; requestId is optional.',{...REVISION_PROPERTY,...REQUEST_PROPERTY,targetAxis:{type:'string',enum:['html','css','js']},maxTrials:{type:'integer',minimum:1,maximum:200}},async(input,options)=>reduce(input,options),false,false,['expectedRevision','targetAxis']],
 ['faultline_pin','Pin or unpin a semantic unit so reduction cannot remove it, guarded by canonical revision.',{...REVISION_PROPERTY,targetAxis:{type:'string',enum:['html','css','js']},unitId:{type:'string'},pinned:{type:'boolean'}},async input=>pin(input),false,true,['expectedRevision','targetAxis','unitId']],
 ['faultline_history','Read recent deterministic experiment evidence.',{limit:{type:'integer',minimum:1,maximum:200}},async input=>history(input),true,true],
 ['faultline_revisions','List bounded recoverable canonical revisions with mutation metadata for guarded restore.',{limit:{type:'integer',minimum:1,maximum:16}},async input=>listRevisions(input),true,false],
 ['faultline_restore','Restore a prior canonical revision only if the inspected current revision is still current.',{...REVISION_PROPERTY,targetRevision:{type:'string'}},async input=>restore(input),false,true,['expectedRevision','targetRevision']],
 ['faultline_export','Export a source page and a structured evidence bundle. The source page does not assert the oracle.',{},async()=>({html:exportCase(),...exportBundle()}),true,true],
 ['faultline_autopilot','Run baseline verification and reduce the requested source axes sequentially from one inspected revision. Native WebMCP options.signal cancellation is supported; requestId is optional.',{...REVISION_PROPERTY,...REQUEST_PROPERTY,axes:{type:'array',items:{type:'string',enum:['html','css','js']},minItems:1,maxItems:3,uniqueItems:true},maxTrialsPerAxis:{type:'integer',minimum:1,maximum:200}},async(input,options)=>autopilot(input,options),false,false,['expectedRevision']]
];
function registerWebMCP(){const mc=document.modelContext;if(!mc?.registerTool){$('webmcp').textContent='WebMCP unavailable';return;}const controllers=[];Promise.all(TOOL_DEFS.map(async([name,description,properties,execute,readOnly,untrustedContent,required=[]])=>{const controller=new AbortController();controllers.push(controller);await mc.registerTool({name,title:name.replace('faultline_','FAULTLINE · '),description,inputSchema:{type:'object',properties,required,additionalProperties:false},execute:async(input,options)=>await (CANCELLABLE_WEBMCP_TOOLS.has(name)?executeWebMCPOperation(name,execute,input||{},options||{}):execute(input||{},options||{})),annotations:{readOnlyHint:readOnly,untrustedContentHint:untrustedContent}},{signal:controller.signal});})).then(()=>{$('webmcp').textContent=`WebMCP ready · ${TOOL_DEFS.length} tools`;$('webmcp').dataset.state='ready';}).catch(e=>{$('webmcp').textContent='WebMCP registration error';$('webmcp').title=String(e?.message||e);});window.addEventListener('pagehide',()=>{controllers.forEach(c=>c.abort());abortAllWebMCP();},{once:true});}

window.faultline={inspect,units,trustCase,trustCapture,loadCase,importCapture,resetCase,run,defineOracle,applySource,probe,reduce,pin,history,revisions:listRevisions,restore,exportCase,exportBundle,exportEvidence,autopilot,manifest:()=>TOOL_DEFS.map(([name,description,properties,,readOnly,untrustedContent,required=[]])=>({name,description,inputSchema:{type:'object',properties,required,additionalProperties:false},readOnly,annotations:{readOnlyHint:readOnly,untrustedContentHint:untrustedContent}}))};

document.querySelectorAll('[data-axis]').forEach(b=>b.onclick=()=>{axis=b.dataset.axis;render();});
$('apply').onclick=()=>{try{applySource({source:$('source').value});}catch(e){renderHealth('ERROR');$('summary').textContent=e.message;}};
$('run').onclick=()=>run().then(r=>renderHealth(r.status)).catch(e=>{renderHealth('ERROR');$('summary').textContent=e.message;});
const trustButton=document.createElement('button');
trustButton.type='button';trustButton.className='btn ghost';trustButton.id='trust-source';
trustButton.textContent='Trust this source for this session';
trustButton.onclick=()=>{if(window.confirm('Only trust source you have reviewed. Browser execution can navigate or make requests and is not a security boundary. Trust this exact source?'))trustCase({acknowledge:true});};
$('run').insertAdjacentElement('afterend',trustButton);
$('probe').onclick=()=>selectedUnitId&&probe({unitId:selectedUnitId}).then(r=>renderHealth(r.status));
$('pin').onclick=()=>{if(!selectedUnitId)return;const key=pinKey(axis,selectedUnitId);pin({unitId:selectedUnitId,pinned:!pins.has(key)});};
$('reduce').onclick=()=>reduce({targetAxis:axis}).then(r=>renderHealth(r.status)).catch(e=>{renderHealth('ERROR');$('summary').textContent=e.message;});
$('autopilot').onclick=()=>autopilot().then(result=>{renderHealth(result.status);if(result.reason)$('summary').textContent=result.reason;}).catch(e=>{renderHealth('ERROR');$('summary').textContent=e.message;});
$('action-kind').onchange=syncActionControls;
$('lock').onclick=()=>{const actionKind=$('action-kind').value;let action;if(actionKind==='sequence'){try{action={kind:'sequence',steps:JSON.parse($('action-sequence').value)}}catch{renderHealth('ERROR');$('summary').textContent='INVALID_ACTION_SEQUENCE_JSON';return;}}else{action={kind:actionKind,selector:$('action-selector').value};if(actionKind==='set_value')action.value=$('action-value').value;if(actionKind==='set_checked')action.checked=$('action-checked').value==='true';}const oracleKind=$('oracle-kind').value,rawEquals=$('oracle-equals').value,equals=oracleKind==='dom_attribute'?(rawEquals==='null'?null:rawEquals):normalizeExpected(rawEquals);try{defineOracle({oracle:{kind:oracleKind,selector:$('oracle-selector').value,property:$('oracle-property').value,equals,action,delayMs:0}})}catch(e){renderHealth('ERROR');$('summary').textContent=String(e?.message||e);}};
$('export').onclick=()=>{const a=document.createElement('a'),blob=new Blob([exportCase()],{type:'text/html'});a.href=URL.createObjectURL(blob);a.download='faultline-source-page.html';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000);};
$('reset').onclick=()=>resetCase({expectedRevision:revision()});
restoreLocal();rememberRevision(revision(),revisions.get(revision())||{value:clone(value()),pins:[...pins]});render();renderPreview();installPreviewRunner();registerWebMCP();
if(!ownsStorage||persistenceBlocked){renderHealth('READ ONLY');$('summary').textContent=persistenceBlocked?'Stored data could not be safely recovered. Existing storage was preserved.':'Another tab owns storage or browser locks are unavailable. Close the other tab and reload to edit.';}
