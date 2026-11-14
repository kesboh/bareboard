import {emptyBounds, union} from './model.js';

const tolerance=.004;
function drillPoint(f) {
  if(f.type==='flash') return [f.x,f.y,f.ap.w];
  if(f.type==='stroke'&&f.path.length===2&&f.path[1].length===2) {
    const [a,b]=f.path;
    return [(a[0]+b[0])/2,(a[1]+b[1])/2,f.w,f.w+Math.hypot(b[0]-a[0],b[1]-a[1])];
  }
}

export function alignNetlist(netlist,layers) {
  const holes=netlist.features.filter(f=>f.holeDiameter>0);
  const drills=layers.filter(l=>l.kind==='Drill').flatMap(l=>l.features.map(drillPoint)).filter(Boolean);
  if(holes.length<4||drills.length<4) return;
  const drillBounds=emptyBounds(), netBounds=emptyBounds();
  const grid=new Map();
  const cell=v=>Math.floor(v/tolerance);
  for(const p of drills) {
    const [x,y]=p, key=cell(x)+','+cell(y);
    union(drillBounds,[x,y,x,y]);
    if(!grid.has(key)) grid.set(key,[]);
    grid.get(key).push(p);
  }
  for(const {x,y} of holes) union(netBounds,[x,y,x,y]);

  function verified(dx,dy) {
    const matches=new Set();
    for(const hole of holes) {
      const x=hole.x+dx,y=hole.y+dy;
      for(let i=cell(x)-1;i<=cell(x)+1;i++) for(let j=cell(y)-1;j<=cell(y)+1;j++) {
        for(const p of grid.get(i+','+j)||[]) {
          // Netlist exporters can report the overall slot length in the drill size field.
          const sizeMatches=Math.abs(p[2]-hole.holeDiameter)<=tolerance||
            (p[3]!==undefined&&Math.abs(p[3]-hole.holeDiameter)<=tolerance);
          if(sizeMatches&&Math.hypot(p[0]-x,p[1]-y)<=tolerance) matches.add(p);
        }
      }
    }
    return matches.size>=Math.max(4,Math.ceil(Math.max(holes.length,drills.length)*.9));
  }
  if(verified(0,0)) return netlist;
  const [left,bottom,right,top]=drillBounds.map((n,i)=>n-netBounds[i]);
  if(Math.abs(left-right)>2*tolerance||Math.abs(bottom-top)>2*tolerance) return;
  const dx=(left+right)/2,dy=(bottom+top)/2;
  if(!verified(dx,dy)) return;
  return {...netlist,features:netlist.features.map(f=>({...f,x:f.x+dx,y:f.y+dy})),offset:[dx,dy]};
}
