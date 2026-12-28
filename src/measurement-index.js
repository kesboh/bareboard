import {measurementBytes} from './measurements-wasm.js';
import {plotScale} from './plots.js';
import {distance} from './measure.js';

let loading;
export function measurementIndex() {
  return loading??=WebAssembly.instantiate(Uint8Array.from(atob(measurementBytes),c=>c.charCodeAt(0)))
    .then(({instance})=>edgeIndex(instance.exports));
}

function edgeIndex(wasm) {
  function build(groups,outline=false) {
    let length=0;
    for(const paths of groups) for(const path of paths) length+=2+path.length*2;
    const ptr=wasm.prepare(length);
    const data=new Float64Array(wasm.memory.buffer,ptr,length);
    let i=0;
    for(let group=0;group<groups.length;group++) for(const path of groups[group]) {
      data[i++]=group;
      data[i++]=path.length;
      for(const p of path) {data[i++]=p.X/plotScale;data[i++]=p.Y/plotScale;}
    }
    wasm.build(outline);
  }
  // Recompute the reported value with the same rounding as the JS path.
  function query(mode,x=0,y=0) {
    const ptr=wasm.query(mode,x,y);
    const [a,b,c,d]=new Float64Array(wasm.memory.buffer,ptr,4);
    if(!Number.isFinite(a)) return {value:Infinity};
    const pair=[[a,b],[c,d]];
    return {value:distance(...pair),pair,bounds:[Math.min(a,c),Math.min(b,d),Math.max(a,c),Math.max(b,d)]};
  }
  return {build,gap:()=>query(0),edge:()=>query(1),nearest:([x,y])=>query(2,x,y)};
}
