import {boardBounds,copperLayerNumber,featureBounds,union} from './model.js';
import {items,attachNets} from './inspection.js';
import {holeDimensions} from './board-details.js';
import {distance} from './measure.js';
import {dimension} from './units.js';

// Assembly drawings are real artwork. Only the generated markers for
// component positions are handled separately from the artwork comparison.
export const revisionLayers=layers=>layers.filter(l=>l.context!=='MISC'&&l.kind!=='Netlist'&&!l.placementRecords);
const span=l=>[l.from,l.to].filter(Boolean).join(' → ')||l.span||'Unknown';

// Reserve strong matches across the whole stack before pairing by role.
// Otherwise a removed layer can consume a later layer's exact match.
export function matchLayers(a,b) {
  const available=new Set(b),pairs=a.map(layer=>[layer,undefined]);
  const name=l=>l.name.toLowerCase();
  function uniqueNames(layers) {
    const seen=new Set(),duplicates=new Set();
    for(const l of layers) {
      if(seen.has(name(l))) duplicates.add(name(l));
      seen.add(name(l));
    }
    return new Set([...seen].filter(n=>n&&!duplicates.has(n)));
  }
  const uniqueA=uniqueNames(a),uniqueB=uniqueNames(b);
  function pass(matches,byRole=true) {
    for(const pair of pairs) {
      if(pair[1]) continue;
      const [l]=pair;
      for(const r of available) {
        if(byRole&&(l.kind!==r.kind||l.side!==r.side&&l.kind!=='Drill')) continue;
        if(!matches(l,r)) continue;
        pair[1]=r;available.delete(r);break;
      }
    }
  }
  pass((l,r)=>name(l)===name(r));
  pass((l,r)=>name(l)===name(r)&&uniqueA.has(name(l))&&uniqueB.has(name(r)),false);
  pass((l,r)=>copperLayerNumber(l)!==undefined&&copperLayerNumber(l)===copperLayerNumber(r));
  pass((l,r)=>l.kind==='Drill'&&span(l)===span(r));
  pass((l,r)=>l.kind!=='Other'&&(copperLayerNumber(l)===undefined||copperLayerNumber(r)===undefined));
  return pairs.concat([...available].map(l=>[undefined,l]));
}

// Manual pairing is one-to-one. Displaced layers stay visible as unmatched.
export function pairLayer(pairs,a,b) {
  const left=pairs.filter(([layer])=>layer);
  const right=pairs.map(([,layer])=>layer).filter(Boolean);
  const updated=left.map(([l,r])=>[l,l===a?b:r===b?undefined:r]);
  const used=new Set(updated.map(([,r])=>r));
  return updated.concat(right.filter(r=>!used.has(r)).map(r=>[undefined,r]));
}

function holes(layers,limit=Infinity,slots=false) {
  const points=[];
  for(const l of layers) if(l.kind==='Drill'&&l.context!=='MISC') for(const r of items(l)) {
    const slot=r.f.type==='stroke';
    if(r.clear||r.f.type!=='flash'&&!(slots&&slot)) continue;
    const {finished,nominal,tool}=holeDimensions(r.f,l,r.scale);
    const d=finished||nominal||tool;
    if(d>0) points.push([...r.centre,d,r.info.plating||'Unknown',slot]);
    if(points.length===limit) return points;
  }
  return points;
}

// Exact quarter turns avoid introducing rounding artefacts into identical plots.
const rotations=[[1,0],[0,1],[-1,0],[0,-1]];
export const rotationAxes=(rotation=0)=>rotations[rotation/90];
function rotate([x,y],rotation) {
  const [c,s]=rotationAxes(rotation);
  return [c*x-s*y,s*x+c*y];
}
export function rotateBounds([x,y,u,v],rotation) {
  const [l,b]=rotate([x,y],rotation),[r,t]=rotate([u,v],rotation);
  return [Math.min(l,r),Math.min(b,t),Math.max(l,r),Math.max(b,t)];
}

export function align(a,b,profileA,profileB,requested=0) {
  const left=profileA?featureBounds(profileA):boardBounds(a),right=profileB?featureBounds(profileB):boardBounds(b);
  const first=holes(a,80),second=holes(b,3000);
  const fit=angle=>{
    const bounds=rotateBounds(right,angle);
    const initial=[left[0]-bounds[0],left[1]-bounds[1]];
    const points=second.map(p=>[...rotate(p,angle),p[2]]);
    const best=drillVotes(first,points,initial);
    return {shift:best?.shift||initial,rotation:angle,votes:best?.n||0,
      source:best?'Drill positions':profileA&&profileB?'Profile corners':'Artwork bounds'};
  };
  if(requested!=='auto') return fit(requested);
  const base=fit(0);
  if(first.length<3||second.length<3||base.votes>=first.length*.9) return base;
  const [best,next]=[base,fit(90),fit(180),fit(270)].sort((x,y)=>y.votes-x.votes);
  // Ambiguous or sparse patterns retain the original orientation.
  return best.votes>=Math.max(3,first.length*.5)&&best.votes>next.votes*1.2?best:base;
}
function drillVotes(first,second,initial) {
  const votes=new Map();
  for(const p of first) for(const q of second) {
    if(Math.abs(p[2]-q[2])>.01) continue;
    const dx=p[0]-q[0],dy=p[1]-q[1],key=Math.round(dx*50)+'/'+Math.round(dy*50);
    const entry=votes.get(key)||{n:0,shift:[dx,dy]};
    if(entry.last!==p) {entry.n++;entry.last=p;}
    votes.set(key,entry);
  }
  let best;
  for(const entry of votes.values()) {
    if(entry.n<3) continue;
    if(!best||entry.n>best.n||entry.n===best.n&&distance(entry.shift,initial)<distance(best.shift,initial)) best=entry;
  }
  return best;
}

export function drillChanges(a,b,shift,rotation=0) {
  const first=holes(a,Infinity,true),second=holes(b,Infinity,true);
  const used=new Set(),changes=[];
  const box=([x,y,d])=>[x-d/2,y-d/2,x+d/2,y+d/2];
  const grid=new Map();
  for(const p of second) {
    const [x,y]=rotate(p,rotation);
    p[0]=x+shift[0];p[1]=y+shift[1];
    const k=Math.floor(p[0])+'/'+Math.floor(p[1]);
    if(!grid.has(k)) grid.set(k,[]);
    grid.get(k).push(p);
  }
  const rest=[];
  function match(p,radius) {
    const x=Math.floor(p[0]),y=Math.floor(p[1]);
    let best;
    for(let i=x-1;i<=x+1;i++) for(let j=y-1;j<=y+1;j++) for(const q of grid.get(i+'/'+j)||[]) {
      if(used.has(q)||p[4]!==q[4]) continue;
      const d=distance(p,q);
      if(d<=radius&&(!best||d<radius||Math.abs(p[2]-q[2])<Math.abs(p[2]-best[2])||
        p[2]===q[2]&&p[3]===q[3]&&p[3]!==best[3])) {radius=d;best=q;}
    }
    if(best) used.add(best);
    return best;
  }
  function compare(p,q,moved) {
    const change={bounds:union(box(p),box(q))};
    if(moved) {change.type='Moved';change.move=distance(p,q);}
    if(Math.abs(p[2]-q[2])>.001) {
      change.type??=p[4]?'Slot width':'Diameter';
      change.sizes=[p[2],q[2]];
    }
    if(p[3]!==q[3]) {change.type??='Plating';change.plating=[p[3],q[3]];}
    if(change.type) changes.push(change);
  }
  for(const p of first) {
    const q=match(p,.001);
    if(!q) rest.push(p);
    else compare(p,q,false);
  }
  for(const p of rest) {
    const q=match(p,1);
    if(q) compare(p,q,true);
    else changes.push({type:p[4]?'Removed slot':'Removed drill',bounds:box(p)});
  }
  for(const q of second) if(!used.has(q)) changes.push({type:q[4]?'Added slot':'Added drill',bounds:box(q)});
  return changes;
}

export function changeLabel(change,unit) {
  const length=v=>dimension(v,unit,4,true);
  const details=[];
  if(change.move) details.push(length(change.move));
  if(change.sizes) details.push(change.sizes.map(length).join(' → '));
  if(change.plating) details.push(change.plating.join(' → '));
  return [change.type,...details].join(' · ');
}

export function layerNotes(a,b) {
  const notes=[];
  if(a&&b) {
    if(a.kind==='Drill'&&b.kind==='Drill'&&span(a)!==span(b)) notes.push('Drill span · '+span(a)+' → '+span(b));
    if(a.kind!==b.kind||a.side!==b.side) notes.push([a.side,a.kind].filter(Boolean).join(' ')+' → '+[b.side,b.kind].filter(Boolean).join(' '));
    if(a.kind==='Copper'&&b.kind==='Copper'&&copperLayerNumber(a)!==copperLayerNumber(b)) {
      notes.push('Copper number · '+(copperLayerNumber(a)??'?')+' → '+(copperLayerNumber(b)??'?'));
    }
  }
  return notes;
}

function stackChanges(a,b) {
  const changes=[];
  function compare(title,x,y,key,label,dim=false) {
    const from=x?.[key],to=y?.[key];
    if(from===to||dim&&Math.abs(from-to)<1e-8) return;
    changes.push({title:title+label,from,to,dim});
  }
  compare('',a,b,'thickness','Board thickness',true);
  compare('',a,b,'finish','Finish');
  compare('',a,b,'copperCount','Copper count');
  const left=a?.rows||[],right=b?.rows||[];
  for(let i=0;i<Math.max(left.length,right.length);i++) {
    const x=left[i],y=right[i],title=(i+1)+' · '+(x?.name||y?.name||'Layer')+' · ';
    if(!x||!y) {changes.push({title:title+(x?'Removed':'Added'),from:x?.kind,to:y?.kind});continue;}
    for(const key of ['name','kind','material','dk','thickness','gapBelow']) {
      compare(title,x,y,key,({dk:'Dk',gapBelow:'gap below'})[key]||key,key==='thickness'||key==='gapBelow');
    }
  }
  return changes;
}

function records(step,shift,rotation=0) {
  const placements=new Map(),pins=new Map();
  attachNets([step]);
  for(const layer of step.layers) {
    if(layer.context==='MISC'||!['Components','Netlist','Copper','Drill'].includes(layer.kind)) continue;
    for(const r of items(layer,layer.features,[],{},false,!layer.placementRecords)) {
      const {component,pin,net}=r.info;
      if(r.clear||!component) continue;
      const [x,y]=rotate(r.centre,rotation),point=[x+shift[0],y+shift[1]];
      if(layer.placementRecords&&r.f.type==='flash') {
        if(!placements.has(component)) placements.set(component,[]);
        placements.get(component).push({point,side:layer.side,part:r.f.part});
      }
      if(pin&&net) {
        const key=JSON.stringify([component,pin]);
        if(!pins.has(key)) pins.set(key,{title:component+' · '+pin,point,nets:new Set()});
        pins.get(key).nets.add(net);
      }
    }
  }
  return {placements,pins};
}
const at=([x,y])=>[x,y,x,y];
const both=(x,y)=>x&&y?union(at(x.point),at(y.point)):at((x||y).point);
function metadata(a,b,shift,rotation) {
  const left=records(a,[0,0]),right=records(b,shift,rotation);
  const components=[],nets=[],notes=[];
  if(left.placements.size&&right.placements.size) {
    for(const ref of new Set([...left.placements.keys(),...right.placements.keys()])) {
      const remaining=[...right.placements.get(ref)||[]];
      const unmatched=[];
      // Repeated panel copies may be stored in a different order.
      for(const x of left.placements.get(ref)||[]) {
        const i=remaining.findIndex(y=>distance(x.point,y.point)<=.001);
        if(i<0) unmatched.push(x);
        else check(x,remaining.splice(i,1)[0]);
      }
      for(const x of unmatched) check(x,remaining.shift());
      for(const y of remaining) check(null,y);
      function check(x,y) {
        const labels=[];
        if(!x||!y) labels.push(x?'Removed':'Added');
        else {
          if(distance(x.point,y.point)>.001) labels.push('Moved');
          if(x.side!==y.side) labels.push(x.side+' → '+y.side);
          if(x.part!==y.part) labels.push((x.part||'?')+' → '+(y.part||'?'));
        }
        if(labels.length) components.push({title:ref,description:labels.join(' · '),bounds:both(x,y)});
      }
    }
  } else notes.push('Component placements unavailable on one or both boards.');
  if(left.pins.size&&right.pins.size) {
    for(const key of new Set([...left.pins.keys(),...right.pins.keys()])) {
      const x=left.pins.get(key),y=right.pins.get(key);
      const names=p=>p?[...p.nets].sort().join(', '):'Unassigned';
      if(names(x)!==names(y)) nets.push({title:(x||y).title,description:names(x)+' → '+names(y),bounds:both(x,y)});
    }
  } else notes.push('Named pin connections unavailable on one or both boards.');
  const stack=a.stackup&&b.stackup?stackChanges(a.stackup,b.stackup):[];
  if(!a.stackup||!b.stackup) notes.push('Stackup unavailable on one or both boards.');
  return {components,nets,stack,notes};
}

// Retain summaries only. The viewer requests one full overlay on demand.
export function compareBoard({pairs,first,second,profileA,profileB,shift,rotation,method},compare,progress=()=>{}) {
  const layers=pairs.map(([a,b],index)=>{
    progress('Comparing '+(index+1)+' / '+pairs.length+' · '+(a||b).name);
    if(!a||!b) return {index,status:a?'Removed':'Added'};
    const notes=layerNotes(a,b);
    try {
      const out=compare({a,b,profileA,profileB,shift,rotation,method,summary:true});
      const added=out.changes.filter(c=>c.type==='Added').length;
      const removed=out.changes.length-added,drills=out.drills?.length||0;
      const status=added||removed||drills||notes.length?'Changed':'Unchanged';
      return {index,status,added,removed,drills,notes};
    } catch(error) {
      return {index,status:'Unavailable',notes:[error.message||String(error)]};
    }
  });
  progress('Comparing board records…');
  return {layers,...metadata(first,second,shift,rotation)};
}
