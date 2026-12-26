import {items} from './inspection.js';
import {contours,segments,distance} from './measure.js';
import {materialInverted} from './materials.js';
import {fieldSolver,pairedSections} from './signal-field.js';
import {signalLayers,pairName} from './signal-stack.js';
import {position,pathGraph,measurePath} from './signal-path.js';
import {referenceGaps,referenceProbe,parallelRuns} from './signal-screen.js';

// Worker-local index. No graph, spatial index or polygon conversion on import.
// Only the selected path receives the more expensive reference and coupling scans.
export function signalIndex({layers,profile},progress=()=>{}) {
  const copper=signalLayers(layers),nets=new Map(),holes=new Map();
  function net(name) {
    if(!nets.has(name)) nets.set(name,{segments:[],pads:[]});
    return nets.get(name);
  }
  const planes=copper.map((l,i)=>{
    progress('Indexing '+l.name);
    const records=[],lines=[],inverse=materialInverted(l);
    for(const r of items(l)) {
      records.push(r);
      const {f,info:{net:name}}=r;
      if(inverse||r.clear) continue;
      if(name&&f.type==='flash'&&r.info.component&&r.info.pin) net(name).pads.push({i,r});
      if(f.type!=='stroke'||f.ap||f.approximateWidth||!(f.w>0)||!name) continue;
      const w=f.w*r.scale,h=w/2;
      for(const [a,b] of segments(contours(r,.002).paths)) {
        if(distance(a,b)<.000005) continue;
        const bounds=[Math.min(a[0],b[0])-h,Math.min(a[1],b[1])-h,Math.max(a[0],b[0])+h,Math.max(a[1],b[1])+h];
        const entry={a,b,w,i,name,bounds};
        lines.push(entry);net(name).segments.push(entry);
      }
    }
    return {records,lines};
  });
  for(const l of layers) if(l.kind==='Drill'&&l.context!=='MISC'&&l.subtype!=='BACKDRILL') for(const r of items(l)) {
    if(r.clear||r.f.type!=='flash'||r.info.plating==='Non-plated'||
       !(r.info.plating==='Plated'||r.f.via||r.f.microvia)) continue;
    const k=position(r.centre);
    if(!holes.has(k)) holes.set(k,[]);
    holes.get(k).push(r);
  }
  const names=[...nets.keys()].filter(name=>nets.get(name).segments.length);
  const graphs=new Map(),calculate=fieldSolver();
  function graph(name) {
    if(!graphs.has(name)) {
      const entry=nets.get(name);
      if(!entry?.segments.length) return;
      if(graphs.size>=64) graphs.delete(graphs.keys().next().value);
      graphs.set(name,pathGraph(entry,copper,holes));
    }
    return graphs.get(name);
  }
  return ({name,stack,group=[],paths={},limit=.5})=>{
    if(!name) return {names};
    const selected=graph(name);
    if(!selected) return {error:'No named trace strokes on this net.'};
    const {solve,stats}=calculate();
    const mate=nets.has(pairName(name))?pairName(name):null;
    const measure=n=>measurePath(graph(n)?.route(Object.hasOwn(paths,n)?paths[n]:undefined)??{error:'No path'},stack,solve);
    const out={ends:selected.ends,...measure(name),stats,mate,group:[],hits:[],gaps:[]};
    // Return only centrelines for the skew overlay. Bound the preview cost
    // independently of the length of the paths used for timing.
    let points=0;
    for(const n of group) {
      const summary=n===name?out:measure(n);
      const fallback=summary.sections?.some(s=>s.method==='formula')||false;
      const item={name:n,error:summary.error,length:summary.length,delay:summary.delay,vias:summary.vias,fallback};
      if(summary.sections?.length&&summary.delay!=null) {
        points+=summary.sections.length+1;
        if(points<=8192) item.path=[summary.sections[0].a,...summary.sections.map(s=>s.b)];
      }
      out.group.push(item);
    }
    if(points>8192) for(const g of out.group) delete g.path;
    if(out.error) return out;
    progress('Checking nearby copper…');
    const hits=new Map(),sections=[];
    for(const s of out.sections) {
      if(!s.w) {sections.push(s);continue;}
      const plane=planes[s.i];
      const refs=s.i>0&&s.i<copper.length-1?[s.i-1,s.i+1]:[stack[s.i].reference];
      for(const ref of refs) if(ref>=0) {
        const p=planes[ref];
        const probe=p.probe??=referenceProbe(copper[ref],p.records,profile);
        for(const gap of referenceGaps(s,probe)) out.gaps.push({...gap,w:s.w,ref,i:s.i});
      }
      let neighbors=[];
      if((limit>0||mate)&&!out.unavailable) {
        try {plane.scan??=parallelRuns(plane.lines);}
        catch {out.unavailable=true;}
        if(plane.scan) neighbors=plane.scan(s,name,Math.max(limit,mate?1:0));
        for(const hit of neighbors) {
          if(!limit||hit.gap>limit) continue;
          const prev=hits.get(hit.name);
          if(!prev||prev.length<hit.length) hits.set(hit.name,hit);
        }
      }
      if(mate&&s.method==='field') {
        for(const part of pairedSections(s,neighbors,mate,stack,solve)) sections.push(part);
      } else sections.push(s);
    }
    if(mate&&sections.some(s=>s.pair)) {
      // Keep the unmatched bends and via transitions visible in grey.
      out.matePath=graph(mate)?.route(Object.hasOwn(paths,mate)?paths[mate]:undefined).path;
    }
    out.sections=sections;
    out.hits=[...hits.values()].sort((a,b)=>b.length-a.length);
    return out;
  };
}
