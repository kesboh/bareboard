import {dimension,coordinate} from './units.js';
import {measurementPool,measurementLayers} from './measurement-pool.js';
import {element,note,row,button,choice,field,number,toggle,result,list} from './controls.js';
import {catalog,artworkOf,drillCsv,attachNets,electricalLayer} from './inspection.js';
import {snapPoint,constrain,distance} from './measure.js';
import {selectionController} from './selection.js';
import {saveBlob,exportCamera,exportPng} from './export.js';
import {svg} from './icons.js';
import {revisionPanel,sectionView} from './review.js';

const entries=[['parts','Components','chip'],['nets','Nets','nets'],['drills','Drill table','holes'],
  ['manufacturing','Manufacturing measurements','ruler'],['section','Cross-section','section'],['revision','Compare revisions','revisions'],
  ['measure','Measurements','ruler'],['export','Export image','download']];
const accent='#73efcf',palette=['#6ce0cc','#ffbe75','#92b7ff','#ed93de','#f8df76','#a7e883','#ff967d'];
const link=(text,click)=>button(text,click,'link-button');

export function inspectionTools({state,viewer,refresh,refreshStatus,refreshSelection,changeSide,openDialog,showToast}) {
  const pane=document.getElementById('tools-pane'),dialog=document.getElementById('dialog');
  const content=element('div','tool-content');
  let current='',index,netIndex,worker,tracer,overlay,first,mode='Auto',sectionStart,cutting=false;
  let signalWorker,busyPanel;
  const queuedPicks=[];
  let measurements=null,revision={},dispose,sectionResult;
  const size=v=>dimension(v,state.units,4,true);
  let redrawUnits;
  const isGerber=()=>(state.step.format||state.board.format)==='Gerber';
  function prepareNets() {
    if(!isGerber()) attachNets(state.board.boards);
  }
  function data(namedOnly=false) {
    if(index) return index;
    prepareNets();
    if(namedOnly) return netIndex??=catalog(state.layers,true);
    netIndex=null;
    return index=catalog(state.layers);
  }
  const sources=()=>({layers:state.layers,profile:viewer.profile});
  const status=element('div','tool-progress');status.hidden=true;
  const body=element('div','tool-body');
  const selection=selectionController({state,viewer,data,enter,refreshSelection,highlight,clearOverlay,focus,
    changeSide,open,run,cancel,showToast});
  function enter(mode) {
    if(state.tab==='tools') {leave(mode==='net');state.selection=null;}
    state.selectionMode=mode;state.tab='selection';state.tool='select';
  }
  state.dimensions=[];
  function clearOverlay() {
    overlay=null;state.decorate=null;viewer.schedule();
  }
  function highlight(groups=[],dim=.66,frame=null,bitmap=null,annotate=null) {
    overlay={groups,dim,frame,bitmap,annotate};
    state.decorate=drawOverlay;viewer.schedule();
  }
  function drawOverlay(v) {
    const {ctx,canvas,view}=v,{groups,dim,frame,bitmap}=overlay;
    const s=v.dpr*view.s,dir=view.flip?-1:1;
    ctx.save();ctx.resetTransform();
    if(dim) {ctx.fillStyle='rgba(20,20,20,'+dim+')';ctx.fillRect(0,0,canvas.width,canvas.height);}
    ctx.setTransform(s*dir,0,0,-s,canvas.width/2-view.x*s*dir,canvas.height/2+view.y*s);
    const dx=(canvas.width/2+2)/s,dy=(canvas.height/2+2)/s;
    const clip=[view.x-dx,view.y-dy,view.x+dx,view.y+dy];
    if(bitmap) {
      const [x,y,w,h]=bitmap.rect;
      ctx.save();ctx.scale(1,-1);ctx.globalAlpha=bitmap.opacity;ctx.imageSmoothingEnabled=false;ctx.drawImage(bitmap.image,x,-y,w,h);ctx.restore();
    }
    for(const [color,features,alpha=1,layer] of groups) {
      if(layer&&(!(state.solo?state.active===layer:layer.visible)||!layer.opacity)) continue;
      ctx.fillStyle=ctx.strokeStyle=color;ctx.globalAlpha=alpha*(layer?.opacity??1);
      v.geometry.paintFeatures(ctx,features,s,clip);
    }
    if(frame) {
      const [l,b,r,t]=frame,p=5/view.s;
      ctx.strokeStyle='#fff';ctx.lineWidth=1.5/view.s;ctx.globalAlpha=1;
      ctx.setLineDash([4/view.s,3/view.s]);ctx.strokeRect(l-p,b-p,r-l+2*p,t-b+2*p);
    }
    ctx.restore();
    overlay.annotate?.(v);
  }
  function focus(bounds,margin=2,keepPanel=false) {
    if(!bounds?.every(Number.isFinite)) return;
    const [l,b,r,t]=bounds;
    viewer.view.x=(l+r)/2;viewer.view.y=(b+t)/2;
    const s=Math.min(viewer.width*.73/(r-l+margin),viewer.height*.68/(t-b+margin));
    viewer.zoom(s/viewer.view.s);refreshStatus();
    if(!keepPanel&&matchMedia('(max-width:620px)').matches) document.querySelector('.workspace').classList.remove('inspector-overlay');
  }
  function cancel() {
    viewer.queue.releaseTrace();
    if(worker&&worker===tracer) {tracer=null;selection.cancelTrace();}
    if(worker===signalWorker) {signalWorker=null;queuedPicks.length=0;}
    worker?.terminate();worker=null;
    if(busyPanel) busyPanel.inert=false;
    busyPanel=null;status.hidden=true;
  }
  function makeWorker(source) {
    const bundled=document.getElementById(source)?.textContent;
    const url=bundled?URL.createObjectURL(new Blob([bundled],{type:'text/javascript'})):
      new URL(source==='worker-source'?'./worker.js':'./analysis-entry.js',document.baseURI);
    try {return new Worker(url,{type:bundled?'classic':'module'});}
    finally {if(bundled) URL.revokeObjectURL(url);}
  }
  function startTrace(request,retry) {
    const layers=state.layers.filter(electricalLayer);
    const profile=viewer.profile;
    const copperCount=state.step.stackup?.copperCount;
    // ODB++ can carry EDA attributes attached to the UI's copy after import.
    const port=isGerber()&&viewer.queue.tracePort(layers.map(l=>l.index),retry);
    if(!port) return worker.postMessage({...request,layers,profile,copperCount});
    const metadata=layers.map(({features,layerProfile,featureIds,...rest})=>rest);
    worker.postMessage({...request,layers:metadata,profile,copperCount,port},[port]);
  }
  function run(task,params,done,source='analysis-source',preview) {
    cancel();
    const tracing=task==='connectivity',signal=task==='signal'||task==='power',reuse=tracing?tracer:signal&&signalWorker;
    (state.tab==='selection'?document.getElementById('selection-pane'):content).prepend(status);
    // The shared net tabs stay available while a signal calculation runs.
    busyPanel=signal?document.querySelector('#selection-details .signal-panel'):body;
    busyPanel.inert=true;status.hidden=false;
    const label=element('span',null,tracing?'Tracing copper…':'Working…');
    status.replaceChildren(label,link('Cancel',cancel));
    const fail=message=>{cancel();showToast('Could not finish',message,'warning',0);};
    try {
      worker=reuse||(task==='manufacturing'?measurementPool(()=>makeWorker(source)):makeWorker(source));
      if(tracing) tracer=worker;
      if(signal) signalWorker=worker;
      const pending=worker;
      worker.onmessage=({data})=>{
        if(pending!==worker) return;
        if(tracing) viewer.queue.releaseTrace();
        if(data.progress) {label.textContent=data.progress;if(data.partial) preview?.(data.partial);return;}
        if(data.error) return fail(data.error);
        if(tracing||signal) {
          pending.onmessage=pending.onerror=null;
          worker=null;
        }
        cancel();done(data.board??data.result);
        while(signal&&!worker&&queuedPicks.length) selection.pick(viewer.screen(...queuedPicks.shift()));
      };
      worker.onerror=e=>{if(pending===worker) fail(e.message||'Analysis worker stopped.');};
      const request={...params,task};
      if(signal&&!reuse) {
        prepareNets();
        request.netPairs=state.step.netPairs;
        request.copperCount=state.step.stackup?.copperCount;
        request.profile=viewer.profile;
        request.layers=state.layers.filter(electricalLayer);
      }
      if(tracing&&!reuse) startTrace(request,()=>{
        pending.terminate();worker=tracer=null;
        run(task,params,done,source);
      });
      else worker.postMessage(request);
    } catch(error) {
      if(tracing&&!worker) selection.cancelTrace();
      fail(error.message);
    }
  }
  function reset(keepDimensions=false) {
    leave();
    body.replaceChildren();redrawMeasures=null;
    tracer?.terminate();tracer=null;
    selection.reset();index=netIndex=measurements=sectionResult=null;
    revision.output?.bitmaps?.forEach(b=>b.close());revision={};
    if(!keepDimensions) state.dimensions=[];
    current='';state.tool='select';
  }
  function leave(keepSignals=false) {
    queuedPicks.length=0;
    if(!keepSignals) {signalWorker?.terminate();signalWorker=null;}
    cancel();dispose?.();dispose=redrawUnits=null;clearOverlay();
    if(first) state.selection=null;
    state.snap=null;state.measure=[];first=sectionStart=null;cutting=false;
    if(state.tool==='measure') state.tool='select';
  }
  function open(id='',initial) {
    if(id==='export') return exportDialog();
    leave(id==='nets');
    if(id==='nets'&&selection.net) selection.suspend();
    else selection.clear();
    current=id;
    if(id==='parts'||id==='nets') state.selectionMode=id==='parts'?'component':'net';
    state.tab='tools';state.tool=id==='measure'?'measure':'select';
    const workspace=document.querySelector('.workspace');
    workspace.classList.remove('inspector-hidden');
    if(matchMedia('(max-width:850px)').matches) workspace.classList.add('inspector-overlay');
    refresh();pane.parentElement.scrollTop=0;
    body.replaceChildren();
    if(!id) {body.append(menu());return;}
    const title=entries.find(e=>e[0]===id)[1];
    body.append(row(link('‹ Tools',()=>open()),element('h3','tool-title',title)));
    if(id==='measure') measurePanel();
    if(id==='parts'||id==='nets') selection.browser(body,id);
    if(id==='drills') drillPanel();
    if(id==='manufacturing') manufacturingPanel();
    if(id==='section') sectionPanel(initial);
    if(id==='revision') {
      const panel=revisionPanel({body,state,viewer,run,revision,highlight,clearOverlay,focus,showToast});
      dispose=panel.dispose;redrawUnits=panel.updateUnits;
    }
  }
  function menu() {
    const el=element('div','tool-links');
    for(const [id,title,icon] of entries) {
      const b=button('',()=>open(id),'tool-link');
      b.innerHTML=svg(icon);b.append(element('span',null,title));
      b.insertAdjacentHTML('beforeend',svg('chevron'));el.append(b);
    }
    return el;
  }

  function drillPanel() {
    const {groups,holes}=data();
    const controls=element('div','tool-detail'),rows=element('div','tool-list');
    let filter='',colored=false,isolate=false,selected,position=-1;
    const colors=new Map([...new Set(holes.map(h=>h.diameter))].sort((a,b)=>a-b).map((d,i)=>[d,palette[i%palette.length]]));
    const filtered=()=>groups.filter(([r])=>!filter||(r.info.plating||'Unknown')===filter);
    function paint() {
      const all=selected?[selected]:filtered();
      const active=selected?.[position];
      highlight(all.map(g=>[colored?colors.get(g[0].diameter):accent,g.map(artworkOf)]),isolate?1:.65,active?.bounds);
    }
    function select(g) {
      if(selected!==g) position=-1;
      selected=g;
      const h=g[0];
      const counter=element('span',null,position<0?g.length+' hits':(position+1)+' / '+g.length);
      function move(n) {
        position=position<0?(n>0?0:g.length-1):(position+n+g.length)%g.length;
        counter.textContent=(position+1)+' / '+g.length;focus(g[position].bounds,4);paint();
      }
      controls.replaceChildren(element('strong',null,h.type+' · '+size(h.diameter)),
        note([h.finished&&'Finished '+size(h.finished),h.nominal&&'Nominal '+size(h.nominal),h.tool&&'Tool '+size(h.tool),h.span].filter(Boolean).join(' · ')),
        row(button('Prev',()=>move(-1)),counter,button('Next',()=>move(1))),link('All sizes',()=>{selected=null;controls.replaceChildren();paint();viewer.fit();refreshStatus();}));
      paint();
    }
    function render(retain=false) {
      if(!retain) {selected=null;controls.replaceChildren();}
      list(rows,filtered(),g=>result(size(g[0].diameter)+' · '+g.length+'×',
        [g[0].type,g[0].info.plating,g[0].span].filter(Boolean).join(' · '),()=>select(g),colored?colors.get(g[0].diameter):null),'No sized holes in this selection.');
      if(selected) select(selected);
      else if(holes.length) paint();
    }
    body.append(field('Plating',choice([['','All holes'],'Plated','Non-plated','Unknown'],'',value=>{filter=value;render();})),
      toggle('Colour by diameter',colored,v=>{colored=v;render();}),toggle('Isolate holes',isolate,v=>{isolate=v;paint();}),
      row(button('Export CSV',()=>saveBlob(new Blob([drillCsv(selected||filtered().flat())],{type:'text/csv'}),state.board.name+'-drills.csv')),link('Clear',clearOverlay)),controls,rows);
    redrawUnits=()=>render(true);
    render();
  }

  let redrawMeasures;
  function measurePanel() {
    const listEl=element('div','tool-list');
    const modes=[['Auto','Automatic snap'],['Centre','Centre to centre'],['Edge','Edge to edge'],'Centre to edge','Horizontal','Vertical','Minimum distance','Free'];
    const hint=note('');
    function change(value) {
      mode=value;first=null;state.measure=[];state.snap=null;state.selection=null;refresh();
      hint.textContent=mode==='Minimum distance'?'Select two drawn features. Curved and compound shapes are approximate.':
        'Pick two points. Hold Alt to bypass snapping. Esc cancels an unfinished dimension.';
    }
    body.append(field('Mode',choice(modes,mode,change)),hint,
      row(link('Clear dimensions',()=>{state.dimensions=[];change(mode);redrawMeasures();})),listEl);
    redrawMeasures=()=>list(listEl,state.dimensions,([a,b],i)=> {
      const r=result((i+1)+' · '+size(distance(a,b)),'ΔX '+size(b[0]-a[0])+' · ΔY '+size(b[1]-a[1]),
        ()=>focus([Math.min(a[0],b[0]),Math.min(a[1],b[1]),Math.max(a[0],b[0]),Math.max(a[1],b[1])]));
      const remove=link('×',()=>{state.dimensions.splice(i,1);redrawMeasures();viewer.schedule();});
      remove.setAttribute('aria-label','Remove dimension '+(i+1));
      return row(r,remove);
    },'Completed dimensions stay on the board.');
    change(mode);redrawMeasures();
  }
  function pointer(point,alt) {
    if(state.tool!=='measure'&&!cutting) return;
    const snap=alt||mode==='Free'&&!cutting||mode==='Minimum distance'&&!cutting?null:snapPoint(viewer,state,point,cutting?'Auto':mode);
    state.snap=snap;
    if(state.measure.length&&!cutting&&['Horizontal','Vertical'].includes(mode)) {
      state.snap={point:constrain(state.measure[0],snap?.point||point,mode),type:mode};
    }
    viewer.schedule();
  }
  function clicked(p,alt) {
    if(worker&&worker===signalWorker) {
      // Only the latest net selection matters, but every Skew click is a toggle.
      if(!selection.comparing) queuedPicks.length=0;
      queuedPicks.push(viewer.world(...p));
      return true;
    }
    if(state.tool!=='measure'&&!cutting) return false;
    if(worker) return true;
    const point=viewer.world(...p);pointer(point,alt);
    const target=state.snap?.point||point;
    if(cutting) {
      if(!sectionStart) {sectionStart=target;state.measure=[target];refresh();return true;}
      if(distance(sectionStart,target)>1e-6) cut(sectionStart,target);
      return true;
    }
    if(mode==='Minimum distance') {
      const hit=viewer.hit(...p);
      if(!hit||hit.f.type==='text') {showToast('Choose a shape','Click a pad, hole, region or trace.');return true;}
      const compact={f:hit.f,parents:hit.parents.map(({x,y,angle,scale,mx,my})=>({x,y,angle,scale,mx,my})),
        scale:hit.parents.reduce((s,g)=>s*Math.abs(g.scale??1),Math.abs(hit.f.scale??1))};
      if(!first) {first=compact;state.selection=hit;refresh();return true;}
      run('minimum',{first,second:compact},pair=>{
        if(pair) state.dimensions.push(pair);
        else showToast('No distance','Unsupported geometry. Try edge snapping.','warning');
        state.selection=first=null;redrawMeasures();refresh();
      });
    } else if(state.measure.length) {
      state.dimensions.push([state.measure[0],target]);state.measure=[];redrawMeasures();
    } else state.measure=[target];
    refresh();return true;
  }

  let redrawManufacturing;
  function manufacturingPanel() {
    const rows=element('div','tool-list');
    const valueOf=r=>dimension(r.value,state.units,state.units==='in'?5:6,true);
    const sortedBySize=results=>[...results].sort((a,b)=>a.name.localeCompare(b.name)||a.value-b.value);
    let prior;
    function restore() {
      clearOverlay();
      if(!prior) return;
      state.layers.forEach((l,i)=>{l.visible=prior.visible[i];l.opacity=prior.opacity[i];});
      state.active=prior.active;state.solo=prior.solo;prior=null;refresh();
    }
    dispose=()=>{restore();redrawManufacturing=null;};
    function locate(m) {
      prior??={visible:state.layers.map(l=>l.visible),opacity:state.layers.map(l=>l.opacity),active:state.active,solo:state.solo};
      state.solo=false;
      state.active=state.layers[m.index];
      state.layers.forEach((l,i)=>{
        l.visible=i===m.index||i===m.related||l.kind==='Outline';
        if(l.visible) l.opacity=1;
      });
      refresh();
      focus(m.bounds,Math.max(.5,Math.abs(m.value)*3));
      highlight([],0,m.bounds,null,v=>{
        if(!m.pair) return;
        const {ctx,dpr}=v,[a,b]=m.pair.map(p=>v.screen(...p));
        ctx.save();ctx.setTransform(dpr,0,0,dpr,0,0);
        ctx.beginPath();ctx.moveTo(...a);ctx.lineTo(...b);
        ctx.strokeStyle='#171717';ctx.lineWidth=4;ctx.stroke();
        ctx.strokeStyle=ctx.fillStyle=accent;ctx.lineWidth=2;ctx.stroke();
        for(const p of [a,b]) {ctx.beginPath();ctx.arc(...p,3,0,Math.PI*2);ctx.fill();}
        ctx.restore();
      });
    }
    function show() {
      const {results,notes}=measurements;
      const names=[...new Set(results.map(r=>r.name))].sort();
      const filter=choice([['','Board minima'],['all','All layer minima'],...names]);
      const output=element('div','tool-list');
      redrawManufacturing=()=>{
        const selected=filter.value;
        const sorted=sortedBySize(results);
        const display=sorted.filter((r,i)=>selected==='all'||(selected?r.name===selected:r.name!==sorted[i-1]?.name));
        list(output,display,r=>{
          const layer=[r.layer,state.layers[r.related]?.name].filter(Boolean).join(' · ');
          return result(r.name+' · '+valueOf(r),layer,()=>locate(r));
        },'No measurable geometry for this selection.');
      };
      filter.onchange=()=>{restore();redrawManufacturing();};
      rows.replaceChildren(field('Show',filter),row(note('Select a value to locate it.'),link('Restore layers',restore)),output,
        ...notes.map(note),note('Gaps are between separate copper areas or mask openings on one layer. Curves are approximate.'),
        note('Pad rings use round holes in circular or rectangular pads. Negative values show overhang. Hole to copper uses round holes outside the copper.'));
      redrawManufacturing();
    }
    const partial=element('div','tool-list');
    function preview(results) {
      redrawManufacturing=()=>{
        const minima=sortedBySize(results).filter((r,i,all)=>r.name!==all[i-1]?.name);
        if(minima.length) partial.replaceChildren(note('Partial minima so far'),...minima.map(r=>row(element('span',null,r.name),element('strong',null,valueOf(r)))));
      };
      redrawManufacturing();
    }
    function start() {
      partial.replaceChildren();
      // Keep the original indices for locating results without cloning
      // component, documentation and other unused artwork into the worker.
      const layers=measurementLayers(state.layers);
      run('manufacturing',{layers,profile:viewer.profile,declared:state.step.stackup?.copperCount},out=>{
        measurements=out;show();
      },'analysis-source',preview);
    }
    body.append(note('Minimum dimensions across all assigned layers, including hidden artwork.'),rows);
    if(state.board.warnings?.length||state.layers.some(l=>l.assignmentUnassigned)) body.insertBefore(note('See Board → Review import for coverage and layer assignments.'),rows);
    if(measurements) show();
    else {rows.append(partial,button('Measure board',start,'primary'));start();}
  }

  function cut(a,b) {
    cutting=false;state.measure=[];sectionStart=null;state.snap=null;refresh();
    run('section',{...sources(),a,b},out=>{
      sectionResult={...out,a,b};sectionPanelResult();
    });
  }
  function sectionPanelResult() {
    if(!sectionResult) return;
    const {a,b,length,holes}=sectionResult;
    const show=()=>openDialog('Board cross-section','section',[sectionView(sectionResult,state),note('Schematic layer spacing. Horizontal dimensions follow the cut. Green marks indicate plated walls. Unknown plating is shown in grey.')]);
    highlight([['#8afce3',[{type:'stroke',path:[a,b],w:Math.max(.025,length/240)}]]],.25);
    const holder=body.querySelector('.section-result');
    holder.replaceChildren(note(size(length)+' cut · '+holes.length+' holes'),button('View section',show));
    show();
  }
  function sectionPanel(initial) {
    body.append(note('Draw a line through the board or select a drill to inspect its copper span.'),
      button('Draw section line',()=>{
        state.measure=[];sectionStart=null;cutting=true;state.selection=null;clearOverlay();refresh();
        if(matchMedia('(max-width:850px)').matches) document.querySelector('.workspace').classList.remove('inspector-overlay');
      },'primary'),element('div','section-result'));
    const listEl=element('div','tool-list');
    const through=h=>{
      const [x,y]=h.centre,d=Math.max(2,h.diameter*3);
      focus(h.bounds,8);cut([x-d,y],[x+d,y]);
    };
    redrawUnits=()=>{
      const caption=body.querySelector('.section-result p');
      if(caption&&sectionResult) caption.textContent=size(sectionResult.length)+' cut · '+sectionResult.holes.length+' holes';
      list(listEl,data().holes,h=>result(h.type+' · '+size(h.diameter),h.span+' · '+h.centre.map(n=>coordinate(n,state.units)).join(', '),()=>through(h)),'No drill records.');
    };
    redrawUnits();
    body.append(listEl);
    if(initial) through(initial);
  }
  function exportDialog() {
    const scope=choice(['Board','View']),unit=choice(['Width (px)','DPI']),amount=number(3200,1);
    const layer=choice([['','Visible artwork'],...state.layers.map(l=>[l.index,l.name])]);
    const background=choice(['Dark','Transparent','White','Custom']),color=element('input');color.type='color';color.value='#191919';color.hidden=true;
    background.onchange=()=>color.hidden=background.value!=='Custom';
    const info=note(''),opts={grid:false,scale:false,dimensions:true};
    function update() {
      try {const c=exportCamera(viewer,scope.value,amount.valueAsNumber,unit.value);
        info.textContent=c.width+' × '+c.height+' px · '+Math.round(c.s*25.4)+' DPI';
      } catch(error) {info.textContent=error.message;}
    }
    unit.onchange=()=>{amount.value=unit.value==='DPI'?600:3200;update();};
    scope.onchange=amount.oninput=update;update();
    const abort=new AbortController();
    dialog.addEventListener('close',()=>abort.abort(),{once:true});
    const save=button('Save PNG',()=>generate(false),'primary'),copy=button('Copy image',()=>generate(true));
    copy.disabled=!navigator.clipboard?.write||typeof ClipboardItem!=='function';
    async function generate(clipboard) {
      try {
        const camera=exportCamera(viewer,scope.value,amount.valueAsNumber,unit.value);
        save.disabled=copy.disabled=true;info.textContent='Rendering image…';
        const options={...opts,layer:state.layers[layer.value],background:{Transparent:null,Dark:'#191919',White:'#ffffff',Custom:color.value}[background.value]};
        const promise=exportPng(state,viewer,camera,options,abort.signal);
        if(clipboard) await navigator.clipboard.write([new ClipboardItem({'image/png':promise})]);
        else {
          const png=await promise;abort.signal.throwIfAborted();
          saveBlob(png,(options.layer?.name||state.board.name)+'.png');
        }
        abort.signal.throwIfAborted();dialog.close();
        showToast(clipboard?'Image copied':'PNG ready',camera.width+' × '+camera.height+' px');
      } catch(error) {info.textContent=error.message;save.disabled=false;copy.disabled=!navigator.clipboard?.write||typeof ClipboardItem!=='function';}
    }
    openDialog('Export PNG','download',[row(field('Area',scope),field('Artwork',layer)),row(field('Resolution',unit),field('Value',amount)),
      row(field('Background',background),color),row(toggle('Grid',false,v=>opts.grid=v),toggle('Scale bar',false,v=>opts.scale=v),
      toggle('Dimensions',true,v=>opts.dimensions=v)),info,row(copy,save)]);
  }

  function featureActions(container,hit) {
    const {f,layer}=hit;
    const net=hit.info.net||f.net,part=hit.info.component||f.component;
    if(net) container.append(button('Highlight '+net,()=>selection.choose('net',net),'tool-result'));
    if(layer.kind==='Copper'&&hit.point) container.append(button('Trace connected copper',()=>selection.trace(hit,true),'tool-result'));
    if(part) container.append(button('Find '+part,()=>selection.choose('component',part,{source:hit,zoom:true}),'tool-result'));
    if(layer.kind==='Drill'||f.via||hit.flashDetails?.matches.length) {
      const centre=hit.flashDetails?.placed.centre;
      if(centre) container.append(button('Cross-section through pad',()=>{
        const h=data().holes.find(h=>distance(h.centre,centre)<.005);
        open('section',h||{centre,diameter:f.ap?.w||.5});
      },'tool-result'));
    }
  }
  content.append(status,body);pane.append(content);
  return {open,reset,leave,pointer,clicked,featureActions,exportDialog,selection,
    showSelection(){selection.activate();},
    stopTrace(){if(worker&&worker===tracer) cancel();},
    pick(p){prepareNets();selection.pick(p);},
    hover(p){prepareNets();return selection.hover(p);},
    cancelPoint(){
      if(state.tab==='selection'&&!worker&&selection.escape()) return;
      if(state.tab==='tools'&&current==='nets'&&selection.net&&!worker) return selection.activate('net');
      state.snap=null;first=sectionStart=null;cutting=false;
      if(state.tab==='tools') {cancel();clearOverlay();}else selection.clear();
    },
    get cutting(){return cutting;},
    get picking(){return !!first;},
    get active(){return current;},
    updateUnits(){
      if(state.tab!=='tools') return;
      redrawUnits?.();
      if(current==='measure') redrawMeasures?.();
      if(current==='manufacturing') redrawManufacturing?.();
    }};
}
