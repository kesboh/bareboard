import {polygons,insidePlot} from './plots.js';
import {drillReachesCopper} from './board-details.js';
import {viaDelay} from './signal-stack.js';

const limit=140000,block=32;
const tooLarge=Symbol('mesh budget');

// Scan the final polygon (including clearances and drill voids) at cell centres.
// Each connected piece gets a separate grid so small gaps between islands
// cannot become accidental bridges, even at the coarsest resolution.
function raster(paths,x0,y0,h,nx,ny) {
  const cuts=Array.from({length:ny},()=>[]);
  for(const path of paths) {
    let [u,v]=path.at(-1);
    for(const [x,y] of path) {
      const start=Math.ceil((Math.min(y,v)-y0)/h-.5),end=Math.ceil((Math.max(y,v)-y0)/h-.5);
      for(let j=start;j<end;j++) cuts[j].push((u+(x-u)*(y0+(j+.5)*h-v)/(y-v)-x0)/h);
      u=x;v=y;
    }
  }
  const pixels=new Int32Array(nx*ny);
  cuts.forEach((row,j)=>{
    row.sort((a,b)=>a-b);
    for(let k=1;k<row.length;k+=2) pixels.fill(1,j*nx+Math.ceil(row[k-1]-.5),j*nx+Math.ceil(row[k]-.5));
  });
  return pixels;
}

// A summed area table lets the quadtree skip large empty regions and merge
// interior cells in constant time. Keep a collar of fine cells along edges
// and around injection points to resolve necks and current spreading.
function tile(piece,i,h,contacts,cells,edges) {
  const [x0,y0,x1,y1]=piece.bounds;
  const size=d=>block*Math.ceil(d/(h*block));
  const nx=size(x1-x0),ny=size(y1-y0);
  if(nx*ny>14000000||!nx||!ny) throw tooLarge;
  const pixels=raster(polygons(piece.paths),x0,y0,h,nx,ny);
  const stride=nx+1,sums=new Int32Array(stride*(ny+1));
  for(let y=0;y<ny;y++) {
    let sum=0;
    for(let x=0;x<nx;x++) {
      sum+=pixels[y*nx+x];
      sums[(y+1)*stride+x+1]=sums[y*stride+x+1]+sum;
    }
  }
  const area=(x,y,w)=>sums[(y+w)*stride+x+w]-sums[y*stride+x+w]-sums[(y+w)*stride+x]+sums[y*stride+x];
  const start=cells.length;
  function split(x,y,w,near) {
    const n=area(x,y,w);
    if(!n) return;
    const half=w/2,cx=x0+(x+half)*h,cy=y0+(y+half)*h;
    if(w>1) {
      const close=near.filter(c=>Math.max(Math.abs(c.x-cx),Math.abs(c.y-cy))<=c.radius+w*h);
      if(close.length||x<w||y<w||x+2*w>nx||y+2*w>ny||area(x-w,y-w,3*w)!==9*w*w) {
        split(x,y,half,close);split(x+half,y,half,close);
        split(x,y+half,half,close);split(x+half,y+half,half,close);
        return;
      }
    }
    if(cells.length>=limit) throw tooLarge;
    const id=cells.length;
    cells.push({x:cx,y:cy,w:w*h,i,node:id});
    for(let j=y;j<y+w;j++) pixels.fill(id+1,j*nx+x,j*nx+x+w);
  }
  for(let y=0;y<ny;y+=block) for(let x=0;x<nx;x+=block) split(x,y,block,contacts);

  // Only positive faces, once each. A coarse face can have several fine
  // neighbours. Conductance uses shared length / normal centre separation.
  for(let a=start;a<cells.length;a++) {
    const c=cells[a],w=Math.round(c.w/h);
    const x=Math.round((c.x-x0)/h-w/2),y=Math.round((c.y-y0)/h-w/2);
    function face(axis,pos,step) {
      let j=0;
      while(j<w) {
        const first=j,b=pixels[pos+j*step]-1;
        do {j++;} while(j<w&&pixels[pos+j*step]===b+1);
        if(b<0) continue;
        let ratio=2*(j-first)*h/(c.w+cells[b].w);
        // At a 2:1 transition the two oblique links to a coarse centre
        // already conduct tangentially. Subtract their series conductance
        // from the shared fine edge, preserving linear potential gradients.
        if(c.w===cells[b].w) {
          const across=axis?nx:1;
          for(const side of [-1,w]) {
            const id=pixels[pos+side*step]-1;
            if(id>=0&&cells[id].w===2*c.w&&pixels[pos+side*step-across]===id+1) ratio-=1/3;
          }
        }
        edges.push({a,b,ratio});
      }
    }
    if(x+w<nx) face(0,y*nx+x+w,nx);
    if(y+w<ny) face(1,(y+w)*nx+x,1);
  }
  for(const c of contacts) {
    const u=(c.x-x0)/h,v=(c.y-y0)/h,r=c.radius/h;
    const ids=[];
    for(let y=Math.max(0,Math.floor(v-r-2));y<Math.min(ny,v+r+2);y++) {
      for(let x=Math.max(0,Math.floor(u-r-2));x<Math.min(nx,u+r+2);x++) {
        const id=pixels[y*nx+x]-1;
        if(id<0) continue;
        const d=Math.hypot(x+.5-u,y+.5-v);
        if(c.ring?Math.abs(d-r)<=1.1:d<=Math.max(.75,r)) ids.push(id);
      }
    }
    if(!ids.length) throw Error('Contact below mesh resolution. Check the pad, drill and copper geometry.');
    c.cell=ids[0];
    for(const id of ids) join(cells,id,c.cell);
  }
}

// Overlapping equipotentials (e.g. stacked blind vias) share one node.
function representative(cells,id) {
  while(cells[id].node!==id) {
    cells[id].node=cells[cells[id].node].node;
    id=cells[id].node;
  }
  return id;
}
function join(cells,a,b) {
  cells[representative(cells,a)].node=representative(cells,b);
}

function mesh(pieces,holes,ports,copper,stack,plating,h) {
  const cells=[],edges=[];
  const contacts=new Map([...pieces].map(p=>[p,[]]));
  const barrels=new Map();
  for(const hole of holes) {
    const [x,y]=hole.centre,radius=hole.diameter/2,d=radius+.003;
    const rings=[];
    for(const piece of pieces) {
      const [l,b,r,t]=piece.bounds;
      if(l>x+d||b>y+d||r<x-d||t<y-d||!drillReachesCopper(hole.layer,piece.layer,copper)) continue;
      if(![[x+d,y],[x-d,y],[x,y+d],[x,y-d]].some(p=>insidePlot(p,piece.paths))) continue;
      const ring={x,y,radius,ring:true,piece,i:copper.indexOf(piece.layer)};
      contacts.get(piece).push(ring);
      rings.push(ring);
    }
    barrels.set(hole,rings.sort((a,b)=>a.i-b.i));
  }
  const terminals=ports.map(({piece,pin,hole})=>{
    const ring=barrels.get(hole)?.find(r=>r.piece===piece);
    if(ring) return ring;
    const opening=hole?.diameter||pin.opening;
    const contact={x:pin.x,y:pin.y,radius:opening?opening/2:pin.radius,ring:!!opening};
    contacts.get(piece).push(contact);
    return contact;
  });
  for(const [piece,local] of contacts) tile(piece,copper.indexOf(piece.layer),h,local,cells,edges);
  for(const [hole,rings] of barrels) {
    for(let j=1;j<rings.length;j++) {
      const a=rings[j-1],b=rings[j];
      if(a.i===b.i) {join(cells,a.cell,b.cell);continue;}
      const area=Math.PI*plating*(hole.diameter+plating);
      const length=viaDelay(stack,a.i,b.i).length;
      const via={x:a.x,y:a.y,from:a.i,to:b.i,diameter:hole.diameter,area,length};
      edges.push({a:a.cell,b:b.cell,via});
    }
  }
  // Collapse each equipotential pad contact and each via wall on a foil.
  for(let id=0;id<cells.length;id++) cells[id].node=representative(cells,id);
  const nodes=new Map();
  for(const cell of cells) {
    if(!nodes.has(cell.node)) nodes.set(cell.node,nodes.size);
    cell.node=nodes.get(cell.node);
  }
  const pins=terminals.map(c=>cells[c.cell].node);
  if(new Set(pins).size!==pins.length) throw Error('Overlapping terminals. Choose distinct pads.');
  const parent=Int32Array.from({length:nodes.size},(_,i)=>i);
  function root(i) {
    while(i!==parent[i]) {parent[i]=parent[parent[i]];i=parent[i];}
    return i;
  }
  const branches=edges.filter(e=>{
    const a=cells[e.a],b=cells[e.b];
    if(a.node===b.node) return false;
    parent[root(a.node)]=root(b.node);
    e.u=a.node;e.v=b.node;
    // A / length in mm, including the cylindrical plating cross-section.
    e.shape=e.via?e.via.area/e.via.length:stack[a.i].thickness*e.ratio;
    return true;
  });
  const live=new Set(pins.filter((_,j)=>ports[j].source).map(root));
  if(pins.some(p=>!live.has(root(p)))) throw Error('No resolved path to a source. Check narrow gaps, drill spans and plating.');
  // Isolated raster slivers have no reference potential. Omit them.
  const active=Array.from(parent,(_,i)=>live.has(root(i)));
  return {cells,branches,pins,vias:branches.filter(e=>e.via&&active[e.u]).map(e=>e.via),active,h};
}

export function powerMesh(index,copper,{sources,loads,stack,plating},warnings) {
  const groups=new Set(),ports=[];
  for(const row of [...sources,...loads]) for(const pin of row.pins) {
    const layer=copper[pin.i];
    const hit=layer&&index.contact(layer,[pin.x,pin.y],pin.opening);
    if(!hit) throw Error('No copper at '+pin.label+'. Check pad access and drill layers.');
    const source=sources.includes(row);
    if(source) groups.add(hit.group);
    else if(!groups.has(hit.group)) throw Error(pin.label+' has no copper path to a source. Check plating and drill spans.');
    ports.push({piece:hit.piece,hole:hit.hole,pin,source});
  }
  const pieces=new Set(),holes=new Set();
  for(const g of groups) {
    if(g.metadata.nets.length>1) warnings.push('Copper also carries other net names. Verify shorts or net ties before relying on results.');
    for(const p of g.pieces) pieces.add(p);
    for(const hole of g.holes) holes.add(hole);
  }
  if([...holes].some(h=>!h.layer.span&&!(h.layer.from&&h.layer.to))) warnings.push('Unspecified plated spans assumed through.');
  let h=.02;
  while(h<=.32) {
    try {
      const result=mesh(pieces,holes,ports,copper,stack,plating,h);
      if(h>.02) warnings.push('Large mesh. Features near or below '+Math.round(h*1000)+' µm may be lost or bridged.');
      if(result.active.includes(false)) warnings.push('Isolated mesh fragments omitted. Check narrow copper paths.');
      return result;
    } catch(error) {
      if(error!==tooLarge) throw error;
      h*=2;
    }
  }
  throw Error('Copper exceeds the interactive mesh budget.');
}
