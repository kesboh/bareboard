import {referenceLookup,referenceCandidate} from './signal-reference.js';
import {items} from './inspection.js';
import {contours,segments,distance} from './measure.js';
import {materialInverted} from './materials.js';
import {fieldSolver,pairedSections} from './signal-field.js';
import {signalLayers} from './signal-stack.js';
import {pairIndex} from './signal-pairs.js';
import {position,endpointId,pathGraph,measureSections,dimensions,pathTiming} from './signal-path.js';
import {parallelRuns} from './signal-screen.js';

// Worker-local index. No graph, spatial index or polygon conversion on import.
export function signalIndex({layers,netPairs,profile},progress=()=>{}) {
  const copper=signalLayers(layers),nets=new Map(),holes=new Map();
  const candidates=copper.map(()=>[]);
  function net(name) {
    if(!nets.has(name)) nets.set(name,{segments:[],pads:[]});
    return nets.get(name);
  }
  for(const [i,l] of copper.entries()) {
    progress('Indexing '+l.name);
    const inverse=materialInverted(l);
    for(const r of items(l)) {
      const candidate=referenceCandidate(r,inverse);
      if(candidate) candidates[i].push(candidate);
      if(inverse||r.clear) continue;
      const {f,info:{net:name}}=r;
      if(name&&f.type==='flash'&&r.info.component&&r.info.pin) net(name).pads.push({i,r});
      if(f.type!=='stroke'||f.ap||f.approximateWidth||!(f.w>0)||!name) continue;
      const w=f.w*r.scale,h=w/2;
      for(const [a,b] of segments(contours(r,.002).paths)) {
        if(distance(a,b)<.000005) continue;
        const bounds=[Math.min(a[0],b[0])-h,Math.min(a[1],b[1])-h,Math.max(a[0],b[0])+h,Math.max(a[1],b[1])+h];
        net(name).segments.push({a,b,w,i,bounds});
      }
    }
  }
  for(const l of layers) if(l.kind==='Drill'&&l.context!=='MISC'&&l.subtype!=='BACKDRILL') for(const r of items(l)) {
    if(r.clear||r.f.type!=='flash'||r.info.plating==='Non-plated'||
       !(r.info.plating==='Plated'||r.f.via||r.f.microvia)) continue;
    const k=position(r.centre);
    if(!holes.has(k)) holes.set(k,[]);
    holes.get(k).push(r);
  }
  const names=[...nets.keys()].filter(name=>nets.get(name).segments.length);
  const resolve=pairIndex(names,nets,netPairs);
  const references=referenceLookup(copper,layers,profile,candidates);
  const graphs=new Map(),calculate=fieldSolver();
  function graph(name,pair) {
    const picks=pair?.filter(e=>typeof e!=='string');
    const signature=picks?.map(endpointId).sort().join('|')||'';
    if(graphs.get(name)?.signature!==signature) {
      const entry=nets.get(name);
      if(!entry?.segments.length) return;
      if(!graphs.has(name)&&graphs.size>=64) graphs.delete(graphs.keys().next().value);
      graphs.set(name,{signature,...pathGraph(entry,copper,holes,picks)});
    }
    return graphs.get(name);
  }
  return ({name,stack,group=[],paths={},partners,includeMates=false})=>{
    if(!name) return {names};
    const pair=n=>Object.hasOwn(paths,n)?paths[n]:undefined;
    const selected=graph(name,pair(name));
    if(!selected) return {error:'No named trace strokes on this net.'};
    const {solve,stats}=calculate();
    const {mate,source}=resolve(name,partners)||{},partner=nets.get(mate);
    // Include both halves of every suggested lane even when the naming
    // patterns differ. Never re-add a channel to a user-edited group.
    if(includeMates) {
      const suggested=new Set(group);
      for(const n of group) {
        const other=resolve(n,partners)?.mate;
        if(other) suggested.add(other);
      }
      group=suggested.size<=128?[...suggested]:mate?[name,mate]:[name];
    }
    const ids=pair(name)?.map(endpointId);
    const chosen=selected.route(ids);
    // Solve in board order so changing endpoints cannot change which cross-
    // sections reach the solver budget. Orient path edges from start to end.
    const spans=selected.spans.slice();
    for(const s of chosen.path||[]) spans[s.edge]=s;
    const split=references(stack);
    const measured=spans.map(s=>measureSections(split(s,name,mate),stack,solve));
    const path=chosen.path?.flatMap(s=>measured[s.edge]);
    const timing=path?pathTiming(path):{delay:null};
    const out={ends:selected.ends,ids,assumed:selected.assumed,stats,mate:mate??null,pairSource:source,group:[],
      net:dimensions(measured.flat()),pathError:chosen.error,pathCount:0,...timing};
    // Only paired impedance needs a neighbourhood search. Index the inferred
    // mate on demand, and leave unrelated nets out of the WebAssembly batches.
    function inspect(s) {
      if(!partner?.segments.length||!s.w||s.method!=='field') return [s];
      partner.scan??=parallelRuns(partner.segments);
      return pairedSections(s,partner.scan(s,1),stack,solve,p=>split(p,name,mate));
    }
    // Keep the selected path first, including any pair splits, so the
    // board overlay can dim the remaining branches.
    const parts=measured.map(row=>row.flatMap(inspect)),sections=[];
    for(const s of chosen.path||[]) {
      for(const piece of parts[s.edge]) sections.push(piece);
      parts[s.edge]=null;
    }
    out.pathCount=sections.length;
    for(const pieces of parts) if(pieces) for(const piece of pieces) sections.push(piece);
    // Include unmatched bends and branches of the mate in grey.
    if(mate&&sections.some(s=>s.pair)) out.matePath=graph(mate,pair(mate)).spans;
    out.sections=sections;
    // Return only centrelines for the skew overlay. Bound the preview cost
    // independently of the length of the paths used for timing.
    let points=0;
    for(const n of group) {
      const r=n===name?chosen:graph(n,pair(n))?.route(pair(n)?.map(endpointId))??{error:'No path'};
      if(r.error) {out.group.push({name:n,error:r.error});continue;}
      const other=resolve(n,partners)?.mate;
      const channel=n===name?path:measureSections(r.path.flatMap(s=>split(s,n,other)),stack,solve);
      const {length,delay,vias}=n===name?timing:pathTiming(channel);
      const item={name:n,length,delay,vias,fallback:channel.some(s=>s.method==='formula')};
      item.nominal=channel.some(s=>s.refs?.status==='missing');
      if(other&&group.includes(other)) item.mate=other;
      if(delay!=null) {
        points+=channel.length+1;
        if(points<=8192) item.path=[channel[0].a,...channel.map(s=>s.b)];
      }
      out.group.push(item);
    }
    if(points>8192) for(const g of out.group) delete g.path;
    return out;
  };
}
