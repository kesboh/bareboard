import {featureBounds,overlaps,compareCopperLayers} from './model.js';
import {holeDimensions,drillReachesCopper,placedFlash} from './board-details.js';
import {items} from './inspection.js';
import {distance,minimumPair} from './measure.js';
import {materialInverted} from './materials.js';
import {asRegion,combine,islands,offset,plot,profilePaths,sectionIntervals,insidePlot,translate,shapePaths} from './plots.js';

const copperOf=layers=>layers.filter(l=>l.kind==='Copper'&&l.context!=='MISC').sort(compareCopperLayers);
const expand=([a,b,c,d],n)=>[a-n,b-n,c+n,d+n];
const key=p=>p.map(v=>v.toFixed(3)).join('/');
function drills(layers) {
  const holes=[];
  for(const l of layers) if(l.kind==='Drill'&&l.context!=='MISC') for(const r of items(l)) {
    if(r.clear) continue;
    const {finished,nominal,tool}=holeDimensions(r.f,l,r.scale);
    const diameter=finished||nominal||tool;
    if(diameter) holes.push({...r,diameter});
  }
  return holes;
}

export function connectivity({layers,profile},progress=()=>{}) {
  const copper=copperOf(layers),all=[],named=[];
  if(!copper.length) throw Error('No copper layers assigned.');
  const holes=drills(layers);
  const openings=new Map(holes.map(h=>[h,shapePaths(h)]));
  for(const l of layers) if(l.kind==='Netlist') for(const r of items(l)) if(r.info.net) named.push(r);
  const root=i=>{while(all[i].parent!==i) {all[i].parent=all[all[i].parent].parent;i=all[i].parent;}return i;};
  const links=new Map();
  for(const layer of copper) {
    progress('Tracing '+layer.name);
    if(materialInverted(layer)&&!profile&&!layer.layerProfile) throw Error('A negative plane needs a closed profile.');
    const through=holes.filter(h=>drillReachesCopper(h.layer,layer,copper));
    const copperPaths=plot(layer,profile);
    const pieces=islands(through.length?combine(copperPaths,through.flatMap(h=>openings.get(h)),'Difference'):copperPaths).map(paths=>{
      const f=asRegion(paths),bounds=featureBounds(f),i=all.length;
      all.push({f,layer:layer.name,source:layer.index,parent:i,nets:new Set()});
      return {i,paths,bounds};
    });
    const probes=[...named,...through.filter(h=>h.f.type==='flash'&&h.info.plating!=='Non-plated'&&
      (h.info.plating==='Plated'||h.f.via||h.f.microvia)&&h.layer.subtype!=='BACKDRILL')];
    for(const r of items(layer)) if(!r.clear&&r.info.net&&r.f.type==='flash') probes.push(r);
    for(const r of probes) {
      const p=r.centre,d=(r.diameter||r.f.holeDiameter||r.f.ap?.hole||0)/2+.003;
      for(const piece of pieces) {
        if(!overlaps(piece.bounds,[p[0]-d,p[1]-d,p[0]+d,p[1]+d])) continue;
        if(!insidePlot(p,piece.paths)&&(d<=.003||![[d,0],[-d,0],[0,d],[0,-d]].some(([x,y])=>insidePlot([p[0]+x,p[1]+y],piece.paths)))) continue;
        if(r.info.net) all[piece.i].nets.add(r.info.net);
        if(!r.diameter) continue;
        if(links.has(r)) all[root(piece.i)].parent=root(links.get(r));
        else links.set(r,piece.i);
      }
    }
  }
  const groups=new Map();
  for(let i=0;i<all.length;i++) {
    const id=root(i),part=all[i];
    if(!groups.has(id)) groups.set(id,{features:[],sources:[],names:new Set(),layers:new Set()});
    const g=groups.get(id);
    g.features.push(part.f);g.sources.push(part.source);g.layers.add(part.layer);
    for(const name of part.nets) g.names.add(name);
  }
  return [...groups.values()].map((g,i)=>({name:'Island '+(i+1),nets:[...g.names],layers:[...g.layers],features:g.features,sources:g.sources}));
}

export const rules={trace:.1,drill:.2,ring:.1,edge:.25,mask:.1,spacing:.2};
// One integer polygon unit also covers decimal roundoff during unit conversion.
const below=(value,limit)=>limit>0&&value<limit-.00001;
export function checkBoard({layers,profile,limits=rules,declared},progress=()=>{}) {
  const copper=copperOf(layers),holes=drills(layers),findings=[],notes=new Set();
  let total=0;
  const counts={};
  const add=(name,layer,bounds,value,estimate=false)=>{
    total++;
    counts[name]=(counts[name]||0)+1;
    if(counts[name]<=1000) findings.push({name,layer:layer?.name,bounds,value,estimate});
  };
  if(!copper.length||declared>copper.length) add('Missing copper artwork');
  for(const side of ['Top','Bottom']) if(copper.some(l=>l.side===side)&&
    !layers.some(l=>l.kind==='Solder mask'&&l.side===side&&l.context!=='MISC')) add('No '+side.toLowerCase()+' solder mask supplied');
  if(!profile) notes.add('No closed outline. Copper to edge skipped.');
  if(!holes.length) notes.add('No drill diameters available.');
  const pads=new Map();
  const edge=profile&&limits.edge?offset(profilePaths(profile),-limits.edge):null;
  for(const layer of copper) {
    progress('Checking '+layer.name);
    if(!materialInverted(layer)) for(const r of items(layer)) {
      if(r.clear||profile&&!overlaps(featureBounds(profile),r.bounds)) continue;
      const f=r.f,w=f.w*r.scale;
      if(f.type==='stroke'&&!f.ap&&!f.approximateWidth&&w>0&&below(w,limits.trace)) add('Narrow drawn trace',layer,r.bounds,w);
      if(f.type==='flash') {
        const k=key(r.centre);
        if(!pads.has(k)) pads.set(k,[]);
        pads.get(k).push(r);
      }
    }
    if(edge) {
      const near=combine(plot(layer,profile),edge,'Difference');
      for(const piece of islands(near)) add('Copper inside edge margin',layer,featureBounds(asRegion(piece)),undefined,true);
    }
  }
  function pairs(rows,limit,fn) {
    if(!limit) return;
    rows.sort((a,b)=>a.bounds[0]-b.bounds[0]);
    for(let i=0;i<rows.length;i++) {
      const a=rows[i],box=expand(a.bounds,limit);
      for(let j=i+1;j<rows.length&&rows[j].bounds[0]<=box[2];j++) {
        const b=rows[j];
        if(!overlaps(box,b.bounds)) continue;
        const pair=minimumPair(a,b);
        if(pair&&below(distance(...pair),limit)) fn(a,b,distance(...pair));
      }
    }
  }
  let plated=0,matched=0;
  for(const h of holes) {
    if(below(h.diameter,limits.drill)) add('Small hole or slot',h.layer,h.bounds,h.diameter);
    if(h.info.plating==='Non-plated'||h.f.type!=='flash'||h.layer.subtype==='BACKDRILL') continue;
    plated++;
    const hits=(pads.get(key(h.centre))||[]).filter(p=>drillReachesCopper(h.layer,p.layer,copper));
    if(hits.length) matched++;
    for(const p of hits) {
      const ap=placedFlash(p.f,p.parents).aperture;
      if(!['circle','rect'].includes(ap?.shape)) continue;
      const ring=(Math.min(ap.w,ap.h)*p.scale-h.diameter)/2;
      if(below(ring,limits.ring)) add('Small concentric ring',p.layer,p.bounds,ring,true);
    }
  }
  if(plated>=4&&matched<plated*.25&&pads.size) add('Possible drill misalignment',holes[0].layer,holes[0].bounds,undefined,true);
  pairs(holes,limits.spacing,(a,b,d)=>{
    if(a.layer===b.layer||copper.some(l=>[a,b].every(h=>drillReachesCopper(h.layer,l,copper)))) add('Drill spacing',a.layer,a.bounds,d,true);
  });
  for(const layer of layers) if(layer.kind==='Solder mask'&&layer.context!=='MISC'&&materialInverted(layer)) {
    const openings=[...items(layer)].filter(r=>!r.clear&&r.f.type==='flash');
    pairs(openings,limits.mask,(a,b,d)=>{if(d>0) add('Thin mask web',layer,a.bounds,d,true);});
  }
  return {findings,total,counts,notes:[...notes]};
}

export function section({layers,profile,a,b},progress=()=>{}) {
  const copper=copperOf(layers),length=distance(a,b);
  if(!length) throw Error('Pick two distinct section endpoints.');
  const rows=[],bounds=[Math.min(a[0],b[0]),Math.min(a[1],b[1]),Math.max(a[0],b[0]),Math.max(a[1],b[1])];
  for(const layer of copper) {
    progress('Sectioning '+layer.name);
    if(materialInverted(layer)&&!profile&&!layer.layerProfile) throw Error('A negative plane needs a closed profile.');
    const features=layer.features.filter(f=>overlaps(featureBounds(f),bounds));
    rows.push({name:layer.name,intervals:sectionIntervals(plot({...layer,features},profile),a,b)});
  }
  if(!rows.length) throw Error('No copper layers assigned.');
  const holes=[];
  for(const r of drills(layers)) {
    if(!overlaps(r.bounds,bounds)) continue;
    const ranges=sectionIntervals(shapePaths(r),a,b);
    if(!ranges.length) continue;
    const levels=copper.map((l,i)=>drillReachesCopper(r.layer,l,copper)?i:-1).filter(i=>i>=0);
    if(levels.length) holes.push({ranges,first:levels[0],last:levels.at(-1),diameter:r.diameter,plating:r.info.plating});
  }
  return {rows,holes,length,body:profile?sectionIntervals(profilePaths(profile),a,b):[[0,length]]};
}

export function comparePlots({a,b,profileA,profileB,shift}) {
  const before=plot(a,profileA,false),after=translate(plot(b,profileB,false),shift);
  const added=combine(after,before,'Difference'),removed=combine(before,after,'Difference');
  const changes=[];
  for(const [type,paths] of [['Added',added],['Removed',removed]]) {
    for(const part of islands(paths)) changes.push({type,bounds:featureBounds(asRegion(part))});
  }
  return {before:asRegion(before),after:asRegion(after),added:asRegion(added),removed:asRegion(removed),changes};
}
