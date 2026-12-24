// Inserted inside the bundled main module in a temporary test copy only.
(async () => {
  const frame = () => new Promise(requestAnimationFrame);
  const now = () => performance.now();
  async function measure(action) {
    const start = now();
    action();
    do {
      await frame();
      if (now()-start > 15000) throw Error('Timeout: '+$('status').textContent);
    } while (importing || viewer.frame || viewer.pending || !viewer.plan ||
             viewer.plan.tiles.some(t => !viewer.tiles.has(t.key)));
    viewer.ctx.getImageData(0,0,canvas.width,canvas.height);
    return now()-start;
  }
  const gerber = '%FSLAX24Y24*%%MOMM*%%ADD10C,8*%%ADD11C,4*%%ADD12C,0.15*%'+
    'D10*X0Y0D03*X120000Y0D03*%LPC*%D11*X0Y0D03*%LPD*%D12*X0Y40000D02*X120000Y-40000D01*M02*';
  const pads = Array.from({length:10000},(_,i)=>'<Pad><Location x="'+i%125+'" y="'+Math.floor(i/125)+
    '"/><StandardPrimitiveRef id="pad"/></Pad>').join('');
  const xml = '<IPC-2581><Content><DictionaryStandard units="MILLIMETER"><EntryStandard id="pad">'+
    '<RectCenter width="0.6" height="0.75"/></EntryStandard></DictionaryStandard></Content>'+
    '<Ecad><CadHeader units="MILLIMETER"/><CadData><Layer name="F.Cu" layerFunction="CONDUCTOR" side="TOP"/>'+
    '<Step name="board"><LayerFeature layerRef="F.Cu"><Set net="GND">'+pads+
    '</Set></LayerFeature></Step></CadData></Ecad></IPC-2581>';
  canvas.style.cssText='width:1024px!important;height:720px!important;max-width:none;max-height:none';
  state.grid=false;
  viewer.resize();
  await measure(()=>viewer.fit());
  if(canvas.width!==1024 || canvas.height!==720) throw Error('Unexpected canvas '+canvas.width+'x'+canvas.height);
  const results={};
  for(const [name,file] of [['demo'],['polarity',new File([gerber],'rings.gtl')],['pads',new File([xml],'pads.xml')]]) {
    const rows=[], images={};
    for(let i=0;i<8;i++) {
      const before=state.board;
      const fit=await measure(()=>file?importFiles([file]):installBoard(demo));
      if(file && before===state.board) throw Error(name+i+' '+$('toast-text').textContent);
      if(!i) images.fit=canvas.toDataURL();
      const zoom=await measure(()=>viewer.zoom(1.75));
      if(!i) images.zoom=canvas.toDataURL();
      const pan=await measure(()=>viewer.pan(217,-83));
      if(i) rows.push({fit,zoom,pan});
    }
    results[name]={rows,images,worker:!!viewer.queue.worker,bounds:viewer.bounds,
      layers:state.layers.map(l=>[l.kind,l.features?.length??l.featureCount])};
  }
  return results;
})().then(sendResult).catch(e=>sendResult({error:String(e)+' '+e.stack}));
