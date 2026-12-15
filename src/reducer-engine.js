import { parse as parseJavaScript } from '../vendor/acorn.js';

const clone = value => JSON.parse(JSON.stringify(value));
const MAX_REVISION_SNAPSHOTS = 32;
const MAX_REVISION_LEDGER = 64;
// Bound synchronous work before materializing overlapping unit text in the UI.
const MAX_SOURCE_LENGTH = 1024 * 1024;
const MAX_UNIT_COUNT = 4096;
const MAX_STRUCTURE_DEPTH = 64;
const MAX_AST_DEPTH = 128;
const MAX_JS_TOKENS = 60000;
const MAX_SCAN_WORK = 8 * 1024 * 1024;
const MAX_UNIT_TEXT = 16 * 1024 * 1024;
const complexityError = () => new Error('SOURCE_COMPLEXITY_LIMIT');
function assertSourceLength(source){if(source.length>MAX_SOURCE_LENGTH)throw complexityError();}
function addRecord(records,record){if(records.length>=MAX_UNIT_COUNT)throw complexityError();records.push(record);}
const VOID_HTML_TAGS = new Set(['area','base','br','col','embed','hr','img','input','link','meta','param','source','track','wbr']);
const RAW_HTML_TAGS = new Set(['script','style']);

function unitId(axis,start,end){ return `${axis}:${start}:${end}`; }
function finishUnits(axis,source,records){
  const complete=records.filter(record=>Number.isInteger(record.end)&&record.end>record.start);
  if(complete.length>MAX_UNIT_COUNT)throw complexityError();
  const ids=new Map(complete.map(record=>[record,unitId(axis,record.start,record.end)]));
  const nearestCompleteParent=record=>{
    let parent=record.parent;
    while(parent&&!ids.has(parent))parent=parent.parent;
    return parent||null;
  };
  let textSize=0;
  return complete.map(record=>{
    const parent=nearestCompleteParent(record);
    let depth=0,cursor=parent;
    while(cursor){if(++depth>MAX_STRUCTURE_DEPTH)throw complexityError();cursor=nearestCompleteParent(cursor);}
    textSize+=record.end-record.start;
    if(textSize>MAX_UNIT_TEXT)throw complexityError();
    return {id:ids.get(record),axis,start:record.start,end:record.end,kind:record.kind,text:source.slice(record.start,record.end),parentId:parent?ids.get(parent):null,depth};
  }).sort((a,b)=>a.start-b.start||b.end-a.end||a.depth-b.depth||a.kind.localeCompare(b.kind));
}
function htmlTagEnd(source,start){
  let quote=null;
  for(let i=start+1;i<source.length;i++){
    const ch=source[i];
    if(quote){if(ch===quote)quote=null;continue;}
    if(ch==='"'||ch==="'"){quote=ch;continue;}
    if(ch==='>')return i+1;
  }
  return -1;
}
function parseHtmlTag(source,start){
  const end=htmlTagEnd(source,start);
  if(end<0)return null;
  const raw=source.slice(start,end);
  if(/^<\s*![^-]|^<\s*\?/.test(raw))return {special:true,end};
  const closing=/^<\s*\/\s*([A-Za-z][\w:-]*)/.exec(raw);
  if(closing)return {closing:true,tag:closing[1].toLowerCase(),end};
  const opening=/^<\s*([A-Za-z][\w:-]*)/.exec(raw);
  if(!opening)return {special:true,end};
  const tag=opening[1].toLowerCase();
  return {closing:false,tag,end,selfClosing:/\/\s*>$/.test(raw)||VOID_HTML_TAGS.has(tag)};
}
function htmlUnits(source){
  const records=[];
  const stack=[];
  for(let i=0;i<source.length;){
    if(source[i]!=='<'){i++;continue;}
    if(source.startsWith('<!--',i)){
      const close=source.indexOf('-->',i+4);
      i=close<0?source.length:close+3;
      continue;
    }
    const tag=parseHtmlTag(source,i);
    if(!tag)break;
    if(tag.special){i=tag.end;continue;}
    if(tag.closing){
      const top=stack.at(-1);
      if(top?.tag===tag.tag){top.end=tag.end;addRecord(records,top);stack.pop();}
      i=tag.end;
      continue;
    }
    const parent=stack.at(-1)||null;
    if(tag.selfClosing){addRecord(records,{tag:tag.tag,start:i,end:tag.end,kind:'element',parent});i=tag.end;continue;}
    if(RAW_HTML_TAGS.has(tag.tag)){
      const closePattern=new RegExp(`</${tag.tag}(?=[\\s/>])`,'ig');closePattern.lastIndex=tag.end;
      const closeMatch=closePattern.exec(source),closeStart=closeMatch?.index??-1;
      if(closeStart>=0){
        const closeTag=parseHtmlTag(source,closeStart);
        if(closeTag?.closing&&closeTag.tag===tag.tag){addRecord(records,{tag:tag.tag,start:i,end:closeTag.end,kind:'element',parent});i=closeTag.end;continue;}
      }
      break;
    }
    if(stack.length>=MAX_STRUCTURE_DEPTH)throw complexityError();
    stack.push({tag:tag.tag,start:i,end:null,kind:'element',parent});
    i=tag.end;
  }
  return finishUnits('html',source,records);
}
function skipCssComment(source,i,end){
  const close=source.indexOf('*/',i+2);
  return close<0?end:Math.min(end,close+2);
}
function skipCssString(source,i,end){
  const quote=source[i];
  for(let cursor=i+1;cursor<end;cursor++){
    if(source[cursor]==='\\'){cursor++;continue;}
    if(source[cursor]===quote)return cursor+1;
  }
  return end;
}
function findCssClose(source,open,end,charge){
  let depth=1,round=0,square=0;
  for(let i=open+1;i<end;i++){
    if(source.startsWith('/*',i)){i=skipCssComment(source,i,end)-1;continue;}
    if(source[i]==='"'||source[i]==="'"){i=skipCssString(source,i,end)-1;continue;}
    if(source[i]==='\\'){i++;continue;}
    if(source[i]==='('){round++;continue;}if(source[i]===')'){round=Math.max(0,round-1);continue;}
    if(source[i]==='['){square++;continue;}if(source[i]===']'){square=Math.max(0,square-1);continue;}
    if(round||square)continue;
    if(source[i]==='{')depth++;
    else if(source[i]==='}'&&--depth===0){charge(i-open+1);return i;}
  }
  charge(end-open);
  return -1;
}
function trimmedStart(source,start,end){while(start<end&&/\s/.test(source[start]))start++;return start;}
function trimmedEnd(source,start,end){while(end>start&&/\s/.test(source[end-1]))end--;return end;}
function declarationRecord(source,start,end,parent){
  const s=trimmedStart(source,start,end),e=trimmedEnd(source,s,end);
  if(e<=s)return null;
  const text=source.slice(s,e);
  const colon=text.indexOf(':');
  if(colon<=0)return null;
  const name=text.slice(0,colon).trim();
  if(!name||name.startsWith('@'))return null;
  return {start:s,end:e,kind:'declaration',parent};
}
function scanCssBody(source,start,end,parent,records,charge,depth=0){
  if(depth>MAX_STRUCTURE_DEPTH)throw complexityError();
  charge(end-start);
  let segmentStart=start,round=0,square=0;
  for(let i=start;i<end;){
    if(source.startsWith('/*',i)){i=skipCssComment(source,i,end);continue;}
    const ch=source[i];
    if(ch==='"'||ch==="'"){i=skipCssString(source,i,end);continue;}
    if(ch==='\\'){i+=2;continue;}
    if(ch==='('){round++;i++;continue;}if(ch===')'){round=Math.max(0,round-1);i++;continue;}
    if(ch==='['){square++;i++;continue;}if(ch===']'){square=Math.max(0,square-1);i++;continue;}
    if(round||square){i++;continue;}
    if(ch===';'){
      const declaration=declarationRecord(source,segmentStart,i+1,parent);
      if(declaration)addRecord(records,declaration);
      segmentStart=i+1;i++;continue;
    }
    if(ch==='{'){
      const close=findCssClose(source,i,end,charge);
      if(close<0)return;
      // A custom property can contain a balanced block as its value.
      if(/^\s*--[^:;{}]+:/.test(source.slice(segmentStart,i))){i=close+1;continue;}
      const ruleStart=trimmedStart(source,segmentStart,i);
      if(ruleStart<i){
        const nested={start:ruleStart,end:close+1,kind:'rule',parent};
        addRecord(records,nested);
        scanCssBody(source,i+1,close,nested,records,charge,depth+1);
      }
      segmentStart=close+1;i=close+1;continue;
    }
    i++;
  }
  const declaration=declarationRecord(source,segmentStart,end,parent);
  if(declaration)addRecord(records,declaration);
}
function cssUnits(source){
  let work=0;
  const charge=amount=>{work+=amount;if(work>MAX_SCAN_WORK)throw complexityError();};
  const records=[];scanCssBody(source,0,source.length,null,records,charge);
  return finishUnits('css',source,records.filter(record=>record.kind!=='declaration'||record.parent));
}

const JAVASCRIPT_UNIT_CONTAINERS=new Set(['Program','BlockStatement','StaticBlock','ClassBody']);
function parseJavaScriptProgram(source){
  let tokens=0;
  const options={ecmaVersion:'latest',allowHashBang:true,sourceType:'script',onToken:()=>{if(++tokens>MAX_JS_TOKENS)throw complexityError();}};
  try{return parseJavaScript(source,options);}
  catch(error){if(error?.message==='SOURCE_COMPLEXITY_LIMIT'||error instanceof RangeError)throw complexityError();throw error;}
}
function isAstNode(value){return Boolean(value&&typeof value==='object'&&typeof value.type==='string'&&Number.isInteger(value.start)&&Number.isInteger(value.end));}
function jsUnitKind(node){return ['MethodDefinition','PropertyDefinition','StaticBlock'].includes(node.type)?'class_member':'statement';}
function parserBackedJsUnits(source){
  const ast=parseJavaScriptProgram(source);
  const records=[];
  const visit=(node,parentRecord=null,forceUnit=false,depth=0)=>{
    if(!isAstNode(node))return;
    if(depth>MAX_AST_DEPTH)throw complexityError();
    let currentParent=parentRecord;
    if(forceUnit&&node.type!=='EmptyStatement'){
      const record={start:node.start,end:node.end,kind:jsUnitKind(node),parent:parentRecord};
      addRecord(records,record);
      currentParent=record;
    }
    for(const [key,value] of Object.entries(node)){
      if(['start','end','loc','range'].includes(key))continue;
      if(Array.isArray(value)){
        const forceChildren=(JAVASCRIPT_UNIT_CONTAINERS.has(node.type)&&key==='body')||(node.type==='SwitchCase'&&key==='consequent');
      for(const child of value)if(isAstNode(child))visit(child,currentParent,forceChildren,depth+1);
      }else if(isAstNode(value))visit(value,currentParent,false,depth+1);
    }
  };
  visit(ast,null,false);
  return finishUnits('js',source,records);
}
function legacyJsUnits(source){
  const units=[];
  const line=/[^\n;{}]+(?:\([^\n{}]*\)\s*=>\s*\{[^{}]*\}|\{[^{}]*\})?\s*;?/g;
  let match;
  while((match=line.exec(source)))if(match[0].trim())units.push({id:unitId('js',match.index,match.index+match[0].length),axis:'js',start:match.index,end:match.index+match[0].length,kind:'statement',text:match[0],parentId:null,depth:0});
  return units.sort((a,b)=>a.start-b.start||a.end-b.end);
}
function jsUnits(source){
  try{return parserBackedJsUnits(source);}catch(error){if(error?.message==='SOURCE_COMPLEXITY_LIMIT')throw error;return [];}
}
export function assertSemanticSource(axis,source){
  assertSourceLength(source);
  if(axis==='js'){try{parseJavaScriptProgram(source);}catch(error){if(error?.message==='SOURCE_COMPLEXITY_LIMIT')throw error;throw new Error('JAVASCRIPT_PARSE_ERROR');}}
}

function trimSnapshots(snapshots,currentRevision) {
  while (snapshots.size > MAX_REVISION_SNAPSHOTS) {
    const oldest = snapshots.keys().next().value;
    if (oldest === currentRevision) break;
    snapshots.delete(oldest);
  }
}

export function semanticUnits(axis,source) {
  source=String(source??'');
  assertSourceLength(source);
  if(axis==='html')return htmlUnits(source);
  if(axis==='css')return cssUnits(source);
  if(axis==='js')return jsUnits(source);
  throw new Error('INVALID_AXIS');
}

// Validate work bounds without requiring syntactically valid JavaScript to be loaded.
export function assertSourceComplexity(axis,source){semanticUnits(axis,source);}

export function removeUnits(source,units) {
  source=String(source??'');
  const ordered=[...units].map(unit=>{
    const start=Number(unit?.start),end=Number(unit?.end);
    if(!Number.isInteger(start)||!Number.isInteger(end)||start<0||end<=start||end>source.length)throw new Error('INVALID_UNIT_RANGE');
    return {start,end};
  }).sort((a,b)=>a.start-b.start||b.end-a.end);
  const collapsed=[];
  for(const range of ordered){
    const previous=collapsed.at(-1);
    if(!previous){collapsed.push(range);continue;}
    if(range.start>=previous.start&&range.end<=previous.end)continue;
    if(range.start<previous.end)throw new Error('OVERLAPPING_UNIT_RANGES');
    collapsed.push(range);
  }
  const parts=[];let cursor=0;
  for(const range of collapsed){parts.push(source.slice(cursor,range.start));cursor=range.end;}
  parts.push(source.slice(cursor));
  return parts.join('');
}

// Deletions remove a unit and its descendants. Protected descendants protect their ancestors.
export async function ddminReduce(items,evaluate,{protectedItems=[],maxTrials=100}={}) {
  if(!Number.isInteger(maxTrials)||maxTrials<1)throw new Error('INVALID_MAX_TRIALS');
  const byId=new Map(items.filter(item=>typeof item?.id==='string').map(item=>[item.id,item]));
  const directProtected=new Set(protectedItems),protectedSet=new Set(protectedItems);
  const children=new Map();
  for(const item of items){
    if(!item?.parentId)continue;
    if(!byId.has(item.parentId))throw new Error('INVALID_UNIT_HIERARCHY');
    const siblings=children.get(item.parentId)||[];siblings.push(item);children.set(item.parentId,siblings);
  }
  for(const item of items){
    const seen=new Set();let cursor=item;
    while(cursor?.parentId){
      if(seen.has(cursor))throw new Error('INVALID_UNIT_HIERARCHY');
      seen.add(cursor);cursor=byId.get(cursor.parentId);
      if(protectedSet.has(item))protectedSet.add(cursor);
    }
  }
  // A pinned unit retains its complete source, including nested units.
  const protectedDescendants=[...directProtected],visitedDescendants=new Set();
  while(protectedDescendants.length){const item=protectedDescendants.pop();
    if(visitedDescendants.has(item))continue;visitedDescendants.add(item);
    for(const child of children.get(item?.id)||[]){protectedSet.add(child);protectedDescendants.push(child);}}
  const erase=(active,roots)=>{
    const next=new Set(active),pending=[...roots];
    while(pending.length){const item=pending.pop();if(!next.delete(item))continue;
      if(item?.id)pending.push(...(children.get(item.id)||[]));}
    return next;
  };
  let active=new Set(items),count=0;
  const trials=[];
  const run=async (next,phase,roots=[])=>{
    if(count>=maxTrials)return null;
    count++;const status=await evaluate(items.filter(item=>next.has(item)),{phase,parentItems:items.filter(item=>active.has(item)),removedRoots:roots.map(item=>item?.id??String(items.indexOf(item)))});
    trials.push({keptCount:next.size,status,phase});return status;
  };
  if(await run(active,'baseline')!=='FAIL')throw new Error('BASELINE_NOT_FAILING');
  let granularity=2;
  while(true){
    const removable=items.filter(item=>active.has(item)&&!protectedSet.has(item));
    if(!removable.length)break;
    const size=Math.ceil(removable.length/granularity);let changed=false;
    for(let i=0;i<removable.length;i+=size){
      const next=erase(active,removable.slice(i,i+size));
      const status=await run(next,'search',removable.slice(i,i+size));
      if(status===null)return {items:items.filter(item=>active.has(item)),trials,trialCount:count,minimality:'BUDGET_EXHAUSTED'};
      if(status==='FAIL'){active=next;changed=true;break;}
    }
    if(changed){granularity=2;continue;}
    if(granularity>=removable.length)break;
    granularity=Math.min(removable.length,granularity*2);
  }
  // Recheck every admissible atomic deletion against the current candidate.
  // Restart after each acceptance because predicates need not be monotonic.
  while(true){
    let changed=false,unresolved=false;
    for(const item of items.filter(item=>active.has(item)&&!protectedSet.has(item))){
      const next=erase(active,[item]);const status=await run(next,'terminal',[item]);
      if(status===null)return {items:items.filter(item=>active.has(item)),trials,trialCount:count,minimality:'BUDGET_EXHAUSTED'};
      if(status==='FAIL'){active=next;changed=true;break;}
      if(status!=='PASS')unresolved=true;
    }
    if(!changed)return {items:items.filter(item=>active.has(item)),trials,trialCount:count,minimality:unresolved?'VERIFICATION_INCOMPLETE':'TERMINAL_1_MINIMAL'};
  }
}

function normalizePersistedState(persistedState) {
  if (persistedState===null||persistedState===undefined) return null;
  if (typeof persistedState !== 'object'||Array.isArray(persistedState)) throw new Error('INVALID_PERSISTED_STATE');
  const revision = persistedState.revision;
  if (!Number.isSafeInteger(revision) || revision < 1 || persistedState.value === undefined) throw new Error('INVALID_PERSISTED_STATE');
  if (!Array.isArray(persistedState.snapshots) || persistedState.snapshots.length > MAX_REVISION_SNAPSHOTS || !Array.isArray(persistedState.ledger)) throw new Error('INVALID_PERSISTED_STATE');
  const currentRevision = `r${revision}`;
  const snapshots = new Map();
  let previousSnapshotRevision=0;
  for (const entry of persistedState.snapshots) {
    if (!Array.isArray(entry) || entry.length !== 2 || typeof entry[0]!=='string' || !/^r[1-9]\d*$/.test(entry[0]) || entry[1]===undefined) throw new Error('INVALID_PERSISTED_STATE');
    const snapshotRevision = Number(entry[0].slice(1));
    if (!Number.isSafeInteger(snapshotRevision) || snapshotRevision <= previousSnapshotRevision || snapshotRevision > revision || snapshots.has(entry[0])) throw new Error('INVALID_PERSISTED_STATE');
    if(entry[0]===currentRevision && JSON.stringify(entry[1])!==JSON.stringify(persistedState.value))throw new Error('INVALID_PERSISTED_STATE');
    snapshots.set(entry[0], clone(entry[1]));
    previousSnapshotRevision=snapshotRevision;
  }
  if (!snapshots.has(currentRevision)) snapshots.set(currentRevision, clone(persistedState.value));
  trimSnapshots(snapshots,currentRevision);
  return { revision, value:clone(persistedState.value), snapshots, ledger:clone(persistedState.ledger.slice(-MAX_REVISION_LEDGER)) };
}

export function createRevisionStore(initialValue, persistedState=null) {
  const hydrated = normalizePersistedState(persistedState);
  let revision = hydrated?.revision ?? 1;
  let value = hydrated?.value ?? clone(initialValue);
  const snapshots = hydrated?.snapshots ?? new Map([['r1', clone(value)]]);
  const ledger = hydrated?.ledger ?? [];
  const current = () => `r${revision}`;
  const assertRevision = expected => { if (expected !== current()) throw new Error(`STALE_REVISION expected=${expected} current=${current()}`); };
  const assertCanCommit = expected => { assertRevision(expected);if(revision>=Number.MAX_SAFE_INTEGER)throw new Error('REVISION_EXHAUSTED'); };
  const inspect = () => ({ revision:current(), value:clone(value), history:clone(ledger) });
  const commit = (nextValue,event={},expectedRevision=current()) => {
    assertCanCommit(expectedRevision);
    value=clone(nextValue);
    revision++;
    snapshots.set(current(),clone(value));
    trimSnapshots(snapshots,current());
    ledger.push({...event,revision:current(),at:new Date().toISOString()});
    if (ledger.length > MAX_REVISION_LEDGER) ledger.splice(0,ledger.length-MAX_REVISION_LEDGER);
    return inspect();
  };
  const restore = (targetRevision,expectedRevision=current()) => { assertRevision(expectedRevision); if(!snapshots.has(targetRevision)) throw new Error('REVISION_NOT_FOUND'); return commit(snapshots.get(targetRevision),{kind:'restore',from:targetRevision},expectedRevision); };
  const dump = () => ({ version:1, revision, value:clone(value), snapshots:[...snapshots.entries()].map(([rev,snapshot])=>[rev,clone(snapshot)]), ledger:clone(ledger) });
  return { inspect, commit, restore, assertRevision, assertCanCommit, snapshot:rev=>snapshots.has(rev)?clone(snapshots.get(rev)):undefined, dump };
}
