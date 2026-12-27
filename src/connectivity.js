import {copperLayerNumber,featureBounds,overlaps} from './model.js';
import {items,boundsOf} from './inspection.js';
import {drillReachesCopper} from './board-details.js';
import {materialInverted} from './materials.js';
import {SpatialIndex} from './spatial.js';
import {asRegion,combine,islands,islandBounds,plot,profilePaths,insidePlot,shapePaths} from './plots.js';

const around=([x,y],d)=>[x-d,y-d,x+d,y+d];
const padding=.003; // Covers integer rounding and the probe just beyond a via wall.
function lookup(rows) {
  if(rows.length<64) return box=>rows.filter(r=>overlaps(r.bounds,box));
  const index=new SpatialIndex(rows,boundsOf(rows),true,r=>r.bounds);
  return box=>index.query(box)?.map(i=>rows[i])??rows;
}

// Only split positive artwork across empty strips. No draw, clear or
// compound shape may cross a cut. Preserve file order within each batch.
function batches(records) {
  const out=[];
  function split(rows) {
    const bounds=boundsOf(rows);
    if(rows.length>128) {
      const wide=bounds[2]-bounds[0]>bounds[3]-bounds[1];
      for(const axis of (wide?[0,1]:[1,0])) {
        rows.sort((a,b)=>a.bounds[axis]-b.bounds[axis]);
        let edge=-Infinity,cut=0;
        const mid=rows.length/2;
        for(let i=0;i<rows.length;i++) {
          const b=rows[i].bounds;
          // Prefer balanced cuts and avoid recursing down one outlier at a time.
          if(b[axis]>edge+2*padding&&Math.abs(i-mid)<mid*.8&&Math.abs(i-mid)<Math.abs(cut-mid)) cut=i;
          edge=Math.max(edge,b[axis+2]);
        }
        if(cut) {split(rows.slice(0,cut));split(rows.slice(cut));return;}
      }
    }
    out.push({records:rows.sort((a,b)=>a.order-b.order),
      bounds:[bounds[0]-padding,bounds[1]-padding,bounds[2]+padding,bounds[3]+padding]});
  }
  if(records.length) split(records);
  return out;
}

function probe(r) {
  const d=(r.diameter||r.f.holeDiameter||r.f.ap?.hole||0)/2+padding;
  const [x,y]=r.centre;
  const points=[r.centre];
  if(d>padding) points.push([x+d,y],[x-d,y],[x,y+d],[x,y-d]);
  return {bounds:around(r.centre,d),points,net:r.info.net,drill:r.diameter?r.layer:null,hole:r.diameter?r:null};
}
const touches=(piece,p)=>p.points.some(point=>insidePlot(point,piece.paths));

// Geometry stays in the analysis worker. A pick visits the clicked copper
// and follows only plated contacts. A full list walks the same graph.
export function createConnectivity({layers,profile,copper,copperCount,holes},progress) {
  const probes=[],prepared=new Map(),groups=[],masks=new Map();
  const spans=new Map();
  for(const h of holes) {
    if(!spans.has(h.layer)) spans.set(h.layer,copper.filter(l=>drillReachesCopper(h.layer,l,copper)));
    if(h.f.type==='flash'&&h.info.plating!=='Non-plated'&&(h.info.plating==='Plated'||h.f.via||h.f.microvia)&&
        h.layer.subtype!=='BACKDRILL') probes.push(probe(h));
  }
  // A00 and legacy records without access retain the shared lookup. Numbered
  // test points can only name copper on their access layer, never join layers.
  const byAccess=new Map();
  for(const l of layers) if(l.kind==='Netlist') for(const r of items(l)) {
    if(!r.info.net) continue;
    const n=r.f.accessLayer;
    if(!n) probes.push(probe(r));
    else {
      if(!byAccess.has(n)) byAccess.set(n,[]);
      byAccess.get(n).push(probe(r));
    }
  }
  const holesNear=lookup(holes),probesNear=lookup(probes);
  // Legacy Gerbers often identify the bottom face without an L number.
  // Don't infer it from a partial stack that already has an inner L# that high.
  const bottom=copperCount??copper.length;
  const inferBottom=bottom>1&&!copper.some(l=>l.side!=='Bottom'&&copperLayerNumber(l)>=bottom);
  let updateAt=0;
  function report(label) {
    if(Date.now()<updateAt) return;
    progress(label);
    updateAt=Date.now()+120;
  }
  function prepare(layer) {
    if(prepared.has(layer)) return prepared.get(layer);
    progress('Indexing '+layer.name);
    const mask=layer.layerProfile||profile,inverse=materialInverted(layer);
    if(inverse&&!mask) throw Error('A negative plane needs a closed profile.');
    const number=copperLayerNumber(layer)??(layer.side==='Bottom'&&inferBottom?bottom:undefined);
    const records=[],names=[...(byAccess.get(number)??[])];
    for(const r of items(layer)) {
      if(!r.clear&&r.info.net&&r.f.type==='flash') names.push(probe(r));
      r.order=records.length;records.push(r);
    }
    // Negative artwork can connect anywhere within the profile.
    const parts=inverse?[{records,bounds:featureBounds(mask)}]:batches(records);
    const entry={parts,near:lookup(parts),names:lookup(names)};
    prepared.set(layer,entry);
    return entry;
  }
  function resolve(layer,part) {
    if(part.pieces) return part.pieces;
    report('Resolving copper on '+layer.name);
    const mask=layer.layerProfile||profile;
    if(mask&&!masks.has(mask)) masks.set(mask,profilePaths(mask));
    const paths=plot(layer,profile,true,part.records,masks.get(mask));
    const openings=holesNear(part.bounds).filter(h=>spans.get(h.layer).includes(layer))
      .flatMap(h=>h.opening??=shapePaths(h));
    const final=openings.length?combine(paths,openings,'Difference'):paths;
    part.pieces=islands(final).map(paths=>({layer,paths,bounds:islandBounds(paths)}));
    part.near=lookup(part.pieces);
    part.records=null;
    return part.pieces;
  }
  function* near(layer,box) {
    for(const part of prepare(layer).near(box)) {
      resolve(layer,part);
      yield* part.near(box);
    }
  }
  function trace(seed) {
    if(seed.group) return seed.group;
    const pieces=new Set([seed]),seen=new Set(),names=new Set(),members=new Set();
    for(const piece of pieces) {
      members.add(piece.layer);
      const local=prepare(piece.layer).names(piece.bounds);
      for(const p of local) if(touches(piece,p)) names.add(p.net);
      for(const p of probesNear(piece.bounds)) {
        if(seen.has(p)||p.drill&&!spans.get(p.drill).includes(piece.layer)||!touches(piece,p)) continue;
        seen.add(p);
        if(seen.size%256===0) report('Checking contacts · '+seen.size);
        if(p.net) names.add(p.net);
        if(p.drill) for(const l of spans.get(p.drill)) {
          for(const other of near(l,p.bounds)) if(touches(other,p)) pieces.add(other);
        }
      }
    }
    const id=groups.length;
    const metadata={id,name:'Island '+(id+1),nets:[...names],layers:copper.filter(l=>members.has(l)).map(l=>l.name)};
    const group={metadata,pieces:[...pieces],holes:[...seen].filter(p=>p.drill).map(p=>p.hole)};
    for(const piece of pieces) piece.group=group;
    groups.push(group);
    return group;
  }
  function detail(group) {
    if(!group) return null;
    return {...group.metadata,features:group.pieces.map(p=>asRegion(p.paths)),sources:group.pieces.map(p=>p.layer.index)};
  }
  function select({source,point,id}) {
    if(id!==undefined) return detail(groups[id]);
    const layer=copper.find(l=>l.index===source);
    if(!layer) return null;
    for(const piece of near(layer,around(point,padding))) {
      if(insidePlot(point,piece.paths)) return detail(trace(piece));
    }
    return null;
  }
  function list() {
    for(const layer of copper) {
      const {parts}=prepare(layer);
      for(const [i,part] of parts.entries()) {
        if(i%10===0) report('Tracing '+layer.name+' · '+(i+1)+' / '+parts.length);
        for(const piece of resolve(layer,part)) trace(piece);
      }
    }
    return groups.map(g=>g.metadata);
  }
  // Keep the resolved polygons in the worker. A terminal in a drilled pad
  // must land on the annulus on its own layer, never on a nearby trace.
  function contact(layer,point,opening=0) {
    const hole=holesNear(around(point,padding)).find(h=>h.f.type==='flash'&&
      spans.get(h.layer).includes(layer)&&Math.hypot(h.centre[0]-point[0],h.centre[1]-point[1])<padding);
    const p=probe({centre:point,diameter:hole?.diameter||opening,f:{},info:{}});
    for(const piece of near(layer,p.bounds)) {
      if(touches(piece,p)) return {piece,group:trace(piece),hole};
    }
  }
  return {select,list,contact};
}
