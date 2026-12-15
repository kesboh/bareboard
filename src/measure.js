import {makePath} from './artwork.js';
import {localPoint,TAU,overlaps,featureBounds} from './model.js';
import {items,placedItem,worldPoint} from './inspection.js';
import {placedFlash} from './board-details.js';

export const distance=(a,b)=>Math.hypot(b[0]-a[0],b[1]-a[1]);
export const lerp=(a,b,t)=>[a[0]+t*(b[0]-a[0]),a[1]+t*(b[1]-a[1])];
export function nearest(p,a,b) {
  const x=b[0]-a[0],y=b[1]-a[1];
  return lerp(a,b,Math.max(0,Math.min(1,((p[0]-a[0])*x+(p[1]-a[1])*y)/(x*x+y*y||1))));
}
export function intersection(a,b,c,d) {
  const x=b[0]-a[0],y=b[1]-a[1],u=d[0]-c[0],v=d[1]-c[1],det=x*v-y*u;
  if(Math.abs(det)<1e-14) return;
  const t=((c[0]-a[0])*v-(c[1]-a[1])*u)/det,s=((c[0]-a[0])*y-(c[1]-a[1])*x)/det;
  if(t>=0&&t<=1&&s>=0&&s<=1) return lerp(a,b,t);
}

// Replay the renderer's primitives in world coordinates, retaining circular
// centres and the stroke radius. Curves are subdivided only for analysis.
export function contours(r,tolerance=.001) {
  const {f,parents,scale}=r,paths=[],centres=[],corners=[];
  const transform=(x,y)=>worldPoint(f.type==='flash'?localPoint(x,y,f):[x,y],parents);
  let path;
  const pen={
    beginPath(){},
    moveTo(x,y){path=[transform(x,y)];paths.push(path);corners.push(path[0]);},
    lineTo(x,y){const p=transform(x,y);path.push(p);corners.push(p);},
    closePath(){if(distance(path[0],path.at(-1))>1e-10) path.push(path[0]);},
    rect(x,y,w,h){this.moveTo(x,y);this.lineTo(x+w,y);this.lineTo(x+w,y+h);this.lineTo(x,y+h);this.closePath();},
    roundRect(x,y,w,h,radius){
      this.moveTo(x+radius,y);
      for(const [i,[cx,cy]] of [[x+w-radius,y+radius],[x+w-radius,y+h-radius],[x+radius,y+h-radius],[x+radius,y+radius]].entries()) {
        this.arc(cx,cy,radius,(i-1)*TAU/4,i*TAU/4);
      }
      this.closePath();
    },
    arc(x,y,radius,a,b){
      centres.push(transform(x,y));
      const step=2*Math.acos(Math.max(-1,1-tolerance/Math.max(1e-12,radius*scale)));
      const count=Math.ceil(Math.abs(b-a)/step);
      const n=Math.min(8192,Math.max(4,Math.abs(b-a)===TAU?4*Math.ceil(count/4):count));
      for(let i=0;i<=n;i++) {
        const t=a+(b-a)*i/n;
        path.push(transform(x+radius*Math.cos(t),y+radius*Math.sin(t)));
      }
    }
  };
  makePath(pen,f);
  return {paths,centres,corners,radius:f.type==='stroke'&&!f.ap?f.w*scale/2:0};
}

export function* segments(paths) {
  for(const path of paths) for(let i=1;i<path.length;i++) yield [path[i-1],path[i]];
}

function shape(r) {
  if(r.f.type==='flash') {
    const {centre,aperture,scale}=placedFlash(r.f,r.parents);
    if(aperture?.shape==='circle') return {paths:[[centre,centre]],corners:[],centres:[centre],radius:aperture.w*scale/2};
    if(aperture?.features) {
      const paths=[],centres=[],corners=[];
      for(const child of items(r.layer,aperture.features,[r.f,...r.parents])) {
        const part=contours(child);
        paths.push(...part.paths);centres.push(...part.centres);corners.push(...part.corners);
      }
      return {paths,centres,corners,radius:0};
    }
    if(aperture!==r.f.ap) return contours({...r,f:{...r.f,ap:aperture}});
  }
  return contours(r);
}

function inside(p,paths) {
  let hit=false;
  for(const [a,b] of segments(paths)) if((a[1]>p[1])!==(b[1]>p[1])&&
    p[0]<(b[0]-a[0])*(p[1]-a[1])/(b[1]-a[1])+a[0]) hit=!hit;
  return hit;
}
export function minimumPair(first,second) {
  const a=shape(first),b=shape(second);
  if(!a.paths.length||!b.paths.length) return;
  for(const [s,t] of [[a,b],[b,a]]) {
    const point=s.paths[0][0];
    if(!t.radius&&inside(point,t.paths)) return [point,point];
  }
  let best=Infinity,pair;
  function consider(p,q) {
    const d=distance(p,q);
    if(d>=best) return;
    best=d;
    if(d<=a.radius+b.radius) {
      const common=lerp(p,q,Math.min(1,a.radius/(d||1)));
      pair=[common,common];
    } else pair=[lerp(p,q,a.radius/d),lerp(q,p,b.radius/d)];
  }
  for(const [p,q] of segments(a.paths)) for(const [x,y] of segments(b.paths)) {
    const cross=intersection(p,q,x,y);
    if(cross) return [cross,cross];
    consider(p,nearest(p,x,y));consider(q,nearest(q,x,y));
    consider(nearest(x,p,q),x);consider(nearest(y,p,q),y);
    if(best<=a.radius+b.radius) return pair;
  }
  return pair;
}

export function constrain(a,b,mode) {
  return mode==='Horizontal'?[b[0],a[1]]:mode==='Vertical'?[a[0],b[1]]:b;
}

const arcCentres=new WeakMap();
function arcIndex(layer) {
  if(arcCentres.has(layer.features)) return arcCentres.get(layer.features);
  const points=[];
  function visit(features,parents) {
    for(const f of features) {
      if(f.clear) continue;
      if(f.type==='group') visit(f.children,[f,...parents]);
      for(const path of f.paths||(f.path?[f.path]:[])) for(const p of path) {
        if(p.length>=5) points.push(worldPoint([p[2],p[3]],parents));
      }
    }
  }
  visit(layer.features,[]);
  points.sort((a,b)=>a[0]-b[0]);
  arcCentres.set(layer.features,points);
  return points;
}

export function snapPoint(viewer,state,point,mode) {
  const max=12/viewer.view.s;
  const clip=[point[0]-max,point[1]-max,point[0]+max,point[1]+max];
  let best=max,result,lines=[];
  const offer=(p,type,bias=1)=>{
    const d=distance(p,point)*bias;
    if(d<best&&distance(p,point)<=max) {best=d;result={point:p,type};}
  };
  const centreOnly=mode==='Centre' || mode==='Centre to edge'&&!state.measure.length;
  const edgeOnly=mode==='Edge'||mode==='Centre to edge'&&!centreOnly;
  function inspect(f,layer,parents) {
    if(f.clear||f.type==='text') return;
    if(f.type==='group') {
      for(const child of f.children) inspect(child,layer,[f,...parents]);
      return;
    }
    const r=placedItem(f,layer,parents);
    if(!overlaps(clip,r.bounds)) return;
    if(!edgeOnly&&f.type==='flash') offer(r.centre,'Centre',.4);
    if(!centreOnly&&f.type==='flash'&&f.ap.hole) {
      const d=distance(point,r.centre);
      if(d) offer(lerp(r.centre,point,f.ap.hole*r.scale/(2*d)),'Opening');
    }
    const g=shape(r);
    if(!edgeOnly) {
      for(const p of g.centres) offer(p,'Centre',.5);
      if(!centreOnly) for(const p of g.corners) offer(p,'Corner',.55);
    }
    for(const [a,b] of segments(g.paths)) {
      const q=nearest(point,a,b),d=distance(point,q);
      if(d>max+g.radius) continue;
      if(!edgeOnly&&f.type==='stroke') {
        offer(q,'Centreline');
        if(d<=max&&lines.length<64) lines.push([a,b]);
      }
      if(!centreOnly) {
        if(layer.kind==='Outline'&&!layer.toolpath) offer(q,'Board edge');
        else offer(g.radius?(d?lerp(q,point,g.radius/d):[q[0]+g.radius,q[1]]):q,'Edge');
      }
    }
  }
  for(const layer of state.layers) {
    if(!(state.solo?state.active===layer:layer.visible||layer.toolpath&&viewer.profile?.toolpath)||!layer.opacity) continue;
    // The centre of a partial arc may be outside its drawing bounds.
    if(!edgeOnly) {
      const points=arcIndex(layer);
      let lo=0,hi=points.length;
      while(lo<hi) {
        const mid=(lo+hi)>>1;
        if(points[mid][0]<clip[0]) lo=mid+1;else hi=mid;
      }
      for(;lo<points.length&&points[lo][0]<=clip[2];lo++) offer(points[lo],'Arc centre',.4);
    }
    const indices=viewer.geometry.featureQuery(layer.features,clip);
    for(const i of indices??layer.features.keys()) {
      const f=layer.features[i];
      if(overlaps(featureBounds(f),clip)) inspect(f,layer,[]);
    }
  }
  if(!centreOnly&&!edgeOnly) for(let i=0;i<lines.length;i++) for(let j=0;j<i;j++) {
    const p=intersection(...lines[i],...lines[j]);
    if(p) offer(p,'Intersection',.35);
  }
  return result;
}
