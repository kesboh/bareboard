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
  return function calculation(enabled=true) {
    let cap;
    if(enabled) {
      try {cap=signalKernel().capacitance;} catch { /* Restricted WebAssembly host. */ }
    }
    const stats={enabled,solves:0,cached:0,reason:enabled&&!cap?'WebAssembly unavailable':''};
    const reserved=new Set();
    let modes=0;
    function solve(stack,i,w,gap=0) {
      if(stack.length<2) return {};
      const fallback=()=>gap?null:{...transmission(stack,i,w),method:'formula'};
      if(!cap) return fallback();
      const dims=geometry(stack,i,w);
      const key=[...dims,gap].join('/');
      if(!reserved.has(key)) {
        if(modes+(gap?2:1)>96) {
          stats.reason='Cross-section limit reached';
          return fallback();
        }
        reserved.add(key);modes+=gap?2:1;
      }
      if(cache.has(key)) {
        const cached=cache.get(key);
        if(cached) {stats.cached++;return cached;}
        stats.reason='Unsupported dimensions';return fallback();
      }
      if(cache.size>=256) cache.delete(cache.keys().next().value);
      stats.solves+=gap?2:1;
      const even=mode(cap,dims,gap,false);
      const odd=gap&&mode(cap,dims,gap,true);
      if(!even||gap&&!odd) {
        stats.reason='Unsupported dimensions';
        cache.set(key,null);return fallback();
      }
      const model=gap?{gap,even,odd,differential:2*odd.z,coupling:(odd.pfPerM-even.pfPerM)/(odd.pfPerM+even.pfPerM)}:
        {...even,method:'field'};
      cache.set(key,model);
      return model;
    }
    return {solve,stats};
  };
}

// Split a straight section only over the actual extent of a symmetric
// parallel pair. Leave tapers, crossings and unmatched parts unpaired.
export function pairedSections(s,hits,mate,stack,solve) {
  const runs=hits.filter(h=>{
    if(h.name!==mate||Math.abs(h.neighbor.w-s.w)>1e-6||h.gap<.001||h.gap>1) return false;
    const {a,b}=h.neighbor;
    const cross=(s.b[0]-s.a[0])*(b[1]-a[1])-(s.b[1]-s.a[1])*(b[0]-a[0]);
    return Math.abs(cross)<.001*s.length*Math.hypot(b[0]-a[0],b[1]-a[1]);
  }).sort((a,b)=>a.start-b.start);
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
  for(const [i,r] of runs.entries()) {
    if((i&&r.start<runs[i-1].end-1e-6)||(runs[i+1]&&r.end>runs[i+1].start+1e-6)) continue;
    const pair=solve(stack,s.i,s.w,Math.round(r.gap*1000)/1000);
    if(!pair) continue;
    // Avoid creating sub-micron slivers from export rounding.
    if(r.start-cursor>.0005) append(r.start);
    append(s.length-r.end<.0005?s.length:r.end,pair,r.neighbor);
  }
  append(s.length);
  return parts;
}
