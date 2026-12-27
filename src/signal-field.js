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

// Unequal widths have no odd/even symmetry. With capacitances normalised
// by epsilon_0 and Z by the vacuum impedance, Z C Z = inv(Cvac).
// Apply the 2x2 positive square-root identity, then evaluate dᵀ Z d for
// equal and opposite currents d = [1,-1]. The kernel reuses its scan buffer.
function asymmetric([w,t,h1,e1,h2,e2,cover,mask],gap,other) {
  const {matrix,data}=signalKernel();
  matrix(w,t,h1,1,h2,1,cover,1,gap,other);
  const [a,b,c]=data;
  matrix(w,t,h1,e1,h2,e2,cover,mask,gap,other);
  const [p,q,r]=data;
  const vac=a*c-b*b,cap=p*r-q*q;
  if(!(a>0&&p>0&&vac>0&&cap>0)) return null;
  const k=Math.sqrt(cap/vac);
  const norm=Math.sqrt((c*p-2*b*q+a*r)/vac+2*k);
  const differential=376.730313668*((a+2*b+c)/vac+k*(p+2*q+r)/cap)/norm;
  if(!(differential>0&&Number.isFinite(differential))) return null;
  return {gap,differential,asymmetric:true,coupling:-q/Math.sqrt(p*r)};
}

// Per-worker, geometry-keyed cache. Changing thickness, Dk, width or
// spacing naturally invalidates only the affected cross-sections.
export function fieldSolver() {
  const cache=new Map();
  return function calculation(stats={solves:0,cached:0}) {
    let cap;
    try {cap=signalKernel().capacitance;} catch { /* Restricted WebAssembly host. */ }
    const reserved=new Set();
    let modes=0;
    function solve(stack,i,w,gap=0,refs,other=w) {
      // Keep nominal values for timing and inspection when neither side qualifies.
      if(refs&&refs.status!=='adjacent'&&refs.status!=='missing') [stack,i]=localStack(stack,i,refs);
      if(stack.length<2) return {};
      function fallback(reason) {
        if(gap) {stats.pairReason=reason;return null;}
        return {...transmission(stack,i,w),method:'formula',fallbackReason:reason};
      }
      if(!cap) return fallback('WebAssembly unavailable');
      const unequal=gap>0&&Math.abs(w-other)>1e-6;
      if(unequal&&w>other) [w,other]=[other,w];
      const dims=geometry(stack,i,w);
      // Reflected striplines share the same field solution. Ignore arithmetic
      // noise from summing plies in opposite directions.
      const [width,t,h1,e1,h2,e2]=dims;
      const mirror=h2&&(h1>h2||h1===h2&&e1>e2);
      const shape=mirror?[width,t,h2,e2,h1,e1,0,1]:dims;
      const key=[...shape,gap,unequal?other:0].map(n=>+n.toPrecision(12)).join('/');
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
      let model;
      if(unequal) model=asymmetric(dims,gap,other);
      else {
        const even=mode(cap,dims,gap,false);
        const odd=gap&&mode(cap,dims,gap,true);
        if(even&&(!gap||odd)) model=gap?
          {gap,even,odd,differential:2*odd.z,coupling:(odd.pfPerM-even.pfPerM)/(odd.pfPerM+even.pfPerM)}:
          {...even,method:'field'};
      }
      if(!model) {
        cache.set(key,null);return fallback('Unsupported dimensions');
      }
      cache.set(key,model);
      return model;
    }
    return {solve,stats};
  };
}

function parallel(s,h) {
  if(h.gap<.001) return false;
  const {a,b}=h.neighbor;
  const cross=(s.b[0]-s.a[0])*(b[1]-a[1])-(s.b[1]-s.a[1])*(b[0]-a[0]);
  return Math.abs(cross)<.001*s.length*distance(a,b);
}

// Keep loose-name discovery stricter than analysis of a known pair.
export function matchingRuns(s,hits) {
  const runs=hits.filter(h=>Math.abs(h.neighbor.w-s.w)<=1e-6&&h.gap<=1&&parallel(s,h))
    .sort((a,b)=>a.start-b.start);
  return runs.filter((r,i)=>!(i&&r.start<runs[i-1].end-1e-6)&&
    !(runs[i+1]&&r.end>runs[i+1].start+1e-6));
}

// A return bend may present several parallel strokes. Use only the nearest
// unambiguous overlap, and require the same choice from the other trace.
function closest(s,hits) {
  const valid=hits.filter(h=>parallel(s,h));
  if(valid.length<2) return valid;
  const cuts=[...new Set(valid.flatMap(h=>[h.start,h.end]))].sort((a,b)=>a-b);
  const runs=[];
  for(let i=1;i<cuts.length;i++) {
    const start=cuts[i-1],end=cuts[i];
    let best,tied=false;
    for(const h of valid) {
      if(h.start>start||h.end<end) continue;
      if(!best||h.gap<best.gap-1e-6) {best=h;tied=false;}
      else if(Math.abs(best.gap-h.gap)<1e-6) tied=true;
    }
    if(!best||tied) continue;
    const prev=runs.at(-1);
    if(prev?.neighbor===best.neighbor&&prev.end===start) prev.end=end;
    else runs.push({...best,start,end});
  }
  return runs;
}

// Project a run from its original stroke onto a (possibly reversed) span.
function overlap(s,other,run) {
  const along=p=>((p[0]-s.a[0])*(s.b[0]-s.a[0])+(p[1]-s.a[1])*(s.b[1]-s.a[1]))/s.length;
  const a=along(lerp(other.a,other.b,run.start/other.length));
  const b=along(lerp(other.a,other.b,run.end/other.length));
  return {start:Math.max(0,Math.min(a,b)),end:Math.min(s.length,Math.max(a,b))};
}

// Choose partners on the artwork, before endpoint picks or reference
// boundaries subdivide either stroke. Both legs must select each other.
export function pairMatcher(stack,scan,reverse) {
  const candidates=new Map(),matches=new Map();
  function runs(s,search) {
    if(!candidates.has(s)) {
      // Start locally. Isolated routes can expand beyond this window.
      const h=Math.min(stack[s.i-1]?.gap||Infinity,stack[s.i].gap||Infinity);
      candidates.set(s,closest(s,search(s,Math.max(5,12*h),true)));
    }
    return candidates.get(s);
  }
  function mutual(s) {
    const result=[];
    for(const r of runs(s,scan)) {
      const m=r.neighbor;
      for(const back of runs(m,reverse)) {
        if(back.neighbor!==s) continue;
        const shared=overlap(s,m,back);
        const start=Math.max(shared.start,r.start),end=Math.min(shared.end,r.end);
        if(end-start<=1e-8) continue;
        // Reject a distant parallel coincidence across a much closer turn.
        const p=lerp(s.a,s.b,(start+end)/(2*s.length)),q=nearest(p,m.a,m.b);
        const gap=(r.gap+back.gap)/2;
        if(scan.nearer(p,s.i,s.w,gap/2)||reverse.nearer(q,m.i,m.w,gap/2)) continue;
        result.push({neighbor:m,gap,start,end});
      }
    }
    return result;
  }
  return (s,origin)=>{
    if(!matches.has(origin)) matches.set(origin,mutual(origin));
    return matches.get(origin).map(r=>({...r,...overlap(s,origin,r)}))
      .filter(r=>r.end-r.start>1e-8).sort((a,b)=>a.start-b.start);
  };
}

function height(stack,i,refs) {
  const planes=[refs.above,refs.below].filter(j=>j!=null);
  return Math.min(...planes.map(j=>dielectric(stack,i,j).gap));
}

// At wide separations the common plane between traces is immaterial.
// Use the isolated limit only if both traces have a nearby local plane.
export function pairedSections(s,runs,stack,solve,split) {
  if(!runs.length) return [s];
  const parts=[];
  let cursor=0;
  const point=d=>lerp(s.a,s.b,d/s.length);
  function append(end,pair,mate,pairRefs) {
    if(end-cursor<1e-8) return;
    const length=end-cursor,a=point(cursor),b=point(end);
    const mateRun=mate&&{a:nearest(a,mate.a,mate.b),b:nearest(b,mate.a,mate.b),w:mate.w};
    parts.push({...s,a,b,length,delay:s.delay*length/s.length,pair,mateRun,pairRefs});
    cursor=end;
  }
  for(const r of runs) {
    const m=r.neighbor,gap=Math.round(r.gap*1000)/1000;
    if(r.start-cursor>1e-8) append(r.start);
    const start=cursor,end=Math.min(s.length,r.end);
    if(end<=start) continue;
    const mate=d=>nearest(point(d),m.a,m.b);
    // Centre the reference strip on the outside edges, not the centrelines.
    const width=s.w+r.gap+m.w;
    const pitch=(s.w+m.w)/2+r.gap;
    const centre=d=>lerp(point(d),mate(d),(width-s.w)/(2*pitch));
    function coupled(lo,hi) {
      const a=centre(lo),b=centre(hi),length=distance(a,b);
      if(length<1e-8) return;
      for(const piece of split({i:s.i,w:width,a,b})) {
        const pair=solve(stack,s.i,s.w,gap,piece.refs,m.w);
        const stop=piece.b===b?hi:lo+(hi-lo)*distance(a,piece.b)/length;
        append(stop,pair,pair&&m,piece.refs);
      }
    }
    if(gap<5*height(stack,s.i,s.refs)) {coupled(start,end);continue;}
    const a=mate(start),b=mate(end),length=distance(a,b);
    for(const piece of split({i:s.i,w:m.w,a,b})) {
      const stop=piece.b===b?end:start+(end-start)*distance(a,piece.b)/length;
      if(gap<5*height(stack,s.i,piece.refs)) {coupled(cursor,stop);continue;}
      const other=solve(stack,s.i,m.w,0,piece.refs);
      if(other.method!=='field') {append(stop);continue;}
      const pair={gap,uncoupled:true,differential:s.z+other.z,mateZ:other.z};
      const refs={...s.refs,mate:piece.refs,partial:s.refs.partial||piece.refs.partial};
      append(stop,pair,m,refs);
    }
  }
  append(s.length);
  return parts;
}
