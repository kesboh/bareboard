import {boardBounds,copperLayerNumber,featureBounds} from './model.js';
import {items} from './inspection.js';
import {holeDimensions} from './board-details.js';
import {distance} from './measure.js';

export function matchLayers(a,b) {
  const available=new Set(b),pairs=[];
  for(const layer of a) {
    const peers=[...available].filter(l=>l.kind===layer.kind&&l.side===layer.side);
    const number=copperLayerNumber(layer);
    const match=peers.find(l=>l.name.toLowerCase()===layer.name.toLowerCase())||
      peers.find(l=>number!==undefined&&copperLayerNumber(l)===number)||
      peers.find(l=>layer.span&&l.span===layer.span)||peers[0];
    if(match) available.delete(match);
    pairs.push([layer,match]);
  }
  return pairs.concat([...available].map(l=>[undefined,l]));
}

function holes(layers,limit=Infinity) {
  const points=[];
  for(const l of layers) if(l.kind==='Drill'&&l.context!=='MISC') for(const r of items(l)) {
    if(r.f.type!=='flash'||r.clear) continue;
    const {finished,nominal,tool}=holeDimensions(r.f,l,r.scale);
    const d=finished||nominal||tool;
    if(d>0) points.push([...r.centre,d]);
    if(points.length===limit) return points;
  }
  return points;
}
export function align(a,b,profileA,profileB) {
  const left=profileA?featureBounds(profileA):boardBounds(a),right=profileB?featureBounds(profileB):boardBounds(b);
  const initial=[left[0]-right[0],left[1]-right[1]];
  const first=holes(a,80),second=holes(b,3000);
  const votes=new Map();
  for(const p of first) for(const q of second) {
    if(Math.abs(p[2]-q[2])>.01) continue;
    const dx=p[0]-q[0],dy=p[1]-q[1],key=Math.round(dx*50)+'/'+Math.round(dy*50);
    const entry=votes.get(key)||{n:0,shift:[dx,dy]};
    entry.n++;votes.set(key,entry);
  }
  let best;
  for(const entry of votes.values()) {
    if(entry.n<3) continue;
    if(!best||entry.n>best.n||entry.n===best.n&&distance(entry.shift,initial)<distance(best.shift,initial)) best=entry;
  }
  return best?.n>=3?{shift:best.shift,source:'Drill positions'}:
    {shift:initial,source:profileA&&profileB?'Profile corners':'Artwork bounds'};
}

export function drillChanges(a,b,shift) {
  const first=holes(a),second=holes(b).map(([x,y,d])=>[x+shift[0],y+shift[1],d]);
  const used=new Set(),changes=[];
  const record=(type,[x,y,d])=>changes.push({type,bounds:[x-d/2,y-d/2,x+d/2,y+d/2]});
  const grid=new Map();
  for(const p of second) {
    const k=Math.floor(p[0])+'/'+Math.floor(p[1]);
    if(!grid.has(k)) grid.set(k,[]);
    grid.get(k).push(p);
  }
  const rest=[];
  function match(p,radius) {
    const x=Math.floor(p[0]),y=Math.floor(p[1]);
    let best;
    for(let i=x-1;i<=x+1;i++) for(let j=y-1;j<=y+1;j++) for(const q of grid.get(i+'/'+j)||[]) {
      if(used.has(q)) continue;
      const d=distance(p,q);
      if(d<=radius&&(!best||d<radius||Math.abs(p[2]-q[2])<Math.abs(p[2]-best[2]))) {radius=d;best=q;}
    }
    if(best) used.add(best);
    return best;
  }
  for(const p of first) {
    const q=match(p,.001);
    if(!q) rest.push(p);
    else if(Math.abs(p[2]-q[2])>.001) record('Diameter '+p[2].toFixed(3)+' → '+q[2].toFixed(3)+' mm',q);
  }
  for(const p of rest) {
    const q=match(p,1);
    if(q) record('Moved '+distance(p,q).toFixed(3)+' mm'+(Math.abs(p[2]-q[2])>.001?' and resized':''),q);
    else record('Removed drill',p);
  }
  for(const q of second) if(!used.has(q)) record('Added drill',q);
  return changes;
}
