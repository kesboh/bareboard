import {impedanceMap,ohms} from './signal-map.js';
import {element,note,row} from './controls.js';
import {stroke,flash,circle,boardBounds,emptyBounds,union} from './model.js';
import {distance,nearest} from './measure.js';
import {SpatialIndex} from './spatial.js';
import {netDim} from './inspection.js';

const ink=s=>s.w?stroke([s.a,s.b],s.w,{minPixels:4}):flash(...s.a,circle(.4));
const mm=v=>v.toFixed(3)+' mm';
const label=(stack,s)=>stack[s.i].name+(s.w?'':' → '+stack[s.to].name);

function referenceLabel(refs,stack) {
  if(!refs) return '';
  const {above,below,status}=refs;
  if(status==='missing') return 'No reliable reference';
  const names=[above!=null&&'↑ '+stack[above].name,below!=null&&'↓ '+stack[below].name];
  const kind=status==='one-sided'?'One-sided':status==='farther'?'Farther reference':'';
  const text=[refs.partial?'Partial reference':!kind&&'Reference',kind,...names].filter(Boolean).join(' · ');
  if(!refs.mate||above===refs.mate.above&&below===refs.mate.below) return text;
  return text+' / Mate · '+referenceLabel(refs.mate,stack);
}

function sectionInfo(s,diff,stack) {
  const grid=element('span','signal-extra');
  function datum(key,value) {
    grid.append(element('span',null,key),element('b',null,value));
  }
  if(s.pair&&referenceLabel(s.refs,stack)!==referenceLabel(s.pairRefs,stack))
    datum(diff?'Single-ended':'Pair',referenceLabel(diff?s.refs:s.pairRefs,stack));
  if(s.delay!=null) datum('Delay',s.delay.toFixed(2)+' ps'+(s.refs?.status==='missing'?' nominal':''));
  if(diff&&s.w) datum('Single-ended',ohms(s.z)+(s.refs?.status==='missing'?' nominal':''));
  if(s.er) {
    datum('Effective Dk',s.er.toFixed(2));
    datum('Propagation',s.ps.toFixed(2)+' ps/mm');
    datum('Capacitance',s.pfPerM.toFixed(1)+' pF/m');
  }
  if(s.pair) {
    const {gap,differential,even,odd,coupling}=s.pair;
    datum('Pair gap',mm(gap));
    if(!diff) datum('Differential',ohms(differential)+(s.pairRefs?.status==='missing'?' nominal':''));
    if(s.pair.uncoupled) datum('Uncoupled sum',ohms(s.z)+' + '+ohms(s.pair.mateZ));
    if(Math.abs(s.w-s.mateRun.w)>1e-6) datum('Mate width',mm(s.mateRun.w));
    if(odd) datum('Odd / even mode',ohms(odd.z)+' / '+ohms(even.z));
    if(coupling!=null) datum('Capacitive coupling',(100*coupling).toFixed(1)+'%');
  }
  return grid;
}

function overlayContext(v) {
  const {ctx,dpr,canvas}=v;
  ctx.save();
  // Match the copper overlay's centre even when backing dimensions were rounded.
  ctx.setTransform(dpr,0,0,dpr,(canvas.width-v.width*dpr)/2,(canvas.height-v.height*dpr)/2);
  return ctx;
}

export function endpoints(sections,names) {
  // Place each label away from the departing trace, skipping vertical vias.
  const first=sections.find(s=>s.w),last=sections.findLast(s=>s.w);
  const pins=[sections[0].a,sections.at(-1).b];
  const inward=[first?.b||pins[1],last?.a||pins[0]];
  return v=>{
    const ctx=overlayContext(v);
    ctx.font='600 11px sans-serif';ctx.textBaseline='middle';
    const points=pins.map(p=>v.screen(...p));
    for(const [i,[x,y]] of points.entries()) {
      if(x<0||y<0||x>v.width||y>v.height) continue;
      const text=names[i],w=ctx.measureText(text).width+14;
      const left=Math.max(3,Math.min(v.width-w-3,x-w/2));
      const dy=v.screen(...inward[i])[1]-y;
      const preferAbove=Math.abs(dy)>.1?dy>0:i===(points[0][1]<points[1][1]?0:1);
      const above=y>=36&&(y>v.height-36||preferAbove);
      const top=y+(above?-33:12);
      ctx.fillStyle='#242321';ctx.strokeStyle='#eee';ctx.lineWidth=1;
      ctx.beginPath();ctx.moveTo(x,y);ctx.lineTo(Math.max(left+5,Math.min(left+w-5,x)),above?top+21:top);ctx.stroke();
      ctx.beginPath();ctx.arc(x,y,4,0,Math.PI*2);ctx.fill();ctx.stroke();
      ctx.beginPath();ctx.roundRect(left,top,w,21,5);ctx.fill();ctx.stroke();
      ctx.fillStyle='#fff';ctx.fillText(text,left+7,top+11);
    }
    ctx.restore();
  };
}

// Only index the displayed route, including the matching half of a pair.
function routeHit(sections,map) {
  const marks=[],owners=[];
  const mates=new Set();
  sections.forEach((s,i)=>{
    marks.push(ink(s));owners.push(i);
    if(map.diff&&s.mateRun) {mates.add(marks.length);marks.push(ink(s.mateRun));owners.push(i);}
  });
  const index=new SpatialIndex(marks,boardBounds([{features:marks}]));
  return (p,r,picking=false,layer=-1)=>{
    const [x,y]=p;
    const candidates=index.query([x-r,y-r,x+r,y+r])??marks.keys();
    let best=Infinity,found=-1;
    for(const i of candidates) {
      if(picking&&mates.has(i)) continue;
      const f=marks[i],d=f.path?distance(p,nearest(p,...f.path)):distance(p,[f.x,f.y]);
      const s=sections[owners[i]];
      const score=d+(layer>=0&&s.i!==layer&&s.to!==layer?r:0);
      if(score<best&&d<=r+(f.w||.4)/2) {found=owners[i];best=score;}
    }
    return found;
  };
}

// Query only the active net, including branches outside the previous path.
export function routePicker({sections,ends},viewer,settings,map) {
  const section=routeHit(sections,map);
  const box=e=>e.bounds||[...e.p,...e.p];
  let pads;
  function point(screen,hit) {
    if(!pads&&ends.length) {
      const bounds=ends.reduce((b,e)=>union(b,box(e)),emptyBounds());
      pads=new SpatialIndex(ends,bounds,true,box);
    }
    const p=viewer.world(...screen),[x,y]=p;
    // Another visible net may cross the overlay. Only allow a direct hit there.
    const r=hit?.info?.net&&hit.info.net!==settings.name?0:7/viewer.view.s;
    const layer=hit?.info?.net===settings.name?settings.stack.findIndex(l=>l.name===hit.layer.name):-1;
    const s=sections[section(p,r,true,layer)];
    let best=Infinity,end;
    if(pads) for(const j of pads.query([x-r,y-r,x+r,y+r])??ends.keys()) {
      const e=ends[j],b=e.bounds,d=distance(e.p,p);
      const inside=b&&x>=b[0]&&y>=b[1]&&x<=b[2]&&y<=b[3];
      if(inside&&e.i===layer&&hit?.f?.type==='flash') return e;
      if(s&&e.i!==s.i&&e.i!==s.to) continue;
      if((inside||d<=r)&&d<best) {end=e;best=d;}
    }
    if(end) return end;
    if(s) return {i:s.to===layer?layer:s.i,p:nearest(p,s.a,s.b)};
  }
  return {section,point};
}

export function routeView({target,settings,out,viewer,highlight,focus,redraw,model,ends}) {
  const {sections,pathCount}=out,{stack}=settings;
  const path=pathCount===sections.length?sections:sections.slice(0,pathCount);
  const partial=pathCount>0&&pathCount<sections.length;
  let pinned=-1,active=-1;
  const map=impedanceMap(sections,settings,redraw,out.matePath);
  const modelLabel=s=>!map.diff||!s.w?'':!s.pair?'Unsupported geometry':
    s.pair.uncoupled?'Uncoupled estimate':s.pair.asymmetric?'Unequal widths':'';
  const flagged=sections.filter(s=>map.partial(s)||map.isolated(s));
  const reading=s=>s.w?ohms(map.value(s))+(map.refs(s)?.status==='missing'&&Number.isFinite(map.value(s))?' nominal':''):'Via';
  const colours=new Map(),branches=new Map(),annotate=pathCount?endpoints(path,ends.names):null;
  let picking=false,start,hover;
  function markers(v) {
    const ctx=overlayContext(v);
    // Keep large fan-outs legible and pointer updates bounded.
    if(out.ends.length<=100) for(const e of out.ends) {
      if(e===start||e===hover) continue;
      const [x,y]=v.screen(...e.p);
      ctx.fillStyle='#242321';ctx.strokeStyle='#fff';ctx.lineWidth=1.5;
      ctx.beginPath();ctx.arc(x,y,4,0,Math.PI*2);ctx.fill();ctx.stroke();
    }
    for(const e of [start,hover]) if(e) {
      const [x,y]=v.screen(...e.p);
      ctx.beginPath();ctx.arc(x,y,7,0,Math.PI*2);
      ctx.strokeStyle='#191919';ctx.lineWidth=4;ctx.stroke();
      ctx.strokeStyle=e===start?'#ffb363':'#fff';ctx.lineWidth=2;ctx.stroke();
      ctx.fillStyle=ctx.strokeStyle;ctx.beginPath();ctx.arc(x,y,2,0,Math.PI*2);ctx.fill();
    }
    ctx.restore();
  }
  if(map.diff) {
    // Draw grey underneath solved runs, including short spans at bends.
    branches.set(map.color({}),out.matePath.map(ink));
    colours.set(map.color({}),[]);
  }
  for(const [i,s] of sections.entries()) {
    const groups=partial&&i>=pathCount?branches:colours;
    const color=map.color(s);
    if(!groups.has(color)) groups.set(color,[]);
    groups.get(color).push(ink(s));
    if(map.diff&&s.mateRun) groups.get(color).push(ink(s.mateRun));
  }
  const bounds=boardBounds([...branches.values(),...colours.values()].map(features=>({features})));
  function marks(i) {
    const s=sections[i],fs=[ink(s)];
    if(map.diff&&s.mateRun) fs.push(ink(s.mateRun));
    return fs;
  }
  // Keep the impedance colour visible underneath independent indicators.
  function indicators(v) {
    const ctx=overlayContext(v);
    ctx.globalAlpha=active>=0 ? .5 : 1;
    for(const s of flagged) for(const run of map.diff?[s,s.mateRun]:[s]) {
      const a=v.screen(...run.a),b=v.screen(...run.b);
      const size=Math.max(1.4,Math.min(3,run.w*v.view.s*.22));
      ctx.beginPath();ctx.moveTo(...a);ctx.lineTo(...b);
      if(map.partial(s)) {
        ctx.strokeStyle='#322438';ctx.lineWidth=size;
        ctx.lineCap='butt';ctx.setLineDash([5,4]);ctx.stroke();
      }
      if(map.isolated(s)) {
        ctx.setLineDash([.01,8.99]);ctx.lineCap='round';
        ctx.lineWidth=size+1.5;ctx.strokeStyle='#322438';ctx.stroke();
        ctx.lineWidth=size;ctx.strokeStyle='#fff';ctx.stroke();
      }
    }
    ctx.restore();
    annotate?.(v);
  }
  function paint(i) {
    const groups=Array.from(branches,([c,fs])=>[c,fs,i>=0 ? .3 : partial&&!picking ? .58 : 1]);
    for(const [c,fs] of colours) if(fs.length) groups.push([c,fs,i>=0 ? .48 : 1]);
    if(i>=0) groups.push(['#fff',marks(i)]);
    highlight(groups,netDim,null,null,picking?markers:flagged.length?indicators:annotate);
  }
  const picker=routePicker(out,viewer,settings,map);
  const readout=element('div','signal-readout');
  function describe(i) {
    if(i<0) {readout.replaceChildren();return;}
    const s=sections[i];
    const value=reading(s);
    const head=row(element('strong',null,label(stack,s)),element('b',null,value));
    head.lastChild.style.color=map.color(s);
    const length=s.length<.001?+(s.length*1000).toFixed(2)+' µm':mm(s.length);
    readout.replaceChildren(head,note(length+(s.w?' · '+Number((s.w*1000).toFixed(2))+' µm wide':' vertical')+
      (partial?(i<pathCount?' · On path':' · Off path'):'')));
    if(modelLabel(s)) readout.append(note(modelLabel(s)));
    if(map.refs(s)) readout.append(note(referenceLabel(map.refs(s),stack)));
    if(s.method==='formula') readout.append(element('span','signal-fallback','Formula fallback · '+s.fallbackReason));
    if(pinned>=0) readout.append(sectionInfo(s,map.diff,stack));
  }
  function preview(i) {
    if(i<0) i=pinned;
    if(i===active) return;
    active=i;paint(i);describe(i);
  }
  function pin(i) {
    pinned=i;
    if(i===active) describe(i);
    else preview(i);
  }
  function fit() {
    pin(-1);
    target.closest('.inspector-content').scrollTop=0;
    focus(bounds,2,true);
  }
  target.append(map.el);
  if(pathCount<sections.length) map.el.prepend(element('strong',null,'Entire net · Impedance'));
  if(partial&&map.diff&&!path.some(s=>s.pair)) map.el.append(note('No paired runs on the selected path.'));
  if(out.delay!=null&&path.some(s=>s.refs?.status==='missing'))
    map.el.append(note('Delay includes nominal estimates.'));
  map.el.append(readout);
  target.append(model);
  paint(-1);
  viewer.resize();
  const board=viewer.canvas;
  function togglePick() {
    picking=!picking;
    start=hover=null;
    readout.hidden=picking;
    ends.prompt(picking?'Click the start pad or trace.':'');
    paint(picking?-1:active);
  }
  ends.pick.onclick=togglePick;
  function move(e) {
    if(picking) {
      hover=e.buttons?null:picker.point([e.offsetX,e.offsetY]);
      viewer.schedule();return;
    }
    preview(e.buttons?-1:picker.section(viewer.world(e.offsetX,e.offsetY),5/viewer.view.s));
  }
  function leave() {
    if(picking) {hover=null;viewer.schedule();}
    else preview(-1);
  }
  board.addEventListener('pointermove',move);
  board.addEventListener('pointerleave',leave);
  return {
    get picking(){return picking;},
    tooltip(hit,p) {
      if(picking||hit?.f?.type==='flash') return;
      const s=sections[picker.section(viewer.world(...p),5/viewer.view.s)];
      if(!s) return;
      const net=hit?.info?.net;
      if(net&&net!==settings.name&&!(map.diff&&net===out.mate)) return;
      const value=reading(s)+(map.diff&&s.pair?' differential':'');
      return {title:net||settings.name,detail:[value,label(stack,s),modelLabel(s),referenceLabel(map.refs(s),stack),s.method==='formula'?'Formula fallback':''].filter(Boolean).join(' · ')};
    },
    pick(hit,p) {
      const point=picker.point(p,hit);
      if(!point) return ends.prompt('Click a pad or trace on this net.');
      if(!start) {
        start=point;hover=null;viewer.schedule();
        return ends.prompt('Click the end pad or trace.');
      }
      if(start.i===point.i&&distance(start.p,point.p)<.00001) return ends.prompt('Choose a different end point.');
      const pair=[start,point];
      togglePick();
      ends.update(pair);
    },
    clicked(p) {
      const i=picker.section(viewer.world(...p),6/viewer.view.s);
      if(i<0) return false;
      pin(i);return true;
    },
    escape(){
      if(picking) {togglePick();return true;}
      if(pinned<0) return false;
      pin(-1);return true;
    },fit,
    dispose() {
      board.removeEventListener('pointermove',move);
      board.removeEventListener('pointerleave',leave);
    }
  };
}
