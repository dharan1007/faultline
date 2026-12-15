// Keep the CLI and its browser regression tests on the same context policy.
export const WORKBENCH_CONTEXT_OPTIONS=Object.freeze({
  viewport:Object.freeze({width:1280,height:800}),
  serviceWorkers:'block'
});

// Playwright 1.63 injects a service-worker registration override into every
// frame. Reading navigator.serviceWorker in an opaque sandbox throws before
// the workbench bootstrap runs. Match only the observed engine fingerprints;
// an unfamiliar error remains a failure.
export function isOpaqueFrameBlockInstrumentationError(error,browserName){
  if(error?.name!=='SecurityError'||typeof error.stack!=='string')return false;
  const lines=error.stack.split('\n');
  if(browserName==='chromium'){
    const message="Failed to read the 'serviceWorker' property from 'Navigator': Service worker is disabled because the context is sandboxed and lacks the 'allow-same-origin' flag.";
    return error.message===message&&lines.length===3&&lines[0]===`SecurityError: ${message}`&&lines[1]==='    at <anonymous>:3:15'&&lines[2]==='    at <anonymous>:5:7';
  }
  if(browserName==='webkit'){
    const message="Service Worker is disabled because the context is sandboxed and lacks the 'allow-same-origin' flag";
    // WebKit concatenates init scripts into bootstrap.js, so the line offset
    // changes when the CLI installs its WebMCP adapter.
    const accessFrame=/^    at unknown \(web-inspector:\/\/bootstrap\.js:(\d+):14\)$/.exec(lines[1]||'');
    const callerFrame=/^    at global code \(web-inspector:\/\/bootstrap\.js:(\d+):7\)$/.exec(lines[2]||'');
    const runtimeFrame=/^    at (?:unknown|executeCase) \(http:\/\/127\.0\.0\.1:\d+\/src\/runtime\.js:\d+:\d+\)$/;
    const nativeFrame=/^    at (?:appendChild|Promise) \(\[native code\]:0:0\)$/;
    return error.message===message&&lines.length>=3&&lines[0]===`SecurityError: ${message}`&&accessFrame&&callerFrame&&Number(callerFrame[1])===Number(accessFrame[1])+2&&lines.slice(3).every(line=>runtimeFrame.test(line)||nativeFrame.test(line))?true:false;
  }
  return false;
}
