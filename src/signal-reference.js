import {items,placedItem,boundsOf} from './inspection.js';
import {materialInverted,profileRegion} from './materials.js';
import {drillReachesCopper} from './board-details.js';
import {SpatialIndex} from './spatial.js';
import {contours,distance,lerp} from './measure.js';
import {shapePaths,polygons,profilePaths} from './plots.js';

const eps=1e-7;

// Closed intervals in mm along a trace. Keep only non-empty spans.
function union(ranges) {
  if(ranges.length<2) return ranges;
  const result=[];
  for(const range of ranges.sort((a,b)=>a[0]-b[0])) {
    const prev=result.at(-1);
    if(prev&&prev[1]+eps>=range[0]) prev[1]=Math.max(prev[1],range[1]);
    else result.push(range.slice());
  }
  return result;
}

function subtract(ranges,cuts) {
  if(!cuts.length) return ranges;
  const result=[];
  for(const [start,end] of ranges) {
    let at=start;
    for(const [lo,hi] of cuts) {
      if(lo>=end) break;
      if(hi<=at) continue;
      if(lo>at+eps) result.push([at,lo]);
      at=Math.max(at,hi);
    }
    if(end>at+eps) result.push([at,end]);
  }
  return result;
}

// A narrow antipad must not disappear between probes. Project every boundary
// inside the swept strip onto the trace, then test one point in each remaining
// interval. Across such an interval the entire strip has constant occupancy.
function boundary(paths) {
  const edges=[];
  for(const path of paths) {
    let a=path.at(-1);
    for(const b of path) {
      if(a[0]!==b[0]||a[1]!==b[1]) edges.push({a,b,bounds:[Math.min(a[0],b[0]),Math.min(a[1],b[1]),
        Math.max(a[0],b[0]),Math.max(a[1],b[1])]});
      a=b;
    }
  }
  const bounds=boundsOf(edges);
  const index=edges.length>80?new SpatialIndex(edges,bounds,true,e=>e.bounds):null;
  // Ray queries are frequent for complex pours. Bin non-horizontal edges
  // by height once to avoid a sorted spatial query for every interval.
  const count=Math.min(256,Math.ceil(edges.length/32));
  const bin=y=>Math.min(count-1,Math.max(0,Math.floor(count*(y-bounds[1])/(bounds[3]-bounds[1]||1))));
  const bins=index&&Array.from({length:count},()=>[]);
  if(bins) for(const e of edges) {
    if(e.a[1]===e.b[1]) continue;
    const last=bin(e.bounds[3]);
    for(let j=bin(e.bounds[1]);j<=last;j++) bins[j].push(e);
  }
  function inside(x,y) {
    let filled=false;
    for(const {a,b} of bins?bins[bin(y)]:edges) {
      if((a[1]>y)!==(b[1]>y)&&x<a[0]+(y-a[1])*(b[0]-a[0])/(b[1]-a[1])) filled=!filled;
    }
    return filled;
  }
  return ({x,y,u,v,length,half,box},cut)=>{
    const blocked=[];
    const ids=index?.query(box);
    for(const j of ids??edges.keys()) {
      const {a,b}=edges[j];
      const ya=(a[1]-y)*u-(a[0]-x)*v,yb=(b[1]-y)*u-(b[0]-x)*v;
      if(Math.min(ya,yb)>=half||Math.max(ya,yb)<=-half) continue;
      const xa=(a[0]-x)*u+(a[1]-y)*v,xb=(b[0]-x)*u+(b[1]-y)*v;
      const slope=ya===yb?0:(xb-xa)/(yb-ya);
      const p=xa+slope*(Math.max(-half,Math.min(half,ya))-ya);
      const q=xb+slope*(Math.max(-half,Math.min(half,yb))-yb);
      const lo=Math.max(0,Math.min(p,q)),hi=Math.min(length,Math.max(p,q));
      // Perpendicular edges have zero projected length but still split the run.
      if(hi>=lo) blocked.push([lo,hi]);
    }
    const result=[];
    let at=0;
    function test(end) {
      if(end-at<=eps) return;
      const mid=(end+at)/2;
      if(inside(x+mid*u,y+mid*v)!==cut) result.push([at,end]);
    }
    for(const [lo,hi] of union(blocked)) {
      test(lo);
      at=hi;
    }
    test(length);
    return cut?subtract([[0,length]],result):result;
  };
}

function artwork(r) {
  const {f}=r;
  if(f.type==='stroke'&&!f.ap?.features&&!(f.w>0)) return ()=>[];
  if(f.toolpath) return boundary(polygons(profilePaths(f)));
  if(f.ap?.features||f.type==='stroke') return boundary(polygons(shapePaths(r)));
  return boundary(contours(r,.002).paths);
}

// Collect alongside the net index so a first pick never needs a second
// traversal of all the signal strokes. Keep clearances of any size.
export function referenceCandidate(r,inverse) {
  const {f,bounds:b}=r;
  if(f.type==='text'||f.type==='stroke'&&!f.ap?.features&&!(f.w>0)) return;
  const cut=r.clear!==inverse;
  if(!cut) {
    const width=Math.min(b[2]-b[0],b[3]-b[1]);
    if(width<.5||f.type==='stroke'&&!(f.w*r.scale>=.5)) return;
    if(f.type==='flash'&&(r.info.component||f.via||f.microvia||f.ap?.hole||
      width<1||f.ap?.shape==='circle')) return;
  }
  return {...r,cut};
}

function lookup(rows) {
  const index=rows.length?new SpatialIndex(rows,boundsOf(rows),true,r=>r.bounds):null;
  return box=>index?.query(box)?.map(i=>rows[i])??rows;
}

function layerCoverage(layer,rows,profile,drills) {
  const inverse=materialInverted(layer);
  const mask=layer.layerProfile||profile;
  if(inverse&&!mask) return ()=>[];
  if(!inverse&&!rows.some(r=>!r.cut)) return ()=>[];
  const nearby=lookup(rows);
  const within=mask&&artwork(placedItem(mask,{}));
  return (strip,name,mate)=>{
    let ranges=inverse?[[0,strip.length]]:[];
    for(const r of nearby(strip.box)) {
      if(!r.cut) {
        const b=r.bounds;
        if(r.info.net&&(r.info.net===name||r.info.net===mate)) continue;
        if(Math.min(b[2]-b[0],b[3]-b[1])<2*strip.half) continue;
      } else if(!ranges.length) continue;
      r.cover??=artwork(r);
      const spans=r.cover(strip,r.cut);
      if(spans.length) ranges=r.cut?subtract(ranges,spans):union(ranges.concat(spans));
    }
    if(ranges.length&&within) ranges=subtract(ranges,subtract([[0,strip.length]],within(strip,false)));
    if(!ranges.length) return ranges;
    const cuts=[];
    for(const r of drills(strip.box)) {
      r.cover??=artwork(r);
      cuts.push(...r.cover(strip,true));
    }
    return subtract(ranges,union(cuts));
  };
}

// Gap to the next copper face, including the thickness of any skipped foil.
// Model the space where copper is absent as resin with the local dielectric Dk.
export function dielectric(stack,i,j) {
  const lo=Math.min(i,j),hi=Math.max(i,j);
  if(hi===lo+1) return {gap:stack[lo].gap,dk:stack[lo].dk};
  let gap=0,inverse=0;
  for(let k=lo;k<hi;k++) {
    const depth=stack[k].gap+(k===lo?0:stack[k].thickness);
    gap+=depth;inverse+=depth/stack[k].dk;
  }
  return {gap,dk:gap/inverse};
}

export function referenceLookup(copper,layers,profile,candidates) {
  profile??=profileRegion(layers);
  const drills=layers.filter(l=>l.kind==='Drill'&&l.context!=='MISC').map(layer=>({
    layer,near:lookup([...items(layer)].filter(r=>!r.clear&&r.f.type!=='text'))
  }));
  const coverage=[],cache=new Map();
  let signature;
  function get(j) {
    if(!coverage[j]) {
      const passes=drills.filter(d=>drillReachesCopper(d.layer,copper[j],copper));
      coverage[j]=layerCoverage(copper[j],candidates[j],profile,box=>passes.flatMap(d=>d.near(box)));
    }
    return coverage[j];
  }
  function split(s,stack,name,mate) {
    if(!s.w) return [s];
    const key=JSON.stringify([s.i,s.w,s.a,s.b,name,mate]);
    let runs=cache.get(key);
    const {a,b,i}=s;
    const length=distance(a,b);
    if(!runs) {
      const [x,y]=a,u=(b[0]-x)/length,v=(b[1]-y)/length;
      runs=[{start:0,end:length,above:null,below:null}];
      for(const dir of [-1,1]) {
        const side=dir<0?'above':'below';
        for(let j=i+dir;j>=0&&j<stack.length;j+=dir) {
          // Prefer nearby copper under the complete footprint, even if a
          // clearance clips the fringing field. Only search deeper for holes
          // in the footprint itself. Keep the two sides independent.
          const margin=dielectric(stack,i,j).gap;
          const half=s.w/2+margin;
          const box=[Math.min(x,b[0])-half,Math.min(y,b[1])-half,Math.max(x,b[0])+half,Math.max(y,b[1])+half];
          for(const partial of [false,true]) {
            const spans=get(j)({x,y,u,v,length,half:partial?s.w/2:half,box},name,mate);
            if(!spans.length) continue;
            const next=[];
            for(const r of runs) {
              if(r[side]!=null) {next.push(r);continue;}
              let start=r.start;
              for(const [lo,hi] of spans) {
                if(hi<=start+eps||lo>=r.end-eps) continue;
                if(lo>start+eps) next.push({...r,start,end:lo});
                const piece={...r,start:Math.max(lo,start),end:Math.min(hi,r.end),[side]:j};
                if(partial) piece.partial=true;
                next.push(piece);
                start=hi;
              }
              if(start<r.end-eps) next.push({...r,start});
            }
            runs=next;
            if(runs.every(r=>r[side]!=null)) break;
          }
          if(runs.every(r=>r[side]!=null)) break;
        }
      }
      // Evict in batches. Repeatedly finding the oldest Map entry becomes
      // expensive on power nets with tens of thousands of short strokes.
      if(cache.size>=16384) cache.clear();
      cache.set(key,runs);
    }
    return runs.map(({start,end,above,below,partial})=>{
      const status=above==null&&below==null?'missing':
        i>0&&i<stack.length-1&&(above==null||below==null)?'one-sided':
        above!=null&&above!==i-1||below!=null&&below!==i+1?'farther':'adjacent';
      return {...s,a:start===0?a:lerp(a,b,start/length),b:end===length?b:lerp(a,b,end/length),
        refs:partial?{above,below,status,partial}:{above,below,status}};
    });
  }
  return stack=>{
    const next=stack.map(l=>l.thickness+'/'+l.gap).join('|');
    if(signature!==next) {signature=next;cache.clear();}
    return (s,name,mate)=>split(s,stack,name,mate);
  };
}
