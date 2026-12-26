import {impedanceMap,impedanceSummary,profile,ohms} from './signal-map.js';
import {element,note,row} from './controls.js';
import {stroke,flash,circle,boardBounds} from './model.js';
import {distance,nearest} from './measure.js';
import {SpatialIndex} from './spatial.js';

export const ink=s=>s.w?stroke([s.a,s.b],s.w,{minPixels:4}):flash(...s.a,circle(.4));
const mm=v=>v.toFixed(3)+' mm';
const label=(stack,s)=>stack[s.i].name+(s.w?'':' → '+stack[s.to].name);

function sectionInfo(s,diff) {
  const grid=element('span','signal-extra');
  function datum(key,value) {
    grid.append(element('span',null,key),element('b',null,value));
  }
  if(s.delay!=null) datum('Delay',s.delay.toFixed(2)+' ps');
  if(diff&&s.w) datum('Single-ended',ohms(s.z));
  if(s.er) {
    datum('Effective Dk',s.er.toFixed(2));
    datum('Propagation',s.ps.toFixed(2)+' ps/mm');
    datum('Capacitance',s.pfPerM.toFixed(1)+' pF/m');
  }
  if(s.pair) {
    const {gap,differential,even,odd,coupling}=s.pair;
    datum('Pair gap',mm(gap));
    if(!diff) datum('Differential',ohms(differential));
    datum('Odd / even mode',ohms(odd.z)+' / '+ohms(even.z));
    datum('Capacitive coupling',(100*coupling).toFixed(1)+'%');
  }
  return grid;
}

export function endpoints(sections,names) {
  // Place each label away from the departing trace, skipping vertical vias.
  const first=sections.find(s=>s.w),last=sections.findLast(s=>s.w);
  const pins=[sections[0].a,sections.at(-1).b];
  const inward=[first?.b||pins[1],last?.a||pins[0]];
  return v=>{
    const {ctx,dpr,canvas}=v;
    ctx.save();
    // Artwork leaves the context in device pixels. Match the copper overlay's
    // exact centre even when the backing dimensions were rounded.
    ctx.setTransform(dpr,0,0,dpr,(canvas.width-v.width*dpr)/2,(canvas.height-v.height*dpr)/2);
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
  sections.forEach((s,i)=>{
    marks.push(ink(s));owners.push(i);
    if(map.diff&&s.mateRun) {marks.push(ink(s.mateRun));owners.push(i);}
  });
  const index=new SpatialIndex(marks,boardBounds([{features:marks}]));
  return (p,r)=>{
    const [x,y]=p;
    const candidates=index.query([x-r,y-r,x+r,y+r])??marks.keys();
    let best=Infinity,found=-1;
    for(const i of candidates) {
      const f=marks[i],d=f.path?distance(p,nearest(p,...f.path)):distance(p,[f.x,f.y]);
      if(d<best&&d<=r+(f.w||.4)/2) {found=owners[i];best=d;}
    }
    return found;
  };
}

export function routeView({target,settings,out,viewer,highlight,focus,redraw,model,names,fitOnOpen}) {
  const {sections,pathCount}=out,{stack}=settings;
  const path=pathCount===sections.length?sections:sections.slice(0,pathCount);
  const partial=pathCount>0&&pathCount<sections.length;
  let pinned=-1,active=-1,chart;
  const map=impedanceMap(sections,settings,redraw,pin);
  const colours=new Map(),branches=new Map(),annotate=pathCount?endpoints(path,names):null;
  if(map.diff&&out.matePath) branches.set(map.color({}),out.matePath.map(ink));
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
  function paint(i) {
    const groups=Array.from(branches,([c,fs])=>[c,fs,i>=0 ? .3 : partial ? .58 : 1]);
    for(const [c,fs] of colours) groups.push([c,fs,i>=0 ? .48 : 1]);
    if(i>=0) groups.push(['#fff',marks(i)]);
    highlight(groups,.68,null,null,annotate);
  }
  const index=routeHit(sections,map);
  const readout=element('div','signal-readout');
  const hint=note('Hover to preview, click to inspect.'+(map.diff?' Grey outside paired runs.':' Grey for vias or missing data.'));
  function describe(i) {
    if(i<0) {readout.replaceChildren(hint);return;}
    const s=sections[i];
    const value=s.w?ohms(map.value(s)):'Via';
    const head=row(element('strong',null,label(stack,s)),element('b',null,value));
    head.lastChild.style.color=map.color(s);
    const length=s.length<.001?+(s.length*1000).toFixed(2)+' µm':mm(s.length);
    readout.replaceChildren(head,note(length+(s.w?' · '+Number((s.w*1000).toFixed(2))+' µm wide':' vertical')+
      (partial?(i<pathCount?' · On path':' · Off path'):'')));
    if(s.method==='formula') readout.append(element('span','signal-fallback','Formula fallback · '+s.fallbackReason));
    if(pinned>=0) readout.append(sectionInfo(s,map.diff));
  }
  function preview(i) {
    if(i<0) i=pinned;
    if(i===active) return;
    active=i;chart?.show(i<pathCount?i:-1);paint(i);describe(i);
  }
  function pin(i,zoom=true) {
    pinned=i;
    if(i===active) describe(i);
    else preview(i);
    if(i>=0&&zoom) focus(boardBounds([{features:marks(i)}]),2);
  }
  function fit() {
    pin(-1);
    target.closest('.inspector-content').scrollTop=0;
    focus(bounds,2,true);
  }
  target.append(map.el);
  if(pathCount<sections.length) map.el.prepend(element('strong',null,'Entire net · Impedance'));
  const summary=partial?impedanceSummary(path,map.value,map.scale):map.summary;
  if(pathCount&&summary.measured) {
    chart=profile(path,stack,{...map,summary},preview,pin);
    if(partial) chart.el.prepend(note('Selected path · Other branches are dimmed.'));
    map.el.append(chart.el);
  } else if(partial&&map.diff) map.el.append(note('No paired runs on the selected path.'));
  map.el.append(readout);
  describe(-1);
  target.append(model);
  paint(-1);
  viewer.resize();
  if(fitOnOpen) fit();
  const board=viewer.canvas;
  function move(e) {
    preview(e.buttons?-1:index(viewer.world(e.offsetX,e.offsetY),5/viewer.view.s));
  }
  const leave=()=>preview(-1);
  board.addEventListener('pointermove',move);
  board.addEventListener('pointerleave',leave);
  return {
    clicked(p) {
      const i=index(viewer.world(...p),6/viewer.view.s);
      if(i<0) return false;
      pin(i,false);return true;
    },
    escape(){if(pinned<0) return false;pin(-1);return true;},fit,
    dispose() {
      board.removeEventListener('pointermove',move);
      board.removeEventListener('pointerleave',leave);
      chart?.dispose();
    }
  };
}
