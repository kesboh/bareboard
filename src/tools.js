import {element,note,row,button,choice,field,number,toggle,result,list} from './controls.js';
import {catalog,artworkOf,boundsOf,drillCsv,attachNets,componentPicker} from './inspection.js';
import {snapPoint,constrain,distance} from './measure.js';
import {featureBounds,emptyBounds,union} from './model.js';
import {saveBlob,exportCamera,exportPng} from './export.js';
import {svg} from './icons.js';
import {makePath} from './artwork.js';
import {revisionPanel,sectionView} from './review.js';

const entries=[['parts','Components','chip'],['nets','Nets','nets'],['drills','Drill table','holes'],
  ['checks','Manufacturing checks','check'],['section','Cross-section','section'],['revision','Compare revisions','revisions'],
  ['measure','Measurements','ruler'],['export','Export image','download']];
const accent='#73efcf',palette=['#6ce0cc','#ffbe75','#92b7ff','#ed93de','#f8df76','#a7e883','#ff967d'];
const size=v=>Number(v.toFixed(4))+' mm';
const link=(text,click)=>button(text,click,'link-button');
const grouped=rows=>[...rows].sort(([a],[b])=>a.localeCompare(b,undefined,{numeric:true}));
const layerName=l=>[l.side,l.name].filter(Boolean).join(' · ');

export function inspectionTools({state,viewer,refresh,refreshStatus,changeSide,openDialog,showToast}) {
  const pane=document.getElementById('tools-pane'),dialog=document.getElementById('dialog');
  const content=element('div','tool-content');
  let current='',index,worker,overlay,first,mode='Auto',sectionStart,cutting=false;
  let connections=null,findings=null,revision={},dispose,sectionResult,pickBoard;
  const format=v=>state.units==='in'?(v/25.4).toFixed(4)+' in':size(v);
  const data=()=>{attachNets(state.board.boards);return index??=catalog(state.layers);};
  const sources=()=>({layers:state.layers,profile:viewer.profile});
  const status=element('div','tool-progress');status.hidden=true;
  const body=element('div','tool-body');
  state.dimensions=[];
  function clearOverlay() {
    overlay=null;state.decorate=null;viewer.schedule();
  }
  function highlight(groups=[],dim=.66,frame=null,bitmap=null) {
    overlay={groups,dim,frame,bitmap};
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
  }
  function focus(bounds,margin=2) {
    if(!bounds?.every(Number.isFinite)) return;
    const [l,b,r,t]=bounds;
    viewer.view.x=(l+r)/2;viewer.view.y=(b+t)/2;
    const s=Math.min(viewer.width*.73/(r-l+margin),viewer.height*.68/(t-b+margin));
    viewer.zoom(s/viewer.view.s);refreshStatus();
    if(matchMedia('(max-width:620px)').matches) document.querySelector('.workspace').classList.remove('inspector-overlay');
  }
  function cancel() {
    worker?.terminate();worker=null;
    status.hidden=true;body.inert=false;
  }
  function run(task,params,done,source='analysis-source') {
    cancel();
    status.hidden=false;body.inert=true;
    const label=element('span',null,'Working…');
    status.replaceChildren(label,link('Cancel',cancel));
    const bundled=document.getElementById(source)?.textContent;
    const url=bundled?URL.createObjectURL(new Blob([bundled],{type:'text/javascript'})):
      new URL(source==='worker-source'?'./worker.js':'./analysis-entry.js',document.baseURI);
    const fail=message=>{cancel();showToast('Could not finish',message,'warning',0);};
    try {
      worker=new Worker(url,{type:bundled?'classic':'module'});
      const pending=worker;
      worker.onmessage=({data})=>{
        if(pending!==worker) return;
        if(data.progress) {label.textContent=data.progress;return;}
        if(data.error) return fail(data.error);
        cancel();done(data.board??data.result);
      };
      worker.onerror=e=>{if(pending===worker) fail(e.message||'Analysis worker stopped.');};
      worker.postMessage({...params,task});
    } catch(error) {fail(error.message);}
    finally {if(bundled) URL.revokeObjectURL(url);}
  }
  function reset(keepDimensions=false) {
    leave();
    body.replaceChildren();redrawMeasures=null;
    index=connections=findings=sectionResult=null;
    revision.output?.bitmaps?.forEach(b=>b.close());revision={};
    if(!keepDimensions) state.dimensions=[];
    current='';state.tool='select';
  }
  function leave() {
    cancel();dispose?.();dispose=null;pickBoard=null;clearOverlay();
    state.snap=null;state.measure=[];first=sectionStart=null;cutting=false;
    if(state.tool==='measure') state.tool='select';
  }
  function open(id='',initial) {
    if(id==='export') return exportDialog();
    leave();current=id;
    state.selection=null;state.tab='tools';state.tool=id==='measure'?'measure':'select';
    const workspace=document.querySelector('.workspace');
    workspace.classList.remove('inspector-hidden');
    if(matchMedia('(max-width:850px)').matches) workspace.classList.add('inspector-overlay');
    refresh();pane.parentElement.scrollTop=0;
    body.replaceChildren();
    if(!id) {body.append(menu());return;}
    const title=entries.find(e=>e[0]===id)[1];
    body.append(row(link('‹ Tools',()=>open()),element('h3','tool-title',title)));
    if(id==='measure') measurePanel();
    if(id==='parts'||id==='nets') findPanel(id,initial);
    if(id==='drills') drillPanel();
    if(id==='checks') checkPanel();
    if(id==='section') sectionPanel(initial);
    if(id==='revision') dispose=revisionPanel({body,state,viewer,run,revision,highlight,clearOverlay,focus,showToast});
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
  function showRecord(r) {
    const side=r.layer.side;
    if(['Top','Bottom'].includes(side)&&state.viewSide!==side) changeSide(side);
    focus(r.bounds);
    highlight([[accent,[artworkOf(r)]]],.6,r.bounds);
  }
  function findPanel(id,initial) {
    const parts=id==='parts',model=data();
    const search=element('input','tool-search');search.type='search';
    search.placeholder=parts?'Reference or part number…':'Filter net names…';
    search.setAttribute('aria-label',search.placeholder);
    const rows=element('div','tool-list'),detail=element('div','tool-detail');
    const all=grouped(parts?model.parts:model.nets);
    const count=element('p','inspection-note');
    if(parts&&all.length) body.append(note('Click a footprint on the board to inspect it, or choose a component below to zoom in.'));
    if(!parts) body.append(note('Click a pad, via or trace to highlight its net on visible layers. Unnamed copper is traced on first click.'));
    body.append(search,count,detail,rows);
    function clear() {cancel();detail.replaceChildren();clearOverlay();}
    function reveal() {
      if(matchMedia('(max-width:850px)').matches) document.querySelector('.workspace').classList.add('inspector-overlay');
      pane.parentElement.scrollTop=0;
    }
    if(parts) {
      const pick=componentPicker(model.parts);
      pickBoard=p=>{
        const target=p&&pick(viewer.world(...p),state,viewer.hit(...p));
        if(!target) return clear();
        select(target.name,target.members,target);
      };
    }
    function select(name,members,pick) {
      const part=parts&&members.find(r=>r.layer.kind==='Components'&&r.f.part);
      if(!pick&&parts) {
        const top=members.find(r=>r.layer.kind==='Components'&&r.layer.side)||members.find(r=>r.layer.kind==='Silkscreen')||members[0];
        if(['Top','Bottom'].includes(top.layer.side)&&state.viewSide!==top.layer.side) changeSide(top.layer.side);
      }
      if(!parts&&pick) {
        // Keep pads and traces distinct from wide pours. Retain the layer
        // reference so visibility and opacity changes apply without re-picking.
        const fills=new Map(),lines=new Map();
        for(const r of members) {
          const map=r.f.type==='region'?fills:lines;
          if(!map.has(r.layer)) map.set(r.layer,[]);
          map.get(r.layer).push(artworkOf(r));
        }
        const groups=(map,alpha)=>[...map].map(([layer,features])=>[accent,features,alpha,layer]);
        highlight([...groups(fills,.38),...groups(lines,1)],.45);
      } else {
        const bounds=pick?.bounds?.every(Number.isFinite)?pick.bounds:boundsOf(members);
        const artwork=parts?members.filter(r=>r.layer.kind!=='Components'&&r.f.type!=='text'):members;
        highlight([[accent,(artwork.length?artwork:members).map(artworkOf)]],pick ? .45 : .74,parts?bounds:null);
        if(!pick) focus(bounds,parts?4:2);
      }
      detail.replaceChildren(row(element('strong',null,name),link('Clear',clear)));
      if(part) detail.append(note(part.f.part));
      const pins=new Map();
      for(const r of members) {
        const key=parts?r.info.pin:[r.info.component,r.info.pin].filter(Boolean).join(' · ');
        if(key&&(!pins.has(key)||r.info.net)) pins.set(key,r);
      }
      detail.append(note([...new Set(members.map(r=>r.layer.name))].join(', ')));
      if(pins.size) {
        const pinList=element('div','tool-list');
        list(pinList,grouped(pins),([pin,r])=>result((parts?'Pin ':'')+pin,parts?r.info.net:layerName(r.layer),()=>showRecord(r)));
        detail.append(pinList);
      }
      if(pick) reveal();
      else detail.scrollIntoView({block:'nearest'});
    }
    function render() {
      const term=search.value.trim().toLowerCase();
      const filtered=all.filter(([name,records])=>name.toLowerCase().includes(term)||
        parts&&records.some(r=>r.f.part?.toLowerCase().includes(term)));
      count.textContent=filtered.length+(parts?' component':' named net')+(filtered.length===1?'':'s')+' · All layers';
      list(rows,filtered,([name,members])=>result(name,parts?
        members.find(r=>r.f.part)?.f.part||members[0].layer.side:members.length+' features',()=>select(name,members)),
        all.length?'No matches':parts?'No reference designators in this step.':'No named nets. Click visible copper to trace an island.');
    }
    if(!parts) {
      const trace=button('Trace copper islands',()=>traceBoard(),'primary');
      const islands=element('div','tool-list');
      body.insertBefore(trace,search);body.insertBefore(islands,rows);
      let pending;
      pickBoard=p=>{
        const hit=p&&viewer.hit(...p,'net');
        if(!hit) return clear();
        const name=hit.info?.net;
        if(model.nets.has(name)) {
          cancel();
          select(name,model.nets.get(name),hit);
        } else if(hit.layer.kind==='Copper') {
          reveal();traceBoard(hit,true);
        } else clear();
      };
      function traceBoard(target,fromBoard=false) {
        pending={target,fromBoard};
        if(worker) return; // Finish the current analysis and use the latest click.
        clear();
        const done=res=>{
          connections=res;
          const {target:selection,fromBoard}=pending;
          if(!selection) return showIslands();
          const match=res.find(g=>g.features.some((f,i)=>{
            if(g.sources[i]!==selection.layer.index) return false;
            const [x,y]=selection.point,[l,b,r,t]=featureBounds(f);
            if(x<l||x>r||y<b||y>t) return false;
            makePath(viewer.pick,f);
            return viewer.pick.isPointInPath(x,y,'evenodd');
          }));
          if(match) showGroup(match,fromBoard);
          else if(!fromBoard) showToast('No copper found','Pick inside a filled area on the copper layer.','warning');
        };
        if(connections) done(connections);
        else run('connectivity',sources(),done);
      }
      function showGroup(g,fromBoard=false) {
        const bounds=g.features.reduce((b,f)=>union(b,featureBounds(f)),emptyBounds());
        if(fromBoard) highlight(g.features.map((f,i)=>[accent,[f],.65,state.layers[g.sources[i]]]),.45);
        else highlight([[accent,g.features]],.8,bounds);
        detail.replaceChildren(row(element('strong',null,g.name),link('Clear',clear)),
          note(g.nets.length?'Inferred names · '+g.nets.join(' / '):'Unnamed copper'),
          note(g.layers.join(', ')),note('Estimated connectivity · Only known plated holes link layers.'));
        if(fromBoard) reveal();
        else {focus(bounds);detail.scrollIntoView({block:'nearest'});}
      }
      function showIslands() {
        if(!connections) return;
        const term=search.value.trim().toLowerCase();
        const matches=connections.filter(g=>[g.name,...g.nets].join(' ').toLowerCase().includes(term));
        const browse=element('div','tool-list');
        list(browse,matches,g=>result(g.name+' · '+(g.nets.join(' / ')||'Unnamed'),g.layers.join(', '),()=>showGroup(g)));
        islands.replaceChildren(note(matches.length+' estimated island'+(matches.length===1?'':'s')+' · Names are inferred from pads and test points.'),browse);
      }
      search.addEventListener('input',()=>showIslands());showIslands();
      if(initial?.point) traceBoard(initial);
    }
    search.oninput=render;render();
    if(initial) {
      const match=all.find(([name])=>name===initial);
      if(match) select(...match);
    } else search.focus();
  }

  function drillPanel() {
    const {groups,holes}=data();
    const controls=element('div','tool-detail'),rows=element('div','tool-list');
    let filter='',colored=false,isolate=false,selected,position=-1;
    const colors=new Map([...new Set(holes.map(h=>size(h.diameter)))].sort((a,b)=>parseFloat(a)-parseFloat(b)).map((d,i)=>[d,palette[i%palette.length]]));
    const filtered=()=>groups.filter(([r])=>!filter||(r.info.plating||'Unknown')===filter);
    function paint() {
      const all=selected?[selected]:filtered();
      const active=selected?.[position];
      highlight(all.map(g=>[colored?colors.get(size(g[0].diameter)):accent,g.map(artworkOf)]),isolate?1:.65,active?.bounds);
    }
    function select(g) {
      selected=g;position=-1;
      const h=g[0];
      const counter=element('span',null,g.length+' hits');
      function move(n) {
        position=position<0?(n>0?0:g.length-1):(position+n+g.length)%g.length;
        counter.textContent=(position+1)+' / '+g.length;focus(g[position].bounds,4);paint();
      }
      controls.replaceChildren(element('strong',null,h.type+' · '+size(h.diameter)),
        note([h.finished&&'Finished '+size(h.finished),h.nominal&&'Nominal '+size(h.nominal),h.tool&&'Tool '+size(h.tool),h.span].filter(Boolean).join(' · ')),
        row(button('Prev',()=>move(-1)),counter,button('Next',()=>move(1))),link('All sizes',()=>{selected=null;controls.replaceChildren();paint();viewer.fit();refreshStatus();}));
      paint();
    }
    function render() {
      selected=null;controls.replaceChildren();
      list(rows,filtered(),g=>result(size(g[0].diameter)+' · '+g.length+'×',
        [g[0].type,g[0].info.plating,g[0].span].filter(Boolean).join(' · '),()=>select(g),colored?colors.get(size(g[0].diameter)):null),'No sized holes in this selection.');
      if(holes.length) paint();
    }
    body.append(field('Plating',choice([['','All holes'],'Plated','Non-plated','Unknown'],'',value=>{filter=value;render();})),
      toggle('Colour by diameter',colored,v=>{colored=v;render();}),toggle('Isolate holes',isolate,v=>{isolate=v;paint();}),
      row(button('Export CSV',()=>saveBlob(new Blob([drillCsv(selected||filtered().flat())],{type:'text/csv'}),state.board.name+'-drills.csv')),link('Clear',clearOverlay)),controls,rows);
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
      const r=result((i+1)+' · '+format(distance(a,b)),'ΔX '+format(b[0]-a[0])+' · ΔY '+format(b[1]-a[1]),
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
    if(pickBoard) {
      viewer.canvas.focus({preventScroll:true});
      pickBoard(p);return true;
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

  function checkPanel() {
    const settings=[['trace','Trace width',.1],['drill','Hole diameter',.2],['ring','Annular ring',.1],
      ['edge','Copper to edge',.25],['mask','Mask web',.1],['spacing','Hole spacing',.2]];
    const controls=element('div','limit-grid'),rows=element('div','tool-list');
    const inputs=settings.map(([key,name,value])=>{
      const input=number(findings?.limits[key]??value);controls.append(field(name,input));return [key,input];
    });
    function show() {
      if(!findings) return;
      const {total,notes,findings:results,counts}=findings;
      const listEl=element('div','tool-list');
      const filter=choice([['','All findings · '+total],...Object.entries(counts).map(([name,n])=>[name,name+' · '+n])]);
      rows.replaceChildren(field('Results',filter),note((total>results.length?'First 1,000 per type. ':'')+notes.join(' ')),listEl);
      filter.onchange=()=>list(listEl,results.filter(r=>!filter.value||filter.value===r.name),r=>result(r.name,[r.estimate?'Estimate':'',r.value!==undefined?size(r.value):'',r.layer].filter(Boolean).join(' · '),()=>{
        if(r.bounds) {focus(r.bounds,4);highlight([],0,r.bounds);}
        else clearOverlay();
      }),'No findings for the checks performed.');
      filter.onchange();
    }
    body.append(note('Minimum values in mm. Zero disables a limit. These are editable examples.'),
      controls,button('Run checks',()=>{
        if(inputs.some(([,e])=>!(e.valueAsNumber>=0))) return showToast('Invalid limit','Enter non-negative numbers in mm.','warning');
        const limits=Object.fromEntries(inputs.map(([k,e])=>[k,e.valueAsNumber]));
        clearOverlay();run('checks',{...sources(),limits,declared:state.step.stackup?.copperCount},out=>{findings={...out,limits};show();});
      },'primary'),note('Screening only. Checks drawn traces, concentric pad rings and mask openings. Curves, margins and alignment are approximate. Review with your fabricator.'),rows);
    show();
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
    list(listEl,data().holes,h=>result(h.type+' · '+size(h.diameter),h.span+' · '+h.centre.map(n=>n.toFixed(2)).join(', '),()=>through(h)),'No drill records.');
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

  function featureActions(container,selection) {
    const {f,layer}=selection;
    const net=selection.info.net||f.net,part=selection.info.component||f.component;
    if(net) container.append(button('Highlight '+net,()=>open('nets',net),'tool-result'));
    if(layer.kind==='Copper'&&selection.point) container.append(button('Trace connected copper',()=>open('nets',selection),'tool-result'));
    if(part) container.append(button('Find '+part,()=>open('parts',part),'tool-result'));
    if(layer.kind==='Drill'||f.via||selection.flashDetails?.matches.length) {
      const centre=selection.flashDetails?.placed.centre;
      if(centre) container.append(button('Cross-section through pad',()=>{
        const h=data().holes.find(h=>distance(h.centre,centre)<.005);
        open('section',h||{centre,diameter:f.ap?.w||.5});
      },'tool-result'));
    }
  }
  content.append(status,body);pane.append(content);
  return {open,reset,leave,pointer,clicked,featureActions,exportDialog,
    prepare:()=>attachNets(state.board.boards),
    cancelPoint(){state.snap=null;first=sectionStart=null;cutting=false;if(pickBoard) pickBoard();else clearOverlay();},
    get cutting(){return cutting;},
    get picking(){return !!first;},
    get active(){return current;},
    updateUnits(){if(state.tab==='tools'&&current==='measure') redrawMeasures?.();}};
}
