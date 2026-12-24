// Injected only into disposable benchmark copies.
(async()=>{
  const input=__INPUT__;
  const file=new File([Uint8Array.from(atob(input.data),c=>c.charCodeAt(0))],input.name);
  const frame=()=>new Promise(requestAnimationFrame);
  const now=()=>performance.now();
  const hidden=()=>{if(document.hidden) throw Error('Benchmark window hidden');};
  const wait=async start=>{
    do {
      await frame();
      hidden();
      if(now()-start>90000) throw Error('Tile timeout');
    } while(importing||viewer.pending||viewer.frame||!viewer.plan||
      viewer.plan.tiles.some(t=>!viewer.tiles.has(t.key)));
    return now()-start;
  };
  canvas.style.cssText='width:758px!important;height:681px!important;max-width:none;max-height:none';
  viewer.resize();
  await wait(now());
  if(canvas.width!==1516||canvas.height!==1362) throw Error('Unexpected resolution '+canvas.width+'x'+canvas.height+' @'+devicePixelRatio);
  const rows=[],images={};
  for(let i=0;i<=3;i++){
    const row={},old=state.board;
    let start=now();
    importFiles([file]);
    row.fit=await wait(start);
    if(state.board===old) throw Error($('toast-text').textContent);
    start=now();
    viewer.zoom(1.75);
    row.zoom=await wait(start);
    start=now();
    viewer.pan(217,-83);
    row.pan=await wait(start);
    const intervals=[];
    for(let j=0;j<30;j++){
      start=now();
      viewer.pan(j<15?-12:12,j<15?5:-5);
      await frame();
      hidden();
      intervals.push(now()-start);
    }
    row.frames=intervals;
    await wait(now());
    if(!viewer.queue.worker) throw Error('Renderer fell back to main thread');
    if(i) rows.push(row);
  }
  // Read back only after timing to avoid changing Chromium's canvas backend.
  images.pan=canvas.toDataURL();
  viewer.fit(); await wait(now());
  images.fit=canvas.toDataURL();
  const gl=document.createElement('canvas').getContext('webgl');
  const ext=gl?.getExtension('WEBGL_debug_renderer_info');
  return {board:{images,rows,pixelTransfer:!!globalThis.bareboardPixelTransfer,worker:!!viewer.queue.worker,width:canvas.width,height:canvas.height,
    renderer:ext?gl.getParameter(ext.UNMASKED_RENDERER_WEBGL):null,ua:navigator.userAgent,
    bounds:viewer.bounds,layers:state.layers.map(l=>[l.kind,l.features.length]),warnings:state.board.warnings}};
})().then(sendResult).catch(e=>sendResult({error:String(e)+' '+e.stack}));
