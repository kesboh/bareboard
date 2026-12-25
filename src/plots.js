import {region,overlaps,featureBounds,flash,circle,emptyBounds,union} from './model.js';
import {SpatialIndex} from './spatial.js';
import {items,placedItem} from './inspection.js';
import {contours,segments,intersection,distance,lerp} from './measure.js';
import {materialInverted} from './materials.js';

// Integer polygon operations run only in the analysis worker. The normal
// renderer always uses the original arcs and full precision coordinates.
const C=globalThis.ClipperLib;
const scale=100000, tolerance=.002;
const integer=([x,y])=>({X:Math.round(x*scale),Y:Math.round(y*scale)});
const mm=({X,Y})=>[X/scale,Y/scale];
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
export const islandBounds=([outer])=>integerBounds(outer).map(v=>v/scale);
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
  return C.JS.PolyTreeToExPolygons(combine(paths,[],'Union',false,true)).map(p=>[p.outer,...p.holes]);
}
export function offset(paths,delta,open=false,butt=false) {
  if(!paths.length||!delta) return paths;
  const c=new C.ClipperOffset(2,tolerance*scale),out=[];
  c.AddPaths(paths,C.JoinType.jtRound,open?(butt?C.EndType.etOpenButt:C.EndType.etOpenRound):C.EndType.etClosedPolygon);
  c.Execute(out,delta*scale);
  return out;
}
export function shapePaths(r,{rawRegion=false}={}) {
  const {f,layer,parents}=r;
  if(f.ap?.features) return paintPaths(items(layer,f.ap.features,[f,...parents]));
  if(f.type==='text') return [];
  const g=contours(r,tolerance);
  const paths=g.paths.map(p=>p.map(integer));
  if(rawRegion&&f.type==='region') return paths;
  if(g.radius) {
    const p=paths[0];
    if(!p?.length) return [];
    if(p.every(q=>q.X===p[0].X&&q.Y===p[0].Y)) {
      const dot=flash(...mm(p[0]),circle(g.radius*2));
      return shapePaths(placedItem(dot,layer));
    }
    return offset(paths,g.radius,true,f.cap==='butt');
  }
  if(paths.length===1&&f.type==='flash') {
    if(!C.Clipper.Orientation(paths[0])) paths[0].reverse();
    return paths;
  }
  return combine(paths,[],'Union',f.type!=='stroke');
}

function paintPaths(records,clip) {
  let result=[],batch=[],clear=false;
  function flush() {
    if(batch.length) {
      result=combine(result,batch,clear?'Difference':'Union');
      batch=[];
    }
  }
  for(const r of records) {
    if(clip&&!overlaps(clip,r.bounds)) continue;
    if(r.clear!==clear) {flush();clear=r.clear;}
    for(const path of shapePaths(r)) batch.push(path);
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
export function plot(layer,profile,clip=true,records,maskPaths) {
  if(!layer) return [];
  const mask=layer.layerProfile||profile;
  const inverse=materialInverted(layer);
  let paths=paintPaths(records??items(layer),clip&&mask?featureBounds(mask):null);
  if((clip||inverse)&&mask) {
    const area=maskPaths??profilePaths(mask);
    paths=inverse?combine(area,paths,'Difference'):combine(paths,area,'Intersection');
  }
  return paths;
}
export const translate=(paths,[x,y])=>paths.map(p=>p.map(q=>({X:q.X+Math.round(x*scale),Y:q.Y+Math.round(y*scale)})));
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
