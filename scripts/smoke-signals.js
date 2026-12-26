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
  await wait('.signal-panel');
  if(document.querySelector('.signal-name')||document.querySelector('#select-current').dataset.mode!=='net')
    throw Error('Signal analysis should start in net selection mode without a route');
  const boardRect=()=>{
    const {x,y,width,height}=document.querySelector('#board').getBoundingClientRect();
    return [x,y,width,height].join(',');
  };
  const initialRect=boardRect();
  click('Browse nets');
  const search=await wait('.signal-panel input[type=search]');
  if(search.placeholder!=='Filter net names…') throw Error('Expected the net browser');
  search.value='GPIO_01';search.dispatchEvent(new Event('input'));
  search.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter'}));
  const before=(await wait('.signal-metrics')).textContent;
  if(document.querySelector('.signal-name').textContent!=='GPIO_01') throw Error('Wrong search result');
  if(!document.querySelector('.inspector .signal-profile canvas')||boardRect()!==initialRect)
    throw Error('Impedance profile must stay inside the inspector without resizing the board');
  click('Browse nets');
  if(boardRect()!==initialRect) throw Error('Closing the profile moved the board');
  if(document.querySelector('.signal-panel .tool-search').value!=='GPIO_01') throw Error('Lost net filter');
  click('Cancel');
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
  const bands=[...document.querySelectorAll('.signal-stack .stack-band')];
  const order=['mask','copper','dielectric','copper','mask'];
  if(bands.length!==order.length||order.some((kind,i)=>!bands[i].classList.contains('stack-'+kind)))
    throw Error('Expected dielectric between copper foils and masks on the outside');
  const dk=bands[2].querySelector('input[aria-label*="Dk"]');
  dk.value='3';dk.dispatchEvent(new Event('input'));
  click('Apply');
  const after=(await wait('.signal-metrics')).textContent;
  if(before===after) throw Error('Stackup edit did not update the delay');
  click('Edit stackup');
  const saved=document.querySelector('.stack-dielectric input[aria-label*="Dk"]');
  if(saved.valueAsNumber!==3||!saved.parentElement.textContent.includes('Edited'))
    throw Error('Missing edited dielectric Dk');
  click('Cancel');
  document.querySelector('[data-action="tools-tab"]').click();
  if(document.querySelector('.signal-profile,.signal-mode')) throw Error('Signal overlay still active');
  return {before,after,impedance,overlap:hits.textContent};
})()
