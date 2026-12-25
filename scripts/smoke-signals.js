// DOM-only probe shared by the WebView2 and WebKitGTK smoke tests.
// Run on the built-in board, after the embedded worker sources are ready.
(async()=>{
  const wait=async selector=>{
    const start=performance.now();
    while(!document.querySelector(selector)) {
      if(performance.now()-start>10000) throw Error('Missing '+selector);
      await new Promise(resolve=>setTimeout(resolve,25));
    }
    return document.querySelector(selector);
  };
  const click=text=>{
    const button=[...document.querySelectorAll('#tools-pane button')].find(b=>b.textContent===text);
    if(!button) throw Error('Missing '+text);
    button.click();
  };
  await wait('#analysis-source');
  document.querySelector('[data-action="tools-tab"]').click();
  click('Signal integrity');
  const before=(await wait('.signal-metrics')).textContent;
  click('Fit route');
  click('Risks');
  const hits=await wait('.signal-panel .tool-list .tool-result');
  if(!hits.textContent.includes('overlap')) throw Error('Missing WebAssembly overlap result');
  hits.click();
  click('Skew');
  click('Edit group');
  click('Clear');
  document.querySelector('.signal-panel input[type=checkbox]').click();
  click('Compare 1');
  await wait('.signal-tabs');
  click('Route');
  click('Edit stackup');
  document.querySelectorAll('.signal-panel input')[2].value='3';
  click('Apply');
  const after=(await wait('.signal-metrics')).textContent;
  if(before===after) throw Error('Stackup edit did not update the delay');
  document.querySelector('[data-action="tools-tab"]').click();
  return {before,after,overlap:hits.textContent};
})()
