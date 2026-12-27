import {distance,nearest} from './measure.js';
import {drillReachesCopper} from './board-details.js';
import {SpatialIndex} from './spatial.js';
import {boundsOf} from './inspection.js';
import {insidePlot,shapePaths} from './plots.js';
import {viaDelay} from './signal-stack.js';

export const position=p=>p.map(v=>Math.round(v*100000)).join('/');
const key=(i,p)=>i+':'+position(p);
export const endpointId=e=>typeof e==='string'?e:key(e.i,e.p);
const pointBox=([x,y])=>[x-.001,y-.001,x+.001,y+.001];

// Centreline graph, scoped to one exported net. Never infer a route through
// a poured region, ambiguous crossing or unplated drill.
export function pathGraph(net,copper,holes,picks=[]) {
  const {segments,pads}=net;
  const nodes=new Map(),edges=new Set(),contacts=new Set(),spans=[],origins=[];
  function node(i,p) {
    const id=key(i,p);
    if(!nodes.has(id)) nodes.set(id,{id,i,p,links:[]});
    return nodes.get(id);
  }
  function link(a,b,w,origin) {
    if(a===b) return;
    const id=[a.id,b.id].sort().join('|');
    if(edges.has(id)) return;
    edges.add(id);
    const edge=spans.length;
    origins.push(origin);
    spans.push({i:a.i,to:b.i,a:a.p,b:b.p,w});
    a.links.push({to:b,edge});b.links.push({to:a,edge});
  }
  for(const {i,a,b} of segments) {node(i,a);node(i,b);}
  // A board pick can split a draw for timing without changing the artwork.
  for(const {i,p} of picks) {
    const id=key(i,p);
    if(!nodes.has(id)) node(i,p).inserted=true;
    nodes.get(id).picked=true;
  }
  // Split at a branch that ends on an interior point of a straight draw.
  const points=[...nodes.values()];
  const index=new SpatialIndex(points,boundsOf(segments),true,n=>pointBox(n.p));
  for(const segment of segments) {
    const {i,a,b,w,bounds}=segment;
    const start=node(i,a),end=node(i,b);
    const nearby=index.query(bounds)?.map(j=>points[j])??points;
    const mid=nearby.filter(n=>n.i===i&&n!==start&&n!==end&&distance(n.p,nearest(n.p,a,b))<.000005);
    mid.sort((x,y)=>distance(x.p,a)-distance(y.p,a));
    let prev=start;
    for(const next of [...mid,end]) {
      // A click at a crossing must never create a junction.
      if(next.inserted) {
        const draw=[start.id,end.id].sort().join('|');
        if(next.draw&&next.draw!==draw) {next.ambiguous=true;continue;}
        next.draw=draw;
      }
      link(prev,next,w,segment);prev=next;
    }
  }
  let assumed=false;
  for(const n of nodes.values()) {
    if(n.inserted) continue;
    const k=position(n.p);
    if(contacts.has(k)) continue;
    contacts.add(k);
    for(const h of holes.get(k)||[]) {
      const reached=copper.map((l,i)=>drillReachesCopper(h.layer,l,copper)&&nodes.get(key(i,n.p))).filter(n=>n&&!n.inserted);
      if(reached.length>1&&!h.layer.span&&!(h.layer.from&&h.layer.to)) assumed=true;
      for(let j=1;j<reached.length;j++) link(reached[j-1],reached[j],0);
    }
  }
  for(const {i,r} of pads) {
    const near=index.query(r.bounds)?.map(j=>points[j])??points;
    const label=r.info.component+'.'+r.info.pin;
    let shape;
    for(const n of near) if(n.i===i&&(position(n.p)===position(r.centre)||
      n.links.length===1&&insidePlot(n.p,shape??=shapePaths(r)))) {
      n.pin=label;n.bounds=r.bounds;
    }
  }
  const ends=points.filter(n=>n.pin||n.links.length===1||n.picked).map(n=>({
    id:n.id,i:n.i,p:n.p,bounds:n.bounds,picked:n.picked,
    label:(n.pin||(n.picked?'Point':'Trace end'))+' · '+copper[n.i].name+' · '+n.p.map(v=>+v.toFixed(3)).join(', ')
  }));
  function route(ids) {
    if(!ids&&ends.length!==2) return {error:ends.length<2?'No open route':'Choose endpoints'};
    const [a,b]=(ids||ends.map(e=>e.id)).map(id=>nodes.get(id));
    if(!a||!b||a===b) return {error:'Choose two different endpoints'};
    if(a.ambiguous||b.ambiguous) return {error:'Pick a point away from the crossing'};
    const seen=new Map([[a,null]]);
    let loop=false;
    for(const [n,prev] of seen) for(const {to,edge} of n.links) {
      if(to===prev?.from) continue;
      if(seen.has(to)) loop=true;
      else seen.set(to,{from:n,edge});
    }
    if(!seen.has(b)) return {error:'No continuous centreline between these endpoints'};
    if(loop) return {error:'Multiple paths or a loop in this route'};
    if(!ids&&seen.size!==nodes.size) return {error:'Disconnected draws. Choose endpoints'};
    const path=[];
    for(let n=b;n!==a;) {
      const {from,edge}=seen.get(n);
      path.push({i:from.i,to:n.i,a:from.p,b:n.p,w:spans[edge].w,edge});
      n=from;
    }
    return {path:path.reverse()};
  }
  return {ends,route,spans,origins,assumed};
}

export function measureSections(spans,stack,solve) {
  return spans.map(s=>{
    if(!s.w) return {...s,...viaDelay(stack,s.i,s.to)};
    const model=solve(stack,s.i,s.w,0,s.refs),length=distance(s.a,s.b);
    return {...s,...model,length,delay:Number.isFinite(model.ps)?length*model.ps:null};
  });
}

export function dimensions(sections) {
  let planar=0,vertical=0,vias=0;
  for(const s of sections) {
    if(s.w) planar+=s.length;
    else {vertical+=s.length;vias++;}
  }
  return {planar,vertical,vias,length:planar+vertical};
}

// Timing is meaningful only along one continuous, ordered path.
export function pathTiming(sections) {
  const delay=sections.every(s=>s.delay!=null)?sections.reduce((t,s)=>t+s.delay,0):null;
  return {...dimensions(sections),delay};
}
