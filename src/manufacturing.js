import {emptyBounds,featureBounds,overlaps,union} from './model.js';
import {drillReachesCopper,placedFlash} from './board-details.js';
import {materialInverted} from './materials.js';
import {items} from './inspection.js';
import {contours,distance,intersection,lerp,minimumPair,nearest,segments} from './measure.js';
import {insidePlot,measurementIslands,polygons,profilePaths} from './plots.js';
import {SpatialIndex} from './spatial.js';

const box=([x,y],[u,v])=>[Math.min(x,u),Math.min(y,v),Math.max(x,u),Math.max(y,v)];
const separation=(a,b)=>Math.max(0,b[0]-a[2],a[0]-b[2],b[1]-a[3],a[1]-b[3]);

// Search the closer half first and discard boxes that cannot beat the
// measured distance. This needs no search radius or assumed fabrication rule.
function tree(rows) {
  const bounds=emptyBounds();
  let group=rows[0]?.group;
  for(const r of rows) {
    union(bounds,r.bounds);
    if(r.group!==group) group=undefined;
  }
  if(rows.length<=12) return {bounds,rows,group};
  const axis=bounds[2]-bounds[0]>bounds[3]-bounds[1]?0:1;
  const middle=bounds[axis]+bounds[axis+2];
  // Partition by the box midpoint in one pass. Bound recursion for
  // coincident centres and highly uneven copper distributions.
  let split=0;
  for(let i=0;i<rows.length;i++) {
    const b=rows[i].bounds;
    if(b[axis]+b[axis+2]<middle) {
      const tmp=rows[i];rows[i]=rows[split];rows[split++]=tmp;
    }
  }
  if(split<rows.length/8||split>rows.length*7/8) split=rows.length>>1;
  return {bounds,group,left:tree(rows.slice(0,split)),right:tree(rows.slice(split))};
}
function search(node,bounds,best,visit) {
  if(separation(bounds,node.bounds)>=best.value) return;
  if(node.rows) {
    for(const r of node.rows) if(separation(bounds,r.bounds)<best.value) visit(r);
    return;
  }
  let {left,right}=node;
  if(separation(bounds,right.bounds)<separation(bounds,left.bounds)) [left,right]=[right,left];
  search(left,bounds,best,visit);
  search(right,bounds,best,visit);
}
function candidate(best,p,q,other) {
  const value=distance(p,q);
  if(value<best.value) Object.assign(best,{value,pair:[p,q],bounds:box(p,q),other});
}
function edges(groups) {
  const rows=[];
  for(const [group,paths] of groups.entries()) for(const path of polygons(paths)) {
    let a=path.at(-1);
    for(const b of path) {
      rows.push({a,b,bounds:box(a,b),group});
      a=b;
    }
  }
  return rows;
}

// Visit each pair of branches once. A branch with a single island can
// skip another branch from that island, including its own cutouts.
function clearance(index,other=index) {
  const same=index===other,best={value:Infinity};
  const size=([x,y,u,v])=>u-x+v-y;
  function check({a,b,bounds,group},r) {
    if((same&&group===r.group)||separation(bounds,r.bounds)>=best.value) return;
    const cross=intersection(a,b,r.a,r.b);
    if(cross) return candidate(best,cross,cross);
    candidate(best,a,nearest(a,r.a,r.b));
    candidate(best,b,nearest(b,r.a,r.b));
    candidate(best,nearest(r.a,a,b),r.a);
    candidate(best,nearest(r.b,a,b),r.b);
  }
  function visit(x,y) {
    if(same&&x.group!==undefined&&x.group===y.group) return;
    if(separation(x.bounds,y.bounds)>=best.value) return;
    if(x.rows&&y.rows) {
      for(let i=0;i<x.rows.length;i++) {
        const r=x.rows[i];
        if(separation(r.bounds,y.bounds)>=best.value) continue;
        for(let j=x===y?i+1:0;j<y.rows.length;j++) check(r,y.rows[j]);
      }
    } else if(x===y) {
      visit(x.left,x.left);visit(x.right,x.right);visit(x.left,x.right);
    } else if(y.rows||(!x.rows&&size(x.bounds)>size(y.bounds))) {
      visit(x.left,y);visit(x.right,y);
    } else {
      visit(x,y.left);visit(x,y.right);
    }
  }
  visit(index,other);
  return best;
}

function jsIndex() {
  let layer,boundary;
  return {
    build(groups,outline=false) {
      const index=tree(edges(groups));
      if(outline) boundary=index;
      else layer=index;
    },
    gap:()=>clearance(layer),
    edge:()=>clearance(layer,boundary),
    nearest(p) {
      const best={value:Infinity};
      search(layer,box(p,p),best,r=>candidate(best,p,nearest(p,r.a,r.b)));
      return best;
    }
  };
}

function padRim(pad,centre) {
  const {aperture:ap,scale}=placedFlash(pad.f,pad.parents);
  if(ap?.shape==='circle') {
    const radius=ap.w*scale/2,d=distance(centre,pad.centre);
    if(d>radius) return;
    return d?lerp(pad.centre,centre,radius/d):[centre[0]+radius,centre[1]];
  }
  if(ap?.shape!=='rect') return;
  const solid={...ap,hole:0,squareHole:0,rectHole:null};
  const shape=contours({...pad,f:{...pad.f,ap:solid}});
  let inside=false,point,minimum=Infinity;
  const [x,y]=centre;
  for(const [a,b] of segments(shape.paths)) {
    if((a[1]>y)!==(b[1]>y)&&x<(b[0]-a[0])*(y-a[1])/(b[1]-a[1])+a[0]) inside=!inside;
    const q=nearest(centre,a,b),d=distance(q,centre);
    if(d<minimum) {minimum=d;point=q;}
  }
  if(inside) return point;
}
function drillMargins(holes,pads,paths,index,add) {
  const flashes=pads.length?new SpatialIndex(pads,pads.reduce((b,p)=>union(b,p.bounds),emptyBounds()),true,p=>p.bounds):null;
  for(const h of holes) {
    if(h.f.type!=='flash'||h.layer.subtype==='BACKDRILL') continue;
    const {centre:p,diameter,layer}=h,radius=diameter/2;
    const bounds=box(p,p);
    let rim,offset=Infinity;
    if(flashes&&h.info.plating!=='Non-plated') {
      for(const i of flashes.query(bounds)??pads.keys()) {
        const delta=distance(pads[i].centre,p);
        if(delta>offset) continue;
        const q=padRim(pads[i],p);
        if(q&&(!rim||delta<offset||distance(p,q)>distance(p,rim))) {rim=q;offset=delta;}
      }
    }
    if(rim) {
      const d=distance(p,rim),wall=lerp(p,rim,radius/(d||1));
      add('Pad ring',d-radius,box(wall,rim),[wall,rim],layer);
      continue;
    }
    if(insidePlot(p,paths)) {
      if(h.info.plating==='Non-plated') add('Hole to copper',0,bounds,[p,p],layer);
      continue;
    }
    const best=index.nearest(p);
    if(!best.pair) continue;
    const q=best.pair[1],wall=lerp(p,q,Math.min(1,radius/(best.value||1)));
    add('Hole to copper',Math.max(0,best.value-radius),box(wall,q),[wall,q],layer);
  }
}

// Keep one locatable minimum per measurement and layer. All dimensions stay
// in mm until displayed. A missing measurement is different from zero.
export function manufacturing({layers,copper,holes,profile,declared,clipper,mark,part,geometry=jsIndex()},progress=()=>{}) {
  const results=[],notes=[];
  const masks=layers.filter(l=>l.kind==='Solder mask'&&l.context!=='MISC');
  const outline=profile&&profilePaths(profile);
  const boundary=outline?.length;
  if(boundary&&(part===undefined||layers[part]?.kind==='Copper')) geometry.build([outline],true);
  const summary=part===undefined||part==='drills';
  if(summary) {
    if(!boundary) notes.push('No closed outline. Edge distances unavailable.');
    if(!holes.length) notes.push('No sized holes or slots.');
    if(!copper.length||declared>copper.length) notes.push('Copper stack incomplete.');
    for(const side of ['Top','Bottom']) if(copper.some(l=>l.side===side)&&!masks.some(l=>l.side===side)) {
      notes.push('No '+side.toLowerCase()+' solder mask assigned.');
    }
  }
  function recorder(layer) {
    const minima=new Map();
    return (name,value,bounds,pair,other)=>{
      if(!Number.isFinite(value)||value>=(minima.get(name)?.value??Infinity)) return;
      const row={name,value,bounds,pair,layer:layer.name,index:layers.indexOf(layer),
        related:other&&other!==layer?layers.indexOf(other):undefined};
      if(!minima.has(name)) {minima.set(name,row);results.push(row);}
      else Object.assign(minima.get(name),row);
    };
  }
  const spans=new Map();
  for(const {layer} of holes) {
    if(!spans.has(layer)) spans.set(layer,new Set(copper.filter(l=>drillReachesCopper(layer,l,copper))));
  }
  mark?.('setup');
  if(summary&&holes.length) {
    progress('Measuring drills…');
    const index=tree([...holes]),recorders=new Map();
    for(const h of holes) {
      if(!recorders.has(h.layer)) recorders.set(h.layer,recorder(h.layer));
      const add=recorders.get(h.layer);
      add(h.f.type==='stroke'?'Slot width':'Hole diameter',h.diameter,h.bounds);
      const best={value:Infinity};
      search(index,h.bounds,best,r=>{
        if(h===r||h.layer!==r.layer&&!copper.some(l=>spans.get(h.layer).has(l)&&spans.get(r.layer).has(l))) return;
        const pair=minimumPair(h,r);
        if(pair) candidate(best,...pair,r.layer);
      });
      add('Hole spacing',best.value,best.bounds,best.pair,best.other);
    }
  }
  mark?.('drills');
  for(const layer of [...copper,...masks]) {
    if(part!==undefined&&layer!==layers[part]) continue;
    progress('Measuring '+layer.name+'…',results);
    const add=recorder(layer),mask=layer.kind==='Solder mask',inverse=materialInverted(layer);
    const area=layer.layerProfile||profile;
    const invertPlot=mask?!inverse:inverse;
    if(!area&&invertPlot) {
      notes.push(layer.name+' needs a closed outline.');
      continue;
    }
    const pads=[],records=[];
    const clip=area&&featureBounds(area);
    for(const r of items(layer)) {
      if(clip&&!overlaps(clip,r.bounds)) continue;
      records.push(r);
      if(mask||inverse||r.clear) continue;
      const f=r.f;
      if(f.type==='flash') pads.push(r);
      if(f.type==='stroke'&&!f.ap&&!f.approximateWidth&&f.w>0&&
         f.path.some((p,i)=>i&&(p.length>2||distance(p,f.path[0])>0))) add('Drawn trace',f.w*r.scale,r.bounds);
    }
    mark?.('features');
    // For masks the spaces between openings are the material of interest.
    const groups=measurementIslands(layer,profile,records,layer.layerProfile?undefined:outline,invertPlot,clipper);
    mark?.('polygons');
    if(!groups.length) continue;
    geometry.build(groups);
    mark?.('index');
    if(groups.length>1) {
      const gap=geometry.gap();
      add(mask?'Mask web':'Copper gap',gap.value,gap.bounds,gap.pair);
    }
    mark?.('gaps');
    if(mask) continue;
    if(boundary) {
      const gap=geometry.edge();
      add('Copper to edge',gap.value,gap.bounds,gap.pair);
    }
    mark?.('edge');
    drillMargins(holes.filter(h=>spans.get(h.layer).has(layer)),pads,groups.flat(),geometry,add);
    mark?.('margins');
  }
  return {results,notes};
}
