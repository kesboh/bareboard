import {signalBytes} from './signals-wasm.js';
import {SpatialIndex} from './spatial.js';
import {distance,nearest} from './measure.js';
import {boundsOf} from './inspection.js';

let kernel;
export function signalKernel() {
  if(kernel) return kernel;
  const bytes=Uint8Array.from(atob(signalBytes),c=>c.charCodeAt(0));
  const api=new WebAssembly.Instance(new WebAssembly.Module(bytes)).exports;
  return kernel={capacitance:api.capacitance,matrix:api.capacitance_matrix,screen:api.screen,data:new Float64Array(api.memory.buffer,api.buffer(),512*5)};
}

export function parallelRuns(segments) {
  const index=new SpatialIndex(segments,boundsOf(segments),true,r=>r.bounds);
  const {screen,data}=signalKernel();
  const layers=new Set(segments.map(s=>s.i));
  function nearby(s,limit) {
    const [x,y]=s.a,[u,v]=s.b;
    const d=limit+s.w/2;
    const box=[Math.min(x,u)-d,Math.min(y,v)-d,Math.max(x,u)+d,Math.max(y,v)+d];
    return (index.query(box)?.map(i=>segments[i])??segments).filter(other=>other.i===s.i);
  }
  function scan(s,limit,expand=false) {
    if(!layers.has(s.i)) return [];
    const [x,y]=s.a,[u,v]=s.b;
    let rows=nearby(s,limit);
    // For isolated routes expand the search until we reach the other leg.
    while(expand&&!rows.length&&limit>0&&Number.isFinite(limit)) {
      limit*=2;
      rows=nearby(s,limit);
    }
    const hits=[];
    for(let j=0;j<rows.length;j+=512) {
      const count=Math.min(rows.length-j,512);
      for(let k=0;k<count;k++) {
        const {a,b,w}=rows[j+k];
        data.set([a[0],a[1],b[0],b[1],w],k*5);
      }
      screen(count,x,y,(u-x)/s.length,(v-y)/s.length,s.length,s.w,limit);
      for(let k=0;k<count;k++) {
        const i=k*5,end=data[i+1];
        if(!end) continue;
        hits.push({start:data[i],end,gap:data[i+2],neighbor:rows[j+k]});
      }
    }
    return hits;
  }
  scan.nearer=(p,i,w,gap)=>nearby({a:p,b:p,i,w},gap)
    .some(m=>distance(p,nearest(p,m.a,m.b))<(w+m.w)/2+gap);
  return scan;
}
