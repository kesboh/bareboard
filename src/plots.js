import {region,overlaps,featureBounds,flash,circle,emptyBounds,union} from './model.js';
import {SpatialIndex} from './spatial.js';
import {items,placedItem} from './inspection.js';
import {contours,segments,intersection,distance,lerp} from './measure.js';
import {materialInverted} from './materials.js';

// Integer polygon operations run only in the analysis worker. The normal
// renderer always uses the original arcs and full precision coordinates.
const C=globalThis.ClipperLib;
export const plotScale=100000;
const tolerance=.002;
const integer=([x,y])=>({X:Math.round(x*plotScale),Y:Math.round(y*plotScale)});
const mm=({X,Y})=>[X/plotScale,Y/plotScale];
export const polygons=paths=>paths.map(path=>path.map(mm));
export const asRegion=paths=>region(polygons(paths));
const pathBounds=new WeakMap(),pathIndices=new WeakMap();
function integerBounds(path) {
  let box=pathBounds.get(path);
  if(!box) {
    const b=C.Clipper.GetBounds([path]);
    box=[b.left,b.top,b.right,b.bottom];pathBounds.set(path,box);
  }
  return box;
}
export const islandBounds=([outer])=>integerBounds(outer).map(v=>v/plotScale);
export function insidePlot(point,paths) {
  const p=integer(point),box=[p.X,p.Y,p.X,p.Y];
  // A single plane can have thousands of holes. Only test contours whose
  // bounds contain the rounded probe, retaining even-odd fill semantics.
  if(paths.length>=64) {
    let index=pathIndices.get(paths);
    if(!index) {
      const bounds=paths.reduce((b,path)=>union(b,integerBounds(path)),emptyBounds());
      index=new SpatialIndex(paths,bounds,true,integerBounds);
      pathIndices.set(paths,index);
    }
    const ids=index.query(box);
    if(ids) paths=ids.map(i=>paths[i]);
  }
  let inside=false;
  for(const path of paths) {
    if(overlaps(box,integerBounds(path))&&C.Clipper.PointInPolygon(p,path)) inside=!inside;
  }
  return inside;
}

export function combine(a,b=[],op='Union',even=false,tree=false) {
  const c=new C.Clipper(),out=tree?new C.PolyTree():[];
  if(!a.length&&!b.length) return out;
  c.AddPaths(a,C.PolyType.ptSubject,true);
  if(b.length) c.AddPaths(b,C.PolyType.ptClip,true);
  const rule=even?C.PolyFillType.pftEvenOdd:C.PolyFillType.pftNonZero;
  if(!c.Execute(C.ClipType['ct'+op],out,rule,rule)) throw Error('Could not resolve polygon geometry.');
  return out;
}
export function islands(paths) {
  if(!paths.length) return [];
  return treeIslands(combine(paths,[],'Union',false,true));
}
const treeIslands=tree=>C.JS.PolyTreeToExPolygons(tree).map(p=>[p.outer,...p.holes]);
export function offset(paths,delta,open=false,butt=false) {
  if(!paths.length||!delta) return paths;
  const c=new C.ClipperOffset(2,tolerance*plotScale),out=[];
  c.AddPaths(paths,C.JoinType.jtRound,open?(butt?C.EndType.etOpenButt:C.EndType.etOpenRound):C.EndType.etClosedPolygon);
  c.Execute(out,delta*plotScale);
  return out;
}
export function shapePaths(r) {return shape(r);}
function shape(r,engine) {
  const {f,layer,parents}=r;
  if(f.ap?.features) return paintPaths(items(layer,f.ap.features,[f,...parents]));
  if(f.type==='text') return [];
  const g=contours(r,tolerance);
  const paths=g.paths.map(p=>p.map(integer));
  if(g.radius) {
    const p=paths[0];
    if(!p?.length) return [];
    if(p.every(q=>q.X===p[0].X&&q.Y===p[0].Y)) {
      const dot=flash(...mm(p[0]),circle(g.radius*2));
      return shapePaths(placedItem(dot,layer));
    }
    if(engine) return engine.stroke(paths,g.radius*plotScale,tolerance*plotScale,f.cap==='butt');
    return offset(paths,g.radius,true,f.cap==='butt');
  }
  if(paths.length===1&&f.type==='flash') {
    if(!C.Clipper.Orientation(paths[0])) paths[0].reverse();
    return paths;
  }
  if(engine) return engine.resolve(paths,[],'Union',false,f.type!=='stroke');
  return combine(paths,[],'Union',f.type!=='stroke');
}

function paintPaths(records,clip,resolve=combine,draw=shapePaths) {
  let result=[],batch=[],clear=false;
  function flush() {
    if(batch.length) {
      result=resolve(result,batch,clear?'Difference':'Union');
      batch=[];
    }
  }
  for(const r of records) {
    if(clip&&!overlaps(clip,r.bounds)) continue;
    if(r.clear!==clear) {flush();clear=r.clear;}
    for(const path of draw(r)) batch.push(path);
    if(batch.length>20000) flush();
  }
  flush();
  return result;
}
export function profilePaths(profile) {
  if(!profile) return [];
  let paths=shapePaths(placedItem(profile,{}));
  if(profile.toolpath) paths=combine(paths,paintPaths(items({features:profile.toolpath})),'Difference');
  return paths;
}
export function plot(layer,profile,clip=true,records,maskPaths,invert,resolve=combine,draw=shapePaths) {
  if(!layer) return [];
  const mask=layer.layerProfile||profile;
  const inverse=invert??materialInverted(layer);
  let paths=paintPaths(records??items(layer),clip&&mask?featureBounds(mask):null,resolve,draw);
  if((clip||inverse)&&mask) {
    const area=maskPaths??profilePaths(mask);
    paths=inverse?resolve(area,paths,'Difference'):resolve(paths,area,'Intersection');
  }
  return paths;
}

// Keep templates in unrounded local coordinates. Translating an already
// rounded polygon can move a wall by an integer unit at fractional origins.
function simpleFlash({f,parents}) {
  const ap=f.ap;
  return f.type==='flash'&&!parents.length&&!f.angle&&!f.mx&&!f.my&&(f.scale??1)===1&&
    (ap.shape==='circle'||ap.shape==='rect')&&!ap.features&&!ap.hole&&!ap.rectHole&&!ap.squareHole;
}
export function filmShapes(engine) {
  const cache=new Map();
  return r=>{
    if(!simpleFlash(r)) return shape(r,engine);
    const {ap,x,y}=r.f;
    const key=[ap.shape,ap.w,ap.h,ap.r].join('/');
    let path=cache.get(key);
    if(!path) {
      path=contours({...r,f:flash(0,0,ap)},tolerance).paths[0];
      if(!path) return [];
      if(cache.size<512) cache.set(key,path);
    }
    return [path.map(([u,v])=>({X:Math.round((x+u)*plotScale),Y:Math.round((y+v)*plotScale)}))];
  };
}

// A batch of separate solid flashes needs no preliminary union. Test the
// quantized separation conservatively, leaving touching pads to Clipper.
function separateFlashes(rows) {
  if(!rows.every(simpleFlash)) return false;
  const sorted=rows.map(r=>r.bounds).sort((a,b)=>a[0]-b[0]);
  const margin=2/plotScale;
  for(let i=0;i<sorted.length;i++) {
    const a=sorted[i];
    for(let j=i+1;j<sorted.length&&sorted[j][0]<=a[2]+margin;j++) {
      const b=sorted[j];
      if(a[1]<=b[3]+margin&&a[3]+margin>=b[1]) return false;
    }
  }
  return true;
}

function jsClip(a,b=[],op='Union',tree=false) {
  const result=combine(a,b,op,false,tree);
  return tree?treeIslands(result):result;
}
// Measurements need the island topology as well as the final outlines.
// For large additive films, union nearby features in small batches first.
// Never split a feature (its holes belong to it) or cut at a batch boundary.
// The final operation joins the batches, clips to the profile and builds
// the island tree together. Preserve file order for mixed polarities.
export function measurementIslands(layer,profile,records,maskPaths,invert,engine) {
  if(records.length<500) return islands(plot(layer,profile,true,records,maskPaths,invert));
  const clip=engine?.resolve??jsClip;
  const draw=filmShapes(engine);
  if(records.some(r=>r.clear)) {
    const paths=plot(layer,profile,true,records,maskPaths,invert,clip,draw);
    return clip(paths,[],'Union',true);
  }
  function* batches(rows) {
    if(rows.length<=180) {
      yield {paths:rows.flatMap(draw),separate:separateFlashes(rows)};
      return;
    }
    const b=rows.reduce((b,r)=>union(b,r.bounds),emptyBounds());
    const axis=b[2]-b[0]>b[3]-b[1]?0:1;
    const centre=r=>r.bounds[axis]+r.bounds[axis+2];
    rows.sort((a,b)=>centre(a)-centre(b));
    const mid=rows.length>>1;
    yield* batches(rows.slice(0,mid));
    yield* batches(rows.slice(mid));
  }
  const mask=layer.layerProfile||profile;
  const area=mask?(maskPaths??profilePaths(mask)):null;
  if(engine) return engine.batches(batches(records),area,invert);
  const paths=[];
  for(const part of batches(records)) {
    for(const path of part.separate?part.paths:clip(part.paths)) paths.push(path);
  }
  if(!mask) return clip(paths,[],'Union',true);
  return invert?clip(area,paths,'Difference',true):clip(paths,area,'Intersection',true);
}
export function translate(paths,[x,y],[c,s]=[1,0]) {
  const dx=Math.round(x*plotScale),dy=Math.round(y*plotScale);
  return paths.map(p=>p.map(q=>({X:c*q.X-s*q.Y+dx,Y:s*q.X+c*q.Y+dy})));
}
export function sectionIntervals(paths,a,b) {
  const length=distance(a,b);
  if(!length) return [];
  const cuts=new Set([0,length]);
  for(const path of polygons(paths)) {
    for(const [p,q] of segments([[...path,path[0]]])) {
      const cross=intersection(a,b,p,q);
      if(cross) cuts.add(distance(a,cross));
    }
  }
  const list=[...cuts].sort((x,y)=>x-y),out=[];
  for(let i=1;i<list.length;i++) {
    const start=list[i-1],end=list[i];
    if(end-start>1e-6&&insidePlot(lerp(a,b,(start+end)/(2*length)),paths)) out.push([start,end]);
  }
  return out;
}
