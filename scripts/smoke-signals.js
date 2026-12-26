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
    const button=[...document.querySelectorAll('#tools-pane button:not([hidden] *)')].find(b=>b.textContent===text);
    if(!button) throw Error('Missing '+text);
    button.click();
  };
  await wait('#analysis-source');
  document.querySelector('[data-action="tools-tab"]').click();
  click('Signal integrity');
  const before=(await wait('.signal-metrics')).textContent;
  const initial=document.querySelector('.signal-change').textContent;
  document.querySelector('[aria-label="Next signal"]').click();
  await wait('.signal-metrics');
  if(document.querySelector('.signal-change').textContent===initial) throw Error('Next signal did not advance');
  document.querySelector('.signal-change').click();
  const search=document.querySelector('.signal-panel input[type=search]');
  search.value=initial;search.dispatchEvent(new Event('input'));
  search.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter'}));
  await wait('.signal-metrics');
  if(document.querySelector('.signal-change').textContent!==initial) throw Error('Search did not restore signal');
  click('Show worst');
  const selected=await wait('.signal-section[aria-pressed=true]');
  if(!selected.querySelector('.signal-extra').textContent.includes('Effective Dk')) throw Error('Missing section details');
  document.querySelector('.signal-profile [aria-label="Next section"]').click();
  if(selected.getAttribute('aria-pressed')==='true') throw Error('Profile did not advance section');
  click('Fit route');
  if(document.querySelector('.signal-section[aria-pressed=true]')) throw Error('Fit did not clear section');
  if(document.querySelector('.inspector-content').scrollTop>1) throw Error('Fit did not restore summary');
  const impedance=document.querySelector('.signal-range').textContent;
  const swatch=()=>document.querySelector('.signal-panel .tool-list .tool-result').style.borderLeftColor;
  const original=swatch();
  if(!impedance.includes('Ω')||!document.querySelector('.signal-assumptions strong')) throw Error('Missing impedance or assumptions');
  document.querySelector('.signal-limits').open=true;
  document.querySelector('.signal-limits input').value='140';
  click('Set');
  if(!original||original===swatch()) throw Error('Impedance scale did not update');
  if(document.querySelector('.signal-panel option[value="formula"]')) throw Error('Unexpected solver selector');
  if(document.querySelector('.signal-fallback')||!document.querySelector('.signal-assumptions details').textContent.includes('2D field solver'))
    throw Error('Expected field solver on the demo route');
  click('Fit route');
  click('Risks');
  const hits=await wait('.signal-panel .tool-list .tool-result');
  if(!hits.textContent.includes('overlap')) throw Error('Missing WebAssembly overlap result');
  hits.click();
  if(hits.getAttribute('aria-pressed')!=='true') throw Error('Finding not selected');
  document.querySelector('.signal-modes button:last-child').click();
  if(!document.querySelector('.signal-panel .tool-list').textContent.includes('missing under')) throw Error('Missing reference gaps');
  click('Skew');
  if(document.querySelector('.signal-profile')||!document.querySelector('.signal-channel .signal-delta')) throw Error('Missing timing comparison');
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
  if(document.querySelector('.signal-profile,.signal-mode')) throw Error('Signal overlay still active');
  return {before,after,impedance,overlap:hits.textContent};
})()
