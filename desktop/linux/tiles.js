// Compare transferred worker bitmaps against the same camera rendered locally.
(async () => {
  async function settle() {
    const start = performance.now();
    do {
      await new Promise(requestAnimationFrame);
      if (performance.now()-start>20000) throw Error('Tile timeout');
    } while (importing || viewer.pending || viewer.frame || !viewer.plan ||
             viewer.plan.tiles.some(t=>!viewer.tiles.has(t.key)));
    await new Promise(r=>setTimeout(r,200));
  }
  await settle();
  const input = __BOARD_FILE__;
  if (input) {
    const bytes = Uint8Array.from(atob(input.data), c=>c.charCodeAt(0));
    importFiles([new File([bytes], input.name)]);
    await settle();
    if (state.board===demo) throw Error($('toast-text').textContent);
  }
  const results = {};
  for (const mode of ['worker','local']) {
    if (mode==='local') {
      viewer.queue.makeWorker=null;
      installBoard(state.board,null);
    }
    viewer.fit();
    await settle();
    const images={fit:canvas.toDataURL()};
    for (const factor of [0.66,1.28,1]) {
      viewer.fit();
      viewer.zoom(factor);
      await settle();
      images['zoom'+factor]=canvas.toDataURL();
      viewer.pan(117,-57);
      await settle();
      images['pan'+factor]=canvas.toDataURL();
    }
    if (!!viewer.queue.worker !== (mode==='worker')) throw Error('Unexpected renderer for '+mode);
    results[mode]={images,pixelTransfer:!!globalThis.bareboardPixelTransfer,width:canvas.width,height:canvas.height,dpr:viewer.dpr};
  }
  return results;
})().then(sendResult).catch(e=>sendResult({error:String(e)}));
