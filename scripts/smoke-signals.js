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
  const impedance=document.querySelector('.signal-profile .inspection-note').textContent;
  const swatch=()=>document.querySelector('.signal-panel .tool-list .tool-result').style.borderLeftColor;
  const original=swatch();
  if(!impedance.includes('Ω')||!document.querySelector('.signal-assumptions strong')) throw Error('Missing impedance or assumptions');
  document.querySelector('.signal-limits').open=true;
  document.querySelector('.signal-limits input').value='140';
  click('Set');
  if(!original||original===swatch()) throw Error('Impedance scale did not update');
  const method=document.querySelector('.signal-panel select');
  method.value='formula';method.dispatchEvent(new Event('change'));
  await wait('.signal-metrics');
  const formula=document.querySelector('.signal-profile .inspection-note').textContent;
  if(formula===impedance) throw Error('Field solver did not change the impedance');
  const field=document.querySelector('.signal-panel select');
  field.value='field';field.dispatchEvent(new Event('change'));
  await wait('.signal-metrics');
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
  return {before,after,impedance,formula,overlap:hits.textContent};
})()
