import {referenceLookup,referenceCandidate} from './signal-reference.js';
import {items} from './inspection.js';
import {contours,segments,distance} from './measure.js';
import {materialInverted} from './materials.js';
import {fieldSolver,pairMatcher,pairedSections} from './signal-field.js';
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
        const length=distance(a,b);
        if(length<.000005) continue;
        const bounds=[Math.min(a[0],b[0])-h,Math.min(a[1],b[1])-h,Math.max(a[0],b[0])+h,Math.max(a[1],b[1])+h];
        net(name).segments.push({a,b,w,i,bounds,length});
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
    const split=references(stack);
    // Reserve modes in board order, even for branches outside the chosen
    // route. Each channel has its own budget but shares the geometry cache.
    function measure(net,route,n,other,field) {
      const spans=net.spans.slice();
      for(const s of route.path||[]) spans[s.edge]=s;
      const measured=spans.map(s=>measureSections(split(s,n,other),stack,field));
      return {measured,path:route.path?.flatMap(s=>measured[s.edge])};
    }
    const {measured,path}=measure(selected,chosen,name,mate,solve);
    const timing=path?pathTiming(path):{delay:null};
    const out={ends:selected.ends,ids,assumed:selected.assumed,stats,mate:mate??null,pairSource:source,group:[],
      net:dimensions(measured.flat()),pathError:chosen.error,pathCount:0,...timing};
    // Only paired impedance needs a neighbourhood search. Index the inferred
    // mate on demand, and leave unrelated nets out of the WebAssembly batches.
    let match;
    function inspect(s,origin) {
      if(!partner?.segments.length||!s.w||s.method!=='field') return [s];
      if(!match) {
        const own=nets.get(name);
        partner.scan??=parallelRuns(partner.segments);
        own.scan??=parallelRuns(own.segments);
        match=pairMatcher(stack,partner.scan,own.scan);
      }
      return pairedSections(s,match(s,origin),stack,solve,p=>split(p,name,mate));
    }
    // Keep the selected path first, including any pair splits, so the
    // board overlay can dim the remaining branches.
    const parts=measured.map((row,i)=>row.flatMap(s=>inspect(s,selected.origins[i]))),sections=[];
    for(const s of chosen.path||[]) {
      for(const piece of parts[s.edge]) sections.push(piece);
      parts[s.edge]=null;
    }
    out.pathCount=sections.length;
    for(const pieces of parts) if(pieces) for(const piece of pieces) sections.push(piece);
    // Include unmatched bends and branches of the mate in grey.
    if(partner?.segments.length) out.matePath=graph(mate,pair(mate)).spans;
    out.sections=sections;
    // Return only centrelines for the skew overlay. Bound the preview cost
    // independently of the length of the paths used for timing.
    let points=0;
    for(const n of group) {
      const net=n===name?selected:graph(n,pair(n));
      const r=n===name?chosen:net?.route(pair(n)?.map(endpointId))??{error:'No path'};
      if(r.error) {out.group.push({name:n,error:r.error});continue;}
      const other=resolve(n,partners)?.mate;
      const channel=n===name?path:measure(net,r,n,other,calculate(stats).solve).path;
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
