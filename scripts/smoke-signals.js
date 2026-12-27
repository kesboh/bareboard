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
    const button=[...document.querySelectorAll('.inspector-content button:not([hidden] *):not([hidden])')].find(b=>b.textContent===text);
    if(!button) throw Error('Missing '+text);
    button.click();
  };
  await wait('#analysis-source');
  document.querySelector('[data-action="tools-tab"]').click();
  const boardRect=()=>{
    const {x,y,width,height}=document.querySelector('#board').getBoundingClientRect();
    return [x,y,width,height,document.querySelector('.inspector').offsetWidth].join(',');
  };
  const initialRect=boardRect();
  if(document.querySelector('#tools-pane').textContent.includes('Signal integrity')) throw Error('Duplicate signal tool');
  click('Nets');
  const search=await wait('#tools-pane input[type=search]');
  const selectedNet=()=>document.querySelector('#selection-details .board-card h3')?.textContent;
  if(search.placeholder!=='Filter net names…') throw Error('Expected the net browser');
  search.value='GPIO_01';search.dispatchEvent(new Event('input'));
  search.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter'}));
  if(selectedNet()!=='GPIO_01'||document.querySelector('.signal-panel')||
    document.querySelector('.signal-tab[aria-pressed=true]')?.textContent!=='Overview'||
    !document.querySelector('#selection-details .pin-row')) throw Error('Missing default net overview');
  // Change tabs while the worker is still building the board index.
  click('Skew');
  click('Impedance');
  const before=(await wait('.signal-metrics')).textContent;
  if(selectedNet()!=='GPIO_01') throw Error('Wrong search result');
  if(!document.querySelector('.inspector .signal-scale')||boardRect()!==initialRect)
    throw Error('Impedance summary must stay inside the inspector without resizing the board');
  click('Pick on board');
  await wait('.signal-pick-hint:not(:empty)');
  click('Cancel');
  if(document.querySelector('.signal-pick-hint').textContent||boardRect()!==initialRect)
    throw Error('Cancelling board picking should restore the route in place');
  click('Browse nets');
  if(boardRect()!==initialRect) throw Error('Closing the route moved the board');
  const previous=document.querySelector('#tools-pane .tool-search');
  if(previous.value!=='GPIO_01') throw Error('Lost net filter');
  previous.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}));
  await wait('.signal-metrics');
  if(document.querySelector('#selection-pane').hidden||selectedNet()!=='GPIO_01')
    throw Error('Cancelling the net browser lost the impedance view');
  const compact=()=>{
    const scale=document.querySelector('.signal-scale');
    if(document.querySelector('.signal-panel').textContent.includes('Edit stackup'))
      throw Error('Stackup editing belongs in the Stackup tab');
    const nominal=scale.querySelector('.signal-range').textContent.startsWith('Nominal');
    if(nominal&&(!scale.querySelector('.signal-reference')||scale.querySelector('.signal-bar')))
      throw Error('Expected an explicit missing reference warning instead of a colour scale');
    if(document.querySelector('.signal-panel canvas,.signal-step,.signal-report,.signal-limits')||
      !nominal&&(scale.querySelectorAll('.signal-bar span').length!==5||
      [...scale.querySelectorAll('.signal-ticks span')].map(t=>t.textContent).join(',')!=='40,45,55,60')||
      /target|tolerance|show worst/i.test(scale.textContent))
      throw Error('Expected only the impedance range and fixed colour legend');
    if(document.querySelector('.signal-panel .tool-list,.signal-sections,.signal-section')||
      [...document.querySelectorAll('.signal-panel button')].some(b=>/parallel runs?|reference gaps?/i.test(b.textContent)))
      throw Error('Route should not include a section list or risk counters');
  };
  compact();
  const readout=()=>document.querySelector('.signal-readout');
  const impedance=document.querySelector('.signal-range').textContent;
  if(!impedance.includes('Ω')||!document.querySelector('.signal-assumptions strong')) throw Error('Missing impedance or assumptions');
  click('Fit route');
  if(readout().childElementCount||readout().offsetHeight) throw Error('Fit did not clear section');
  if(document.querySelector('.inspector-content').scrollTop>1) throw Error('Fit did not restore summary');
  if(document.querySelector('.signal-panel option[value="formula"]')) throw Error('Unexpected solver selector');
  if(document.querySelector('.signal-fallback')||!document.querySelector('.signal-assumptions details').textContent.includes('2D field solver'))
    throw Error('Expected field solver on the demo route');
  if([...document.querySelectorAll('.signal-tab')].map(b=>b.textContent).join(',')!=='Overview,Impedance,Skew')
    throw Error('Expected three net tabs');
  click('Skew');
  if(document.querySelector('.signal-scale')||!document.querySelector('.signal-channel .signal-delta')) throw Error('Missing timing comparison');
  click('Edit group');
  click('Clear');
  const groupFilter=document.querySelector('.signal-panel input[type=search]');
  groupFilter.value='GPIO_01';groupFilter.dispatchEvent(new Event('input'));
  click('Add matches');
  groupFilter.value='GPIO_02';groupFilter.dispatchEvent(new Event('input'));
  click('Show selected');
  const net=document.querySelector('.signal-panel .tools-check').textContent;
  if(net!=='GPIO_01'||document.querySelectorAll('.signal-panel .tools-check').length!==1) throw Error('Unexpected group selection');
  click('Show all');
  if(groupFilter.value!=='GPIO_02') throw Error('Lost skew net filter');
  click('Compare 1');
  await wait('.signal-summary');
  click('Edit group');
  click('Clear');
  click('Cancel');
  if(!document.querySelector('.signal-summary').textContent.includes('1 of 1 channel'))
    throw Error('Cancelled edits changed the skew group');
  click('Impedance');
  const editStackup=()=>{
    document.querySelector('[data-action="stackup-tab"]').click();
    document.querySelector('#stackup-pane button').click();
  };
  editStackup();
  const bands=[...document.querySelectorAll('.signal-stack .stack-band')];
  const order=['mask','copper','dielectric','copper','mask'];
  if(bands.length!==order.length||order.some((kind,i)=>!bands[i].classList.contains('stack-'+kind)))
    throw Error('Expected dielectric between copper foils and masks on the outside');
  const dk=bands[2].querySelector('input[aria-label*="Dk"]');
  dk.value='3';dk.dispatchEvent(new Event('input'));
  click('Apply');
  const after=(await wait('.signal-metrics')).textContent;
  if(before===after) throw Error('Stackup edit did not update the delay');
  editStackup();
  const saved=document.querySelector('.stack-dielectric input[aria-label*="Dk"]');
  if(saved.valueAsNumber!==3||!saved.parentElement.textContent.includes('Edited'))
    throw Error('Missing edited dielectric Dk');
  click('Cancel');
  await wait('.signal-metrics');
  if(selectedNet()!=='GPIO_01'||boardRect()!==initialRect)
    throw Error('Stackup editor lost the inspected net or resized the board');
  // GPIO_25 has two disconnected runs. Both belong on the map, but only
  // the chosen run can contribute to path length and propagation delay.
  click('Browse nets');
  const filter=await wait('#tools-pane input[type=search]');
  filter.value='GPIO_25';filter.dispatchEvent(new Event('input'));
  filter.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter'}));
  const overview=(await wait('.signal-metrics')).textContent;
  compact();
  const range=()=>document.querySelector('.signal-range').textContent;
  const fullRange=range();
  if(!overview.includes('Endpoints4')||overview.includes('Delay')||
    !fullRange.includes('Ω')||!fullRange.includes('–'))
    throw Error('Incomplete whole-net overview');
  document.querySelector('.signal-ends summary').click();
  await wait('.signal-ends select');
  document.querySelectorAll('.signal-ends select')[1].selectedIndex=2;
  click('Trace selected path');
  await wait('.signal-ends .inspection-note');
  if(document.querySelector('.signal-metrics').textContent!==overview||range()!==fullRange)
    throw Error('Invalid endpoint pair hid local impedance');
  document.querySelectorAll('.signal-ends select')[1].selectedIndex=1;
  click('Trace selected path');
  const checkPath=async()=>{
    const metrics=await wait('.signal-endpoints:has(.signal-ends:not([open])) + .signal-metrics');
    compact();
    if(!metrics.textContent.includes('Path length')||!metrics.textContent.includes('Delay')||range()!==fullRange)
      throw Error('Expected path measurements and the whole-net impedance map');
  };
  await checkPath();
  click('Overview');
  if(selectedNet()!=='GPIO_25'||document.querySelector('.signal-scale')||boardRect()!==initialRect)
    throw Error('Overview lost the selected net or changed the board');
  click('Impedance');
  await checkPath();
  document.querySelector('[data-action="selection-tab"]').click();
  await checkPath();
  click('Clear path');
  await wait('.signal-endpoints:first-child');
  if(document.querySelector('.signal-metrics').textContent!==overview)
    throw Error('Clearing a path did not restore the whole net');
  document.querySelector('[data-action="tools-tab"]').click();
  if(document.querySelector('.signal-panel')) throw Error('Signal overlay still active');
  return {before,after,impedance,net};
})()
