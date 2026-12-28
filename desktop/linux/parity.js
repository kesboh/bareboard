// Runs inside disposable, instrumented copies of the two builds.
(async()=>{
  const audit={images:{},checks:[],failures:[],boards:[]};
  const check=(name,ok)=>audit[ok?'checks':'failures'].push(name);
  const frame=()=>new Promise(requestAnimationFrame);
  async function settle(){
    const start=performance.now();
    do {
      await frame();
      if(performance.now()-start>30000) throw Error('Timeout on '+state.board.name);
    } while(importing||viewer.pending||viewer.frame||!viewer.plan||
      viewer.plan.tiles.some(t=>!viewer.tiles.has(t.key)));
  }
  const key=key=>canvas.dispatchEvent(new KeyboardEvent('keydown',{key,bubbles:true}));
  await settle();
  check('directory API',$('folder').webkitdirectory===true);
  const {x,y,s}=viewer.view;
  key('+');check('zoom',viewer.view.s>s);
  key('ArrowLeft');check('pan',viewer.view.x!==x);
  key('f');check('fit',viewer.view.x===x&&viewer.view.y===y&&viewer.view.s===s);
  const grid=state.grid;
  key('g');check('grid',state.grid!==grid);key('g');
  key('m');clickBoard([200,200],true);clickBoard([300,250],true);
  check('dimension',state.dimensions.length===1);
  key('h');check('pan tool',state.tool==='pan');
  run.imperial();check('units',state.units==='in');run.mil();check('mils',state.units==='mil');run.metric();
  run.bottom();await settle();check('flip',viewer.view.flip&&state.viewSide==='Bottom');
  run.top();run['layer-colors']();await settle();check('colors',!viewer.view.flip&&!state.realistic);
  run.realistic();
  const filter=$('layer-search');
  function search(term){filter.value=term;filter.dispatchEvent(new Event('input'));return $('layers').querySelectorAll('.layer-name').length;}
  check('layer filter',!search('zzzzzzzz')&&search('')===state.layers.length);
  run['hide-all']();check('hide',state.layers.every(l=>!l.visible));
  run['show-all']();check('show',state.layers.every(l=>l.visible));
  run.help();check('help',$('dialog').open);run.close();
  const tip=document.querySelector('.board-tooltip');
  async function hover(x,y) {
    const [sx,sy]=viewer.screen(x,y),rect=canvas.getBoundingClientRect();
    canvas.dispatchEvent(new PointerEvent('pointermove',{pointerType:'mouse',clientX:rect.left+sx,clientY:rect.top+sy}));
    await until(()=>!tip.hidden);
    const text=tip.innerText;
    canvas.dispatchEvent(new PointerEvent('pointerleave'));
    return text;
  }
  key('v');
  const pad=await hover(32.6,30.85);
  check('pad tooltip without selection',pad.includes('GPIO_01')&&pad.includes('U1.1')&&!state.selection&&tip.hidden);
  audit.signals=await __SIGNAL_PROBE__;
  const button=text=>[...document.querySelectorAll('.inspector-content button:not([hidden] *)')].find(b=>b.textContent===text);
  tools.selection.choose('net','GPIO_01');
  await until(()=>button('Fit route'));
  const pick=(x,y)=>clickBoard(viewer.screen(x,y),false);
  // Sample the background of the overlay independently of the board artwork.
  function dim() {
    const sample=document.createElement('canvas');
    sample.width=viewer.canvas.width;sample.height=viewer.canvas.height;
    const ctx=sample.getContext('2d');
    state.decorate({...viewer,canvas:sample,ctx,screen:viewer.screen.bind(viewer)});
    return ctx.getImageData(0,0,1,1).data[3];
  }
  button('Fit route').click();
  const netDim=dim();
  check('impedance tooltip',(await hover(32.6,32)).includes('Ω'));
  pick(32.6,32);
  check('inspect impedance on board',document.querySelector('.signal-readout .signal-extra')?.textContent.includes('Effective Dk'));
  button('Fit route').click();
  check('clear section',!document.querySelector('.signal-readout').childElementCount);
  const camera=JSON.stringify(viewer.view);
  button('Pick on board').click();
  pick(24,35.1);pick(27,35.1);
  check('measure board picks',await until(()=>document.querySelector('.signal-metrics')?.textContent.includes('3.000 mm')));
  button('Clear path').click();
  await until(()=>!button('Clear path'));
  button('Pick partner').click();
  pick(0,0);pick(32.6,32);
  check('reject invalid partner',document.querySelector('.signal-panel').textContent.includes('Choose a different net.'));
  key('Escape');
  check('cancel partner pick',!!button('Pick partner')&&!button('Differential'));
  button('Pick partner').click();
  pick(33.4,32);
  check('manual differential partner',await until(()=>button('↔ GPIO_02'))&&
    button('Differential')?.getAttribute('aria-pressed')==='true'&&camera===JSON.stringify(viewer.view));
  button('Skew').click();
  check('manual pair skew',document.querySelector('.signal-panel').textContent.includes('pair skew'));
  button('Impedance').click();
  button('↔ GPIO_02').click();
  check('reciprocal manual partner',await until(()=>button('↔ GPIO_01')));
  button('↔ GPIO_01').click();
  await until(()=>button('↔ GPIO_02'));
  const previousRange=document.querySelector('.signal-range').textContent;
  button('Change partner').click();pick(34.2,32);
  // GPIO_03 has wider parallel runs than GPIO_02, with no local plane.
  const replaced=await until(()=>button('↔ GPIO_03'));
  const replacement=document.querySelector('.signal-range')?.textContent;
  check('replace manual partner',replaced&&!button('↔ GPIO_02')&&
    button('Differential')?.getAttribute('aria-pressed')==='true'&&
    replacement?.startsWith('Nominal ')&&replacement.includes('Ω')&&replacement!==previousRange);
  button('Reset').click();
  check('restore automatic partner',await until(()=>button('Pick partner'))&&!button('↔ GPIO_03')&&camera===JSON.stringify(viewer.view));
  button('Overview').click();
  check('overview dimming',netDim>0&&dim()===netDim);
  button('Skew').click();
  await until(()=>button('Edit group'));
  check('retain skew tab and camera',document.querySelector('.signal-tab[aria-pressed=true]').textContent==='Skew'&&
    document.querySelector('#selection-details h3').textContent==='GPIO_01'&&camera===JSON.stringify(viewer.view));
  button('Edit group').click();button('Clear').click();
  const selected=()=>[...document.querySelectorAll('.signal-panel input:checked')].map(e=>e.parentElement.textContent);
  pick(32.6,30.85); // U1.1
  pick(33.4,32); // GPIO_02
  check('add skew nets',!!button('Compare 2')&&selected().join(',')==='GPIO_01,GPIO_02'&&!!state.decorate);
  check('skew draft dimming',dim()===netDim);
  pick(32.6,32); // Deselect U1.1 via a trace on its net.
  check('remove skew net',!!button('Compare 1')&&selected().join(',')==='GPIO_02');
  pick(0,0);
  check('preserve skew draft',!!button('Compare 1')&&camera===JSON.stringify(viewer.view));
  pick(32.6,30.85);
  button('Compare 2').click();
  check('compare picked nets',await until(()=>document.querySelectorAll('.signal-channel').length===2));
  const groupCamera=JSON.stringify(viewer.view);
  check('skew dimming',dim()===netDim);
  const channels=()=>[...document.querySelectorAll('.signal-channel strong')].map(e=>e.textContent).sort().join(',');
  pick(33.4,32);
  check('remove trace in comparison',await until(()=>channels()==='GPIO_01'));
  pick(32.6,32);
  check('remove final trace',await until(()=>button('Edit group')&&!channels()&&button('Fit group')?.disabled));
  pick(0,0);
  pick(32.6,32);pick(33.4,32);pick(34.2,32);
  check('add traces rapidly',await until(()=>channels()==='GPIO_01,GPIO_02,GPIO_03'));
  // Inner traces stay pickable through the overlay when their copper is hidden.
  const visible=state.layers.filter(l=>l.visible);
  for(const layer of visible) layer.visible=false;
  pick(34.2,32);
  for(const layer of visible) layer.visible=true;
  check('remove highlighted trace on hidden layer',await until(()=>channels()==='GPIO_01,GPIO_02'));
  check('toggle without navigating',document.querySelector('#selection-details h3').textContent==='GPIO_01'&&
    groupCamera===JSON.stringify(viewer.view));
  document.querySelector('.signal-channel').click();
  check('inspect skew channel',await until(()=>button('Fit route'))&&groupCamera===JSON.stringify(viewer.view));
  button('Skew').click();
  check('restore selected skew group',document.querySelectorAll('.signal-channel').length===2);
  check('skew removal tooltip',(await hover(32.6,32)).includes('Remove from group'));
  button('Clear group').click();
  check('clear group in place',button('Clear group')?.disabled&&!channels()&&
    groupCamera===JSON.stringify(viewer.view)&&!state.decorate);
  button('Impedance').click();
  check('keep solved route after clear',!!document.querySelector('.signal-scale'));
  button('Skew').click();
  check('skew addition tooltip',(await hover(32.6,32)).includes('Add to group'));
  pick(32.6,32);
  check('restart group from board',await until(()=>channels()==='GPIO_01'&&!button('Clear group').disabled));
  let revision;
  for(const [name,b64] of __FILES__){
    const old=state.board, file=new File([Uint8Array.from(atob(b64),c=>c.charCodeAt(0))],name);
    revision=file;
    if(name.endsWith('.zip')){
      const dataTransfer=new DataTransfer();dataTransfer.items.add(file);
      for(const type of ['dragenter','dragover','drop']) window.dispatchEvent(new DragEvent(type,{dataTransfer,cancelable:true}));
    }else importFiles([file]);
    await settle();
    check(name,state.board!==old&&state.layers.length>0&&viewer.plan.tiles.length>0);
    audit.boards.push([state.board.name,state.board.format,state.layers.length,state.layers.reduce((n,l)=>n+l.features.length,0)]);
  }
  async function until(test){
    const start=performance.now();
    while(!test()&&performance.now()-start<10000) await frame();
    return !!test();
  }
  for(const id of ['parts','nets','drills','manufacturing','section','revision']){
    tools.open(id);await frame();
    check(id,!!document.querySelector('.tool-title')&&state.tab==='tools');
    if(id==='nets'){
      $('tools-pane').querySelector('.tool-result')?.click();
      check('net highlight',state.tab==='selection'&&!!state.decorate);
    }
    if(id==='manufacturing'){
      const results=()=>[...$('tools-pane').querySelectorAll('option')].find(o=>o.textContent.startsWith('Board minima'));
      check('analysis worker',await until(results));
      audit.measurements=results()?.textContent;
    }
    if(id==='section'){
      button('Draw section line').click();
      clickBoard([100,viewer.height/2],true);clickBoard([viewer.width-100,viewer.height/2],true);
      check('section result',await until(()=>$('dialog').open&&$('dialog-title').textContent==='Board cross-section'));
      run.close();
    }
    if(id==='revision'){
      const click=HTMLInputElement.prototype.click;
      try{
        HTMLInputElement.prototype.click=function(){
          const dt=new DataTransfer();dt.items.add(revision);this.files=dt.files;
          this.dispatchEvent(new Event('change'));
        };
        button('Open revision B').click();
      }finally{HTMLInputElement.prototype.click=click;}
      if(await until(()=>button('Compare board'))) button('Compare board').click();
      check('board comparison',await until(()=>document.querySelector('.revision-totals')));
      document.querySelector('.revision-output .tool-result')?.click();
      check('revision diff',await until(()=>document.querySelector('.revision-label')?.textContent==='Difference'));
      const method=document.querySelector('.revision-controls option[value=raster]').parentElement;
      method.value='raster';method.dispatchEvent(new Event('change'));
      document.querySelector('.revision-controls .revision-pairs').open=true;
      button('Compare layer').click();
      check('raster diff',await until(()=>document.querySelector('.revision-label')?.textContent==='Difference'));
    }
  }
  run['board-tab']();
  const old=state.board;
  importFiles([new File(['invalid'],'broken.zip')]);await settle();
  check('invalid import retained board',state.board===old&&!$('toast').hidden);
  run.demo();await settle();check('restore demo',state.board===demo);
  sendResult({audit});
})().catch(e=>sendResult({error:String(e)+' '+e.stack}));
