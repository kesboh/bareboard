import {powerBytes} from './power-wasm.js';
import {powerMesh} from './power-mesh.js';
import {signalLayers} from './signal-stack.js';
import {connectivityIndex} from './analysis.js';

let kernel;
function solver() {
  if(kernel) return kernel;
  if(typeof WebAssembly==='undefined') throw Error('Power analysis requires WebAssembly.');
  const bytes=Uint8Array.from(atob(powerBytes),c=>c.charCodeAt(0));
  return kernel=new WebAssembly.Instance(new WebAssembly.Module(bytes)).exports;
}

// Eliminate ideal voltage contacts exactly. A finite source impedance is
// a shunt to its internal EMF. Unknowns are drops in supply magnitude.
function system(mesh,shunt,rhs,fixed,conductance) {
  const {active,branches}=mesh,n=active.length,api=solver();
  let m=0;
  for(const {u,v} of branches) if(active[u]&&!fixed.has(u)&&!fixed.has(v)) m++;
  const ptr=api.network(n,m);
  const data=new Float64Array(api.memory.buffer,ptr,2*n+3*m);
  for(let i=0;i<n;i++) {
    if(!active[i]||fixed.has(i)) {
      shunt[i]=1;rhs[i]=fixed.get(i)??0;
    }
  }
  let j=2*n;
  for(const e of branches) {
    const {u,v}=e;
    if(!active[u]) continue;
    const g=conductance(e);
    if(fixed.has(u)||fixed.has(v)) {
      if(fixed.has(u)&&fixed.has(v)) continue;
      const a=fixed.has(u)?v:u;
      shunt[a]+=g;
      rhs[a]+=g*fixed.get(a===u?v:u);
    } else {
      data[j++]=u;data[j++]=v;data[j++]=g;
    }
  }
  data.set(shunt);
  if(!api.factor(n)) throw Error('Singular power network. Check contact geometry.');
  return (b=rhs,tolerance=1e-9)=>{
    // Rust scratch allocations may grow memory and invalidate previous views.
    new Float64Array(api.memory.buffer,ptr+8*n,n).set(b);
    if(api.solve(tolerance)<0) throw Error('DC solve did not converge. Check source values and copper geometry.');
    return new Float64Array(api.memory.buffer,ptr+8*n,n).slice();
  };
}

const rho20=1.724e-5; // Ω mm
function electrical(mesh,query,temp) {
  const {sources,loads,ambient}=query;
  const {active,branches,pins}=mesh,n=active.length;
  // Mirror a negative rail for the solve. Loss, sag and resistance are
  // polarity independent. Restore signs for potentials and conventional current.
  const polarity=Math.sign(sources[0].voltage);
  const magnitude=Math.max(...sources.map(s=>Math.abs(s.voltage)));
  const reference=polarity*magnitude;
  const fixed=new Map(),shunt=new Float64Array(n),rhs=new Float64Array(n);
  sources.forEach(({voltage,resistance},j)=>{
    const p=pins[j];
    const offset=magnitude-Math.abs(voltage);
    if(!resistance) fixed.set(p,offset);
    else {
      shunt[p]=1/resistance;
      rhs[p]=offset/resistance;
    }
  });
  let k=sources.length;
  const ports=loads.map(load=>{
    const contacts=pins.slice(k,k+load.pins.length);
    k+=load.pins.length;
    for(const p of contacts) rhs[p]+=load.current/contacts.length;
    return contacts;
  });
  const current=loads.reduce((sum,l)=>sum+l.current,0);
  const solve=system(mesh,shunt,rhs,fixed,e=>{
    const t=ambient+(temp[e.u]+temp[e.v])/2;
    e.g=e.shape/(rho20*(1+.00393*(t-20)));
    return e.g;
  });
  const drop=solve(rhs,current*1e-8);
  const injection=new Float64Array(n),heat=new Float64Array(n);
  let loss=0,worst=0;
  for(const e of branches) {
    if(!active[e.u]) continue;
    const dv=polarity*(drop[e.v]-drop[e.u]);
    e.amps=dv*e.g;e.watts=dv*e.amps;
    injection[e.u]+=e.amps;injection[e.v]-=e.amps;
    heat[e.u]+=e.watts/2;heat[e.v]+=e.watts/2;
    loss+=e.watts;
  }
  for(const d of drop) worst=Math.max(worst,d);
  const supply=sources.map((s,j)=>({amps:injection[pins[j]],voltage:reference-polarity*drop[pins[j]]}));
  if(Math.abs(supply.reduce((sum,s)=>sum+s.amps,0)-polarity*current)>current*1e-4) throw Error('Current balance check failed. Check source impedances.');
  return {loss,worst,reference,polarity,drop,heat,current,supply,solve,ports,injection};
}

function thermal(mesh,heat,cooling) {
  // Steady conduction along copper and via barrels (400 W/m K). A uniform
  // area sink approximates heat transfer from each foil to its surroundings.
  const sink=new Float64Array(heat.length);
  for(const c of mesh.cells) sink[c.node]+=cooling*1e-6*c.w*c.w;
  return system(mesh,sink,heat,new Map(),e=>.4*e.shape)(heat,1e-11);
}

function operatingPoint(mesh,query,progress) {
  let temp=new Float64Array(mesh.active.length);
  for(let iter=0;iter<12;iter++) {
    progress(iter?'Updating copper temperature · '+iter:'Solving DC network…');
    const dc=electrical(mesh,query,temp);
    if(!query.thermal) return {...dc,temp};
    const next=thermal(mesh,dc.heat,query.cooling);
    let error=0;
    for(let i=0;i<temp.length;i++) {
      if(next[i]+query.ambient>300) throw Error('Thermal estimate exceeds 300 °C. Check loads and cooling or disable thermal analysis.');
      error=Math.max(error,Math.abs(next[i]-temp[i]));
    }
    // Restore the electrical factor for incremental resistance calculations.
    if(error<.02) return {...electrical(mesh,query,next),temp:next};
    temp=next;
  }
  throw Error('Thermal feedback did not settle. Check cooling and load currents.');
}

// Find a section near the midpoint of S1 and L1. A cut through a
// collapsed pad or via contact would miss its internal currents.
function crossSection(query,mesh) {
  const a=query.sources[0].pins[0],b=query.loads[0].pins[0];
  const axis=Math.abs(a.x-b.x)>=Math.abs(a.y-b.y)?'x':'y';
  const middle=(a[axis]+b[axis])/2,sign=Math.sign(b[axis]-a[axis]);
  const contacts=[...query.sources,...query.loads].flatMap(r=>r.pins).concat(mesh.vias);
  for(const fraction of [0,.1,-.1,.2,-.2,.3,-.3]) {
    const at=middle+(a[axis]-b[axis])*fraction;
    if(contacts.every(p=>Math.abs(p[axis]-at)>Math.max(p.radius||0,(p.diameter||p.opening||0)/2)+2*mesh.h))
      return {axis,at,sign};
  }
}

function results(mesh,query,dc,warnings) {
  const {active,cells,branches,pins,h}=mesh;
  const {temp,loss,reference,polarity,drop,worst,supply,current,ports,solve}=dc;
  const loads=ports.map((contacts,j)=>{
    const volts=contacts.map(p=>reference-polarity*drop[p]);
    // Drive this port alone with a unit current and set all source EMFs
    // to zero. The average response is the incremental driving resistance.
    let resistance;
    if(ports.length===1&&query.sources.every(s=>s.voltage===reference)) {
      resistance=contacts.reduce((sum,p)=>sum+drop[p],0)/contacts.length/current;
    } else {
      const rhs=new Float64Array(active.length);
      for(const p of contacts) rhs[p]=1/contacts.length;
      const test=solve(rhs);
      resistance=contacts.reduce((sum,p)=>sum+test[p],0)/contacts.length;
    }
    const voltage=polarity>0?Math.min(...volts):Math.max(...volts);
    return {volts,resistance,voltage,current:query.loads[j].current};
  });
  if(worst>=Math.abs(reference)) warnings.push('The constant-current model predicts zero voltage or reversed supply polarity.');
  if(supply.some(s=>polarity*s.amps< -1e-6)) warnings.push('A source is being backfed. Verify reverse-current behaviour.');
  const section=crossSection(query,mesh);
  const layers=query.stack.map(({name})=>({name,incoming:0,crossing:0,loss:0}));
  const vias=[];
  const flux=new Float64Array(cells.length*3);
  let viaLoss=0;
  for(const e of branches) {
    if(!active[e.u]) continue;
    const {a,b,amps,watts,via}=e;
    if(via) {
      vias.push({...via,amps,loss:watts,drop:(drop[e.u]+drop[e.v])/2,rise:(temp[e.u]+temp[e.v])/2});
      viaLoss+=watts;
      layers[amps>0?via.to:via.from].incoming+=Math.abs(amps);
    } else {
      const layer=layers[cells[a].i];
      layer.loss+=watts;
      if(section) {
        const {axis,at,sign}=section;
        const direction=Number(cells[b][axis]>=at)-Number(cells[a][axis]>=at);
        layer.crossing+=sign*direction*amps;
      }
      // Integrate current times branch displacement over each cell.
      const span=cells[a].w+cells[b].w;
      for(const id of [a,b]) {
        flux[3*id]+=amps*(cells[b].x-cells[a].x)/span;
        flux[3*id+1]+=amps*(cells[b].y-cells[a].y)/span;
        flux[3*id+2]+=watts*cells[id].w/span;
      }
    }
  }
  // Packed world-space samples for all maps. No solve on overlay changes.
  const field=new Float64Array(10*cells.length);
  let offset=0,rise=0;
  // On a negative rail conventional current enters the foil at load pins.
  const terminals=new Set(pins);
  for(const [id,c] of cells.entries()) {
    const {node,x,y,w,i}=c;
    if(!active[node]) continue;
    if(terminals.delete(node)) layers[i].incoming+=Math.max(0,dc.injection[node]);
    rise=Math.max(rise,temp[node]);
    const dx=flux[3*id]/w,dy=flux[3*id+1]/w,flow=Math.hypot(dx,dy);
    field.set([x,y,w,i,dx,dy,flow,flow/query.stack[i].thickness,drop[node],flux[3*id+2]/(w*w)],offset);
    offset+=10;
  }
  const temperatures=query.thermal?Float64Array.from(cells.filter(c=>active[c.node]),c=>temp[c.node]):null;
  return {field:field.subarray(0,offset),temperatures,loss,viaLoss,worst,reference,supply,current,loads,
    layers,section,vias,rise,h,warnings};
}

export function powerIndex(data,progress=()=>{}) {
  const copper=signalLayers(data.layers);
  const index=connectivityIndex(data,progress);
  let cached;
  return query=>{
    const {sources,loads,stack,ambient,plating,cooling}=query;
    if(!sources.length||!loads.length||sources.some(s=>s.pins.length!==1||!Number.isFinite(s.voltage)||!s.voltage||!(s.resistance>=0))||
      loads.some(l=>!l.pins.length||!(l.current>0))||!(ambient>=-100&&ambient<=200)||!(plating>0)||!(cooling>0)||
      stack.length!==copper.length||stack.some(l=>!(l.thickness>0))) throw Error('Check power inputs and stackup.');
    if(sources.some(s=>Math.sign(s.voltage)!==Math.sign(sources[0].voltage)))
      throw Error('All sources on this net must have the same polarity.');
    const key=JSON.stringify([sources.map(s=>s.pins),loads.map(l=>l.pins),stack,plating]);
    if(key!==cached?.key) {
      progress('Meshing connected copper…');
      const warnings=[];
      if(data.copperCount&&data.copperCount!==stack.length) warnings.push('Copper layer count differs from the stackup. Check layer assignments.');
      const mesh=powerMesh(index,copper,query,warnings);
      cached={key,mesh,warnings};
    }
    const dc=operatingPoint(cached.mesh,query,progress);
    return results(cached.mesh,query,dc,[...cached.warnings]);
  };
}
