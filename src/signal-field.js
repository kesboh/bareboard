import {signalKernel} from './signal-screen.js';
import {transmission} from './signal-stack.js';
import {dielectric} from './signal-reference.js';
import {distance,lerp,nearest} from './measure.js';

// Distances in mm. Mirror bottom microstrip so the reference plane is
// always below the trace. For stripline h1 and h2 may differ.
function geometry(stack,i,w) {
  const layer=stack[i],a=stack[i===0?0:i-1],b=i>0&&i<stack.length-1?layer:null;
  return [w,layer.thickness,a.gap,a.dk,b?.gap||0,b?.dk||1,layer.cover||0,layer.maskDk||1];
}

// Collapse each side to an equivalent dielectric. With only one reference
// mirror the cross-section as needed and retain the resin on the open side.
function localStack(stack,i,{above,below}) {
  const foil=stack[i];
  if(above!=null&&below!=null) return [[dielectric(stack,i,above),
    {...foil,...dielectric(stack,i,below),reference:2},{}],1];
  const {gap,dk}=dielectric(stack,i,above??below);
  const trace={...foil,gap,dk,reference:1};
  if(i>0&&i<stack.length-1) {
    const face=above==null?0:stack.length-1,outer=stack[face];
    const resin=dielectric(stack,i,face),depth=resin.gap+outer.thickness;
    trace.cover=depth+(outer.cover||0);
    trace.maskDk=trace.cover/(depth/resin.dk+(outer.cover?outer.cover/outer.maskDk:0));
  }
  return [[trace,{}],0];
}

// Wasm returns C / epsilon_0. The vacuum and dielectric solves use the
// same mesh. In homogeneous stripline capacitance scales exactly with Dk.
function mode(cap,[w,t,h1,e1,h2,e2,cover,mask],gap,odd) {
  const vacuum=cap(w,t,h1,1,h2,1,cover,1,gap,odd);
  const c=h2&&Math.abs(e1-e2)<1e-12?vacuum*e1:cap(w,t,h1,e1,h2,e2,cover,mask,gap,odd);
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
    function solve(stack,i,w,gap=0,refs) {
      // Keep nominal values for timing and inspection when neither side qualifies.
      if(refs&&refs.status!=='adjacent'&&refs.status!=='missing') [stack,i]=localStack(stack,i,refs);
      if(stack.length<2) return {};
      function fallback(reason) {
        if(gap) {stats.pairReason=reason;return null;}
        return {...transmission(stack,i,w),method:'formula',fallbackReason:reason};
      }
      if(!cap) return fallback('WebAssembly unavailable');
      const dims=geometry(stack,i,w);
      // Reflected striplines share the same field solution. Ignore arithmetic
      // noise from summing plies in opposite directions.
      const [width,t,h1,e1,h2,e2]=dims;
      const mirror=h2&&(h1>h2||h1===h2&&e1>e2);
      const shape=mirror?[width,t,h2,e2,h1,e1,0,1]:dims;
      const key=[...shape,gap].map(n=>+n.toPrecision(12)).join('/');
      if(!reserved.has(key)) {
        if(modes+(gap?2:1)>96) return fallback('Cross-section limit reached');
        reserved.add(key);modes+=gap?2:1;
      }
      if(cache.has(key)) {
        const cached=cache.get(key);
        if(cached) {stats.cached++;return cached;}
        return fallback('Unsupported dimensions');
      }
      if(cache.size>=2048) cache.delete(cache.keys().next().value);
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
export function pairedSections(s,hits,stack,solve,split) {
  const runs=matchingRuns(s,hits);
  if(!runs.length) return [s];
  const parts=[];
  let cursor=0;
  function append(end,pair,mate,pairRefs) {
    if(end-cursor<1e-8) return;
    const length=end-cursor;
    const a=lerp(s.a,s.b,cursor/s.length),b=lerp(s.a,s.b,end/s.length);
    const mateRun=mate&&{a:nearest(a,mate.a,mate.b),b:nearest(b,mate.a,mate.b),w:mate.w};
    parts.push({...s,a,b,length,delay:s.delay*length/s.length,pair,mateRun,pairRefs});
    cursor=end;
  }
  for(const r of runs) {
    // Check a single corridor spanning both conductors. A void underneath
    // the mate can change the pair impedance without changing this trace's Z0.
    if(r.start-cursor>.0005) append(r.start);
    const start=cursor,end=s.length-r.end<.0005?s.length:r.end;
    const centre=d=>{
      const p=lerp(s.a,s.b,d/s.length);
      return lerp(p,nearest(p,r.neighbor.a,r.neighbor.b),.5);
    };
    const a=centre(start),b=centre(end),length=distance(a,b);
    if(length<1e-8||end<=start) continue;
    const pieces=split?split({i:s.i,w:2*s.w+r.gap,a,b}):[{b,refs:s.refs}];
    for(const piece of pieces) {
      const pair=solve(stack,s.i,s.w,Math.round(r.gap*1000)/1000,piece.refs);
      const stop=piece.b===b?end:start+(end-start)*distance(a,piece.b)/length;
      append(stop,pair,pair&&r.neighbor,piece.refs);
    }
  }
  append(s.length);
  return parts;
}
