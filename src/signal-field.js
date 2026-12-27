import {signalKernel} from './signal-screen.js';
import {transmission} from './signal-stack.js';
import {lerp,nearest} from './measure.js';

// Distances in mm. Mirror bottom microstrip so the reference plane is
// always below the trace. For stripline h1 and h2 may differ.
function geometry(stack,i,w) {
  const layer=stack[i],a=stack[i===0?0:i-1],b=i>0&&i<stack.length-1?layer:null;
  return [w,layer.thickness,a.gap,a.dk,b?.gap||0,b?.dk||1,layer.cover||0,layer.maskDk||1];
}

// Wasm returns C / epsilon_0. The vacuum and dielectric solves use the
// same mesh. In homogeneous stripline capacitance scales exactly with Dk.
function mode(cap,[w,t,h1,e1,h2,e2,cover,mask],gap,odd) {
  const vacuum=cap(w,t,h1,1,h2,1,cover,1,gap,odd);
  const c=h2&&e1===e2?vacuum*e1:cap(w,t,h1,e1,h2,e2,cover,mask,gap,odd);
  const er=c/vacuum,z=376.730313668/Math.sqrt(c*vacuum);
  if(!(z>0&&Number.isFinite(z)&&er>=.999&&er<=Math.max(e1,e2,mask)*1.001)) return null;
  return {z,er,ps:Math.sqrt(er)/.299792458,pfPerM:c*8.8541878128};
}

// Per-worker, geometry-keyed cache. Changing thickness, Dk, width or
// spacing naturally invalidates only the affected cross-sections.
export function fieldSolver() {
  const cache=new Map();
  return function calculation() {
    let cap;
    try {cap=signalKernel().capacitance;} catch { /* Restricted WebAssembly host. */ }
    const stats={solves:0,cached:0};
    const reserved=new Set();
    let modes=0;
    function solve(stack,i,w,gap=0) {
      if(stack.length<2) return {};
      function fallback(reason) {
        if(gap) {stats.pairReason=reason;return null;}
        return {...transmission(stack,i,w),method:'formula',fallbackReason:reason};
      }
      if(!cap) return fallback('WebAssembly unavailable');
      const dims=geometry(stack,i,w);
      const key=[...dims,gap].join('/');
      if(!reserved.has(key)) {
        if(modes+(gap?2:1)>96) return fallback('Cross-section limit reached');
        reserved.add(key);modes+=gap?2:1;
      }
      if(cache.has(key)) {
        const cached=cache.get(key);
        if(cached) {stats.cached++;return cached;}
        return fallback('Unsupported dimensions');
      }
      if(cache.size>=256) cache.delete(cache.keys().next().value);
      stats.solves+=gap?2:1;
      const even=mode(cap,dims,gap,false);
      const odd=gap&&mode(cap,dims,gap,true);
      if(!even||gap&&!odd) {
        cache.set(key,null);return fallback('Unsupported dimensions');
      }
      const model=gap?{gap,even,odd,differential:2*odd.z,coupling:(odd.pfPerM-even.pfPerM)/(odd.pfPerM+even.pfPerM)}:
        {...even,method:'field'};
      cache.set(key,model);
      return model;
    }
    return {solve,stats};
  };
}

// Use the same geometry for identifying candidates and solving their impedance.
export function matchingRuns(s,hits) {
  const runs=hits.filter(h=>{
    if(Math.abs(h.neighbor.w-s.w)>1e-6||h.gap<.001||h.gap>1) return false;
    const {a,b}=h.neighbor;
    const cross=(s.b[0]-s.a[0])*(b[1]-a[1])-(s.b[1]-s.a[1])*(b[0]-a[0]);
    return Math.abs(cross)<.001*s.length*Math.hypot(b[0]-a[0],b[1]-a[1]);
  }).sort((a,b)=>a.start-b.start);
  return runs.filter((r,i)=>!(i&&r.start<runs[i-1].end-1e-6)&&
    !(runs[i+1]&&r.end>runs[i+1].start+1e-6));
}

// Split a straight section only over the actual extent of a symmetric
// parallel pair. Leave tapers, crossings and unmatched parts unpaired.
export function pairedSections(s,hits,stack,solve) {
  const runs=matchingRuns(s,hits);
  if(!runs.length) return [s];
  const parts=[];
  let cursor=0;
  function append(end,pair,mate) {
    if(end-cursor<1e-8) return;
    const length=end-cursor;
    const a=lerp(s.a,s.b,cursor/s.length),b=lerp(s.a,s.b,end/s.length);
    const mateRun=mate&&{a:nearest(a,mate.a,mate.b),b:nearest(b,mate.a,mate.b),w:mate.w};
    parts.push({...s,a,b,length,delay:s.delay*length/s.length,pair,mateRun});
    cursor=end;
  }
  for(const r of runs) {
    const pair=solve(stack,s.i,s.w,Math.round(r.gap*1000)/1000);
    if(!pair) continue;
    // Avoid creating sub-micron slivers from export rounding.
    if(r.start-cursor>.0005) append(r.start);
    append(s.length-r.end<.0005?s.length:r.end,pair,r.neighbor);
  }
  append(s.length);
  return parts;
}
