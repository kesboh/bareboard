import {signalBytes} from './signals-wasm.js';
import {SpatialIndex} from './spatial.js';
import {boundsOf} from './inspection.js';
import {materialInverted} from './materials.js';
import {insidePlot,shapePaths,profilePaths} from './plots.js';
import {lerp} from './measure.js';

function lookup(rows) {
  const idx=rows.length&&new SpatialIndex(rows,boundsOf(rows),true,r=>r.bounds);
  return box=>idx?idx.query(box)?.map(i=>rows[i])??rows:[];
}

// Resolve only features under each probe, in reverse paint order. A clear
// opening wins over the underlying pour unless a later draw restores it.
export function referenceProbe(layer,records,profile) {
  const near=lookup(records),inverse=materialInverted(layer);
  const mask=layer.layerProfile||profile;
  const outline=mask&&profilePaths(mask);
  return p=>{
    const [x,y]=p;
    if(outline&&!insidePlot(p,outline)) return false;
    const rows=near([x,y,x,y]);
    for(let i=rows.length-1;i>=0;i--) {
      const r=rows[i];
      if(insidePlot(p,r.shapes??=shapePaths(r,{rawRegion:true}))) return r.clear===inverse;
    }
    return inverse&&!!outline;
  };
}

export function referenceGaps(s,probe) {
  const count=Math.max(1,Math.min(4096,Math.ceil(s.length/.1)));
  const gaps=[];
  let start;
  for(let j=0;j<=count;j++) {
    const missing=j<count&&!probe(lerp(s.a,s.b,(j+.5)/count));
    if(missing) start??=j;
    else if(start!==undefined) {
      gaps.push({a:lerp(s.a,s.b,start/count),b:lerp(s.a,s.b,j/count),length:(j-start)*s.length/count});
      start=undefined;
    }
  }
  return gaps;
}

let kernel;
export function signalKernel() {
  if(kernel) return kernel;
  const bytes=Uint8Array.from(atob(signalBytes),c=>c.charCodeAt(0));
  const api=new WebAssembly.Instance(new WebAssembly.Module(bytes)).exports;
  return kernel={capacitance:api.capacitance,screen:api.screen,data:new Float64Array(api.memory.buffer,api.buffer(),512*5)};
}

export function parallelRuns(segments) {
  const near=lookup(segments);
  const {screen,data}=signalKernel();
  return (s,name,limit)=>{
    const [x,y]=s.a,[u,v]=s.b;
    const d=limit+s.w/2;
    const rows=near([Math.min(x,u)-d,Math.min(y,v)-d,Math.max(x,u)+d,Math.max(y,v)+d])
      .filter(other=>other.name&&other.name!==name);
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
        const start=data[i],other=rows[j+k];
        hits.push({start,end,name:other.name,gap:data[i+2],length:end-start,i:s.i,
          a:lerp(s.a,s.b,start/s.length),b:lerp(s.a,s.b,end/s.length),w:s.w,
          neighbor:{a:other.a,b:other.b,w:other.w}});
      }
    }
    return hits;
  };
}
