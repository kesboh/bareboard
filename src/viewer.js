import {boardBounds, featureBounds, overlaps, radians, TAU, transformedBounds} from './model.js';
import {Artwork, makePath, setLine} from './artwork.js';
import {placedFlash,drillReachesCopper,holeDimensions} from './board-details.js';
import {materialInverted} from './materials.js';
import {GUTTER, TILE, tileCamera, tileRect, viewportTiles} from './tile-renderer.js';
import {RenderQueue} from './render-queue.js';

const surface=()=>document.createElement('canvas');
const enabledLayers=st=>st.layers.filter(l=>st.solo?l===st.active:l.visible);
const overlayAccent='#f1c79b',overlayInk='#24170e';

function releaseArtwork({tiles,preview}) {
  for(const tile of tiles.values()) tile.image?.close?.();
  tiles.clear();
  preview?.image.close?.();
}

export class Viewer {
  constructor(canvas,minimap,readState,makeWorker) {
    this.canvas=canvas; this.ctx=canvas.getContext('2d');
    this.minimap=minimap; this.mctx=minimap.getContext('2d');
    this.readState=readState;
    this.queue=new RenderQueue(makeWorker,surface);
    this.geometry=new Artwork(surface);this.tiles=new Map();this.frame=0;
    this.grids=new Map();
    this.artworkEpoch=0;
    this.view={x:0,y:0,s:1,flip:false}; this.width=0; this.height=0;
    this.pickCanvas=surface(); this.pick=this.pickCanvas.getContext('2d');
  }
  resize() {
    const width=this.canvas.clientWidth, height=this.canvas.clientHeight;
    const dpr=Math.min(devicePixelRatio||1,2,Math.sqrt(6000000/Math.max(1,width*height)));
    if(width!==this.width||height!==this.height||dpr!==this.dpr) {
      const previousWidth=this.width, previousHeight=this.height;
      this.width=width; this.height=height; this.dpr=dpr;
      this.canvas.width=Math.round(width*dpr); this.canvas.height=Math.round(height*dpr);
      if(!previousWidth||!previousHeight) this.fit();
      else this.schedule();
    }
  }
  reset(layers,backdrop,{fit=true,stepIndex,importWorker}={}) {
    this.geometry.configure(layers,backdrop);
    const bounds=this.bounds=this.geometry.bounds,profile=this.profile=this.geometry.profile;
    const allBounds=bounds[0]===bounds[2]||bounds[1]===bounds[3]?boardBounds(layers):null;
    this.queue.reset({layers,backdrop,bounds,profile,allBounds,stepIndex},importWorker);
    this.pending=null;this.plan=null;this.clearArtwork();this.signature=null;this.layerSignature=null;
    if(fit) this.fit();
    else this.schedule();
  }
  fit() {
    const b=this.bounds;
    if(!b||!this.width||!this.height) return;
    const margin=Math.max(32,Math.min(100,this.width*.13));
    const usableHeight=this.height-(this.height>=440?172:105);
    this.view.x=(b[0]+b[2])/2; this.view.y=(b[1]+b[3])/2;
    this.view.s=Math.min(Math.max(40,this.width-2*margin)/Math.max(.01,b[2]-b[0]),Math.max(45,usableHeight)/Math.max(.01,b[3]-b[1]));
    this.baseline=this.view.s; this.schedule();
  }
  screen(x,y) {
    const {x:cx,y:cy,s,flip}=this.view;
    return [this.width/2+(x-cx)*s*(flip?-1:1),this.height/2-(y-cy)*s];
  }
  world(x,y) {
    const v=this.view;
    return [v.x+(x-this.width/2)/v.s*(v.flip?-1:1),v.y-(y-this.height/2)/v.s];
  }
  zoom(factor, x=this.width/2, y=this.height/2) {
    const p=this.world(x,y);
    this.view.s=Math.max(.0001,Math.min(90000,this.baseline*70,Math.max(this.baseline/18,this.view.s*factor)));
    const q=this.world(x,y);
    this.view.x+=p[0]-q[0]; this.view.y+=p[1]-q[1]; this.schedule();
  }
  pan(dx,dy) {
    this.view.x-=dx/this.view.s*(this.view.flip?-1:1);
    this.view.y+=dy/this.view.s; this.schedule();
  }
  schedule() {
    if(!this.frame) this.frame=requestAnimationFrame(()=>{this.frame=0;this.draw();});
  }
  grid(ctx,state) {
    if(!state.grid) return;
    const s=this.view.s;
    const unit=state.units==='in'?25.4:1;
    const desired=24/s/unit, base=10**Math.floor(Math.log10(desired));
    const minor=([1,2,5,10].find(v=>v*base>=desired)||10)*base*unit;
    const [x0,y0]=this.world(0,this.height),[x1,y1]=this.world(this.width,0);
    const bounds=[Math.min(x0,x1),y0,Math.max(x0,x1),y1];
    for(let i=Math.ceil(bounds[0]/minor);i*minor<bounds[2];i++) {
      const [x]=this.screen(i*minor,0);
      ctx.beginPath();ctx.moveTo(Math.round(x)+.5,0);ctx.lineTo(Math.round(x)+.5,this.height);
      ctx.strokeStyle=i%5===0?'#30302e':'#232322';ctx.stroke();
    }
    for(let i=Math.ceil(bounds[1]/minor);i*minor<bounds[3];i++) {
      const [,y]=this.screen(0,i*minor);
      ctx.beginPath();ctx.moveTo(0,Math.round(y)+.5);ctx.lineTo(this.width,Math.round(y)+.5);
      ctx.strokeStyle=i%5===0?'#30302e':'#232322';ctx.stroke();
    }
  }
  clearArtwork() {
    this.grids.clear();
    this.artworkEpoch++;
    releaseArtwork(this);
    this.preview=null;
    this.fallbackScale=null;
    this.discardOpacityUpdate();
  }
  discardOpacityUpdate() {
    if(!this.opacityUpdate) return;
    releaseArtwork(this.opacityUpdate);
    this.opacityUpdate=null;
  }
  requestArtwork(request,update=null) {
    this.pending=request;
    const epoch=this.artworkEpoch;
    const stillCurrent=()=>this.pending===request&&this.artworkEpoch===epoch&&
      (!update||this.opacityUpdate===update);
    const wanted=()=>stillCurrent()&&(request.overview||this.wanted.has(request.key));
    this.queue.request(request,result=>{
      const image=result?.image;
      if(this.pending!==request) {image?.close?.();return;}
      const current=stillCurrent();
      this.pending=null;
      const artwork=update||this;
      if(request.overview&&image&&current) {
        artwork.preview={image,camera:result.camera??request.camera,signature:request.signature};
      } else if(!request.overview&&(image||result?.empty)&&current) {
        artwork.tiles.set(request.key,{...request.tile,image});
        // Keep the existing pixel budget when fewer, larger tiles are cached.
        const limit=Math.max(72*TILE**2,this.wanted.size*this.plan.edge**2+8*TILE**2);
        let area=0;
        for(const tile of artwork.tiles.values()) area+=tile.edge**2;
        for(const [key,tile] of artwork.tiles) {
          if(area<=limit) break;
          if(this.wanted.has(key)) continue;
          tile.image?.close?.();
          area-=tile.edge**2;artwork.tiles.delete(key);
        }
      } else image?.close?.();
      if(current&&(image||result?.empty)) this.fillTiles();
      // A partial opacity replacement is invisible. Keep filling it without
      // repainting the old viewport for every incoming tile.
      if(!update||!current||this.opacityUpdate!==update||!this.pending) this.schedule();
    },wanted);
  }
  fillTiles() {
    const plan=this.plan;
    if(this.pending||!plan||plan.signature!==this.signature) return;
    const {x,y,s,flip}=this.view;
    if(plan.x!==x||plan.y!==y||plan.s!==s||plan.flip!==flip) return;
    const {signature,options,anchor,tiles,camera}=plan;
    let update=null;
    if(this.preview&&this.preview.signature!==signature) {
      // Finish one opacity value at a time. The next update uses the latest
      // slider position, so rapid input cannot starve the tile renderer.
      update=this.opacityUpdate??={signature,options,preview:null,tiles:new Map()};
    }
    const artwork=update||this;
    const style=update||plan;
    const request={signature:style.signature,options:style.options};
    if(!artwork.preview) {
      this.requestArtwork({...request,camera,overview:true},update);
      return;
    }
    const tile=tiles.find(t=>!artwork.tiles.has(t.key));
    if(tile) {
      this.requestArtwork({...request,camera:tileCamera(tile,anchor,flip),tile,key:tile.key},update);
    } else if(update) {
      // Swap all visible tiles together. The overview never replaces sharp
      // tiles on the main canvas during an opacity update.
      releaseArtwork(this);
      this.tiles=update.tiles;
      this.preview=update.preview;
      this.opacityUpdate=null;
      this.fallbackScale=tiles[0]?.s??null;
    }
  }
  drawArtwork(st) {
    const layers=enabledLayers(st);
    const layerSignature=[st.viewSide,this.view.flip,st.realistic,st.solo,...layers.map(l=>l.index)].join('/');
    const signature=layerSignature+'|'+layers.map(l=>l.opacity).join('/');
    const {ctx}=this,{width,height}=this.canvas,{x,y,flip}=this.view,scale=this.view.s*this.dpr;
    // RGBA transfers force readback. Target two tiles across the longer axis
    // at up to sqrt(2) oversampling, capped to bound work per worker request.
    const maxEdge=globalThis.bareboardPixelTransfer===true
      ? Math.min(1152,Math.max(TILE,64*Math.ceil(Math.max(width,height)/Math.SQRT2/64)))
      : TILE;
    if(this.layerSignature!==layerSignature||this.plan&&this.plan.maxEdge!==maxEdge) this.clearArtwork();
    if(this.preview?.signature===signature||
      (this.opacityUpdate?.options.visible.length===0&&this.opacityUpdate.signature!==signature)) this.discardOpacityUpdate();
    this.layerSignature=layerSignature;
    this.signature=signature;
    const visible=layers.filter(l=>l.opacity>0).map(l=>[l.index,l.opacity]);
    const m=this.miniTransform(),dir=flip?-1:1;
    const project=a=>({x:width/2+(a.x-x)*scale*dir,y:height/2+(y-a.y)*scale});
    const s=2**(Math.ceil(Math.log2(scale)*2)/2);
    // Pin the grid to the first viewport at this resolution. Panning must
    // reuse it, including when drawing an older resolution during a zoom.
    if(!this.grids.has(s)) {
      // A narrow board already fits in two rows or columns. Keep small
      // tiles so its empty margins don't require full-size readbacks.
      const [left,bottom,right,top]=this.bounds;
      const edge=Math.min(right-left,top-bottom)*s<=2*TILE?TILE:maxEdge;
      const anchor=edge===TILE?{x:m.x,y:m.y}:{
        x:m.x+Math.round((x-m.x)*s)/s,y:m.y+Math.round((y-m.y)*s)/s
      };
      this.grids.set(s,{anchor,edge});
    }
    const {anchor,edge}=this.grids.get(s);
    const origin=project(anchor);
    const tiles=viewportTiles(origin,s,scale,width,height,edge);
    this.wanted=new Set(tiles.map(t=>t.key));
    const options={visible,viewSide:st.viewSide,realistic:st.realistic,solo:st.solo,board:{demo:st.board.demo}};
    const camera={x:m.x,y:m.y,s:m.s*2,width:m.w*2,height:m.h*2,flip};
    this.plan={x,y,s:this.view.s,maxEdge,edge,flip,anchor,camera,tiles,options,signature};
    this.fillTiles();
    const ready=tiles.flatMap(t=>{
      const found=this.tiles.get(t.key);
      if(!found) return [];
      this.tiles.delete(t.key);this.tiles.set(t.key,found);
      return [found];
    });
    if(ready.length===tiles.length||ready.length&&!this.fallbackScale) this.fallbackScale=s;
    ctx.resetTransform();
    const drawTiles=(items,at=origin)=>items.map(tile=>{
      const rect=tileRect(tile,at,scale);
      if(tile.image) ctx.drawImage(tile.image,GUTTER,GUTTER,tile.edge,tile.edge,...rect);
      return rect;
    });
    const exclude=rects=>{
      if(!rects.length) return;
      ctx.beginPath();ctx.rect(0,0,width,height);
      for(const rect of rects) ctx.rect(...rect);
      ctx.clip('evenodd');
    };
    const rects=drawTiles(ready);
    if(ready.length===tiles.length) return;
    // Each pixel gets artwork from one resolution. Drawing a preview below a
    // transparent drill hole or mask would put artwork back into the opening.
    ctx.save();exclude(rects);
    if(this.fallbackScale&&this.fallbackScale!==s&&Math.abs(Math.log2(this.fallbackScale/s))<=2) {
      const grid=this.grids.get(this.fallbackScale),previous=project(grid.anchor);
      const older=viewportTiles(previous,this.fallbackScale,scale,width,height,grid.edge)
        .map(t=>this.tiles.get(t.key)).filter(Boolean);
      exclude(drawTiles(older,previous));
    }
    if(this.preview) {
      const {image,camera}=this.preview,k=scale/camera.s,w=camera.width*k,h=camera.height*k;
      ctx.drawImage(image,origin.x+(camera.x-anchor.x)*scale*dir-w/2,origin.y+(anchor.y-camera.y)*scale-h/2,w,h);
    }
    ctx.restore();
  }
  draw() {
    if(!this.width||!this.height||!this.bounds) return;
    const st=this.readState(),{ctx,width,height,dpr}=this;
    ctx.setTransform(dpr,0,0,dpr,0,0);ctx.fillStyle='#191919';ctx.fillRect(0,0,width,height);
    ctx.lineWidth=1;this.grid(ctx,st);
    this.drawArtwork(st);
    st.decorate?.(this);
    if(st.selection) {
      const b=st.selection.bounds;
      if(b?.every(Number.isFinite)) {
        const [x,y]=this.screen(b[0],b[3]),[x2,y2]=this.screen(b[2],b[1]);
        ctx.setTransform(dpr,0,0,dpr,0,0);ctx.strokeStyle='#f4f4f2';ctx.lineWidth=1;ctx.setLineDash([4,3]);
        ctx.strokeRect(Math.min(x,x2)-3,y-3,Math.max(6,Math.abs(x-x2))+6,Math.max(6,y2-y)+6);ctx.setLineDash([]);
      }
    }
    this.overlays(st);
    this.drawMini();
  }
  overlays(st) {
    const {ctx,dpr}=this;
    ctx.setTransform(dpr,0,0,dpr,0,0);
    const completed=st.dimensions?.length||0;
    for(let i=0;i<completed+(st.measure.length?1:0);i++) {
      const measure=i===completed?st.measure:st.dimensions[i];
      const [a,end]=measure,b=end||st.snap?.point||st.cursor;
      const [x,y]=this.screen(...a);
      ctx.strokeStyle=ctx.fillStyle=overlayAccent;
      ctx.lineWidth=1.5;
      if(b) {
        const [xx,yy]=this.screen(...b);
        ctx.beginPath();ctx.moveTo(x,y);ctx.lineTo(xx,yy);
        ctx.strokeStyle=overlayInk;ctx.lineWidth=3.5;ctx.stroke();
        ctx.strokeStyle=overlayAccent;ctx.lineWidth=1.5;ctx.stroke();
        ctx.beginPath();ctx.arc(xx,yy,3.4,0,TAU);ctx.fill();
        const val=Math.hypot(a[0]-b[0],a[1]-b[1])/(st.units==='in'?25.4:1);
        const text=val.toFixed(st.units==='in'?4:3)+' '+st.units;
        ctx.font='12px Consolas,monospace';const w=ctx.measureText(text).width+18;
        const lx=(x+xx-w)/2, ly=(y+yy)/2-23;
        ctx.beginPath();ctx.roundRect(lx,ly,w,22,5);ctx.fillStyle=overlayInk;ctx.fill();ctx.stroke();
        ctx.fillStyle=overlayAccent;ctx.fillText(text,lx+9,ly+15);
      }
      ctx.beginPath();ctx.arc(x,y,3.4,0,TAU);ctx.fill();
    }
    if(st.snap) {
      const [x,y]=this.screen(...st.snap.point);
      ctx.strokeStyle='#7af1d1';ctx.lineWidth=1.5;
      ctx.strokeRect(x-5,y-5,10,10);
      ctx.font='12px Segoe UI, sans-serif';
      ctx.fillStyle='#161918';ctx.fillRect(x+10,y-21,ctx.measureText(st.snap.type).width+12,19);
      ctx.fillStyle='#7af1d1';ctx.fillText(st.snap.type,x+16,y-7);
    }
    if(st.hideScale) return;
    const pixelLimit=this.width<590?75:110, unit=st.units==='in'?25.4:1;
    const value=pixelLimit/this.view.s/unit, exp=10**Math.floor(Math.log10(value));
    const n=([5,2,1].find(v=>v*exp<=value)||1)*exp, w=n*this.view.s*unit;
    const x=24,y=this.height-28;
    ctx.lineWidth=1;ctx.strokeStyle='#878580';ctx.fillStyle='#b6b4af';ctx.font='11px Consolas,monospace';
    ctx.fillText(Number(n.toPrecision(4))+' '+st.units,x,y-8);
    ctx.beginPath();ctx.moveTo(x,y-4);ctx.lineTo(x,y);ctx.lineTo(x+w,y);ctx.lineTo(x+w,y-4);ctx.stroke();
  }
  miniTransform() {
    const w=this.minimap.width,h=this.minimap.height;
    const b=this.bounds,s=Math.min((w-24)/Math.max(.001,b[2]-b[0]),(h-20)/Math.max(.001,b[3]-b[1]));
    return {s,x:(b[0]+b[2])/2,y:(b[1]+b[3])/2,w,h,dir:this.view.flip?-1:1};
  }
  drawMini() {
    if(!this.minimap.offsetWidth) return;
    const m=this.miniTransform(),c=this.mctx;
    c.fillStyle='#191919';c.fillRect(0,0,m.w,m.h);
    if(this.preview) {
      const {image,camera}=this.preview,k=m.s/camera.s,w=camera.width*k,h=camera.height*k;
      c.drawImage(image,m.w/2+(camera.x-m.x)*m.s*m.dir-w/2,m.h/2+(m.y-camera.y)*m.s-h/2,w,h);
    }
    const b=[this.world(0,this.height),this.world(this.width,0)];
    const left=m.w/2+(b[0][0]-m.x)*m.s*m.dir, top=m.h/2-(b[1][1]-m.y)*m.s;
    const x=Math.max(2,left),y=Math.max(2,top),w=Math.min(m.w-2,left+this.width/this.view.s*m.s)-x,h=Math.min(m.h-2,top+this.height/this.view.s*m.s)-y;
    if(w>0&&h>0) {
      c.strokeStyle=overlayInk;c.lineWidth=3;c.strokeRect(x,y,w,h);
      c.strokeStyle=overlayAccent;c.lineWidth=1;c.strokeRect(x,y,w,h);
    }
  }
  miniPan(x,y) {
    const m=this.miniTransform();
    this.view.x=m.x+(x-m.w/2)/m.s*m.dir;this.view.y=m.y-(y-m.h/2)/m.s;this.schedule();
  }

  flashesAt(point,layers,tolerance=.005) {
    const found=[];
    function search(geometry,layer,features,p,parents) {
      const radius=tolerance/parents.reduce((scale,f)=>scale*Math.abs(f.scale??1),1);
      const clip=[p[0]-radius,p[1]-radius,p[0]+radius,p[1]+radius];
      const indices=geometry.featureQuery(features,clip);
      for(let i=0;i<(indices??features).length;i++) {
        const f=features[indices?indices[i]:i];
        if(f.clear) continue;
        if(f.type==='group'&&overlaps(featureBounds(f),clip)) {
          search(geometry,layer,f.children,inversePoint(p,f),[f,...parents]);
        } else if(f.type==='flash'&&Math.abs(f.x-p[0])<=radius&&Math.abs(f.y-p[1])<=radius) {
          const placed=placedFlash(f,parents);
          if(Math.hypot(placed.centre[0]-point[0],placed.centre[1]-point[1])<=tolerance) found.push({f,layer,...placed});
        }
      }
    }
    for(const layer of layers) search(this.geometry,layer,layer.features,point,[]);
    return found;
  }

  hit(x,y,mode) {
    const p=this.world(x,y), pad=4/this.view.s;
    const st=this.readState(), active=st.active;
    const visited=enabledLayers(st).filter(l=>l.opacity>0)
      .sort((a,b)=>Number(b===active)-Number(a===active)||this.geometry.paintRank(b,st)-this.geometry.paintRank(a,st));
    // Search backwards in paint order. A clear hit stops this layer only.
    const cleared=Symbol('cleared');
    const search=(features,p,stack=[],inherited={},inverted=false,radius=pad)=>{
      const clip=[p[0]-radius,p[1]-radius,p[0]+radius,p[1]+radius];
      const indices=this.geometry.featureQuery(features,clip);
      for(let i=(indices??features).length-1;i>=0;i--) {
        const result=recurse(features[indices?indices[i]:i],p,stack,inherited,inverted,radius,clip);
        if(result) return result;
      }
    };
    const ctx=this.pick;
    function recurse(f,p,stack,inherited,inverted,radius,clip) {
      const b=featureBounds(f);
      if(!overlaps(b,clip)) return;
      const clear=Boolean(f.clear)!==inverted;
      const trans=f.type==='group'||f.type==='flash'||f.type==='text';
      const info={...inherited};
      for(const key of ['net','component','pin','plating','tool']) if(f[key]) info[key]=f[key];
      if(trans) p=inversePoint(p,f);
      if(f.type==='group') {
        return search(f.children,p,[f,...stack],info,clear,radius/Math.abs(f.scale??1));
      }
      const result=()=>clear?cleared:{f,info,parents:stack,bounds:stack.reduce((bounds,transform)=>transformedBounds(bounds,transform),b)};
      if(f.type==='text') return result();
      if(f.ap?.features) {
        // Compound apertures are composited in isolation. Their transparent
        // parts leave any earlier artwork on the layer intact.
        const coverage=search(f.ap.features,p,[],{},false,0);
        if(coverage&&coverage!==cleared) return result();
        return;
      }
      if(f.type==='stroke'&&!f.ap&&!f.w) return;
      makePath(ctx,f);
      if(f.type==='stroke'&&!f.ap) setLine(ctx,{...f,w:f.w+(clear?0:2*radius)});
      const hit=f.type==='stroke'&&!f.ap ? ctx.isPointInStroke(...p) : ctx.isPointInPath(...p,f.type==='stroke'?'nonzero':'evenodd');
      if(hit) return result();
    }
    if(mode==='net') {
      const probe=(layer,point,radius=0)=>{
        const result=search(layer.features,point,[],{},false,radius);
        return result&&result!==cleared?{...result,layer,point}:undefined;
      };
      return netTarget(visited.filter(l=>l.context!=='MISC'),p,pad,probe,st.layers,this.profile,ctx);
    }
    for(const layer of visited) {
      let result=search(layer.features,p);
      // A nearby trace's pick tolerance can overlap a pad at low zoom.
      // Prefer the feature directly under the pointer on this layer.
      if(result?.f?.type==='stroke'&&!result.f.ap) result=search(layer.features,p,[],{},false,0)??result;
      if(result&&result!==cleared) return {...result,layer};
    }
  }
}

// Only electrical layers participate. A mask opening, legend or paste flash
// above the pad must not absorb the click. Prefer exact hits to nearby lines.
function netTarget(layers,point,pad,probe,all,profile,ctx) {
  let drill;
  for(const layer of layers) {
    if(layer.kind!=='Drill'&&layer.kind!=='Netlist') continue;
    const hit=probe(layer,point);
    if(hit?.info.net) return hit;
    if(layer.kind==='Drill'&&hit) drill??=hit;
  }
  const copper=layers.filter(l=>l.kind==='Copper');
  let points=[point],stack;
  if(drill&&drill.f.type==='flash'&&drill.info.plating!=='Non-plated'&&
    (drill.info.plating==='Plated'||drill.f.via||drill.f.microvia)&&drill.layer.subtype!=='BACKDRILL') {
    // A via centre falls in the drilled void. Probe just beyond the wall.
    const {centre:[x,y],scale}=placedFlash(drill.f,drill.parents);
    const {finished,nominal,tool}=holeDimensions(drill.f,drill.layer,scale);
    const d=(finished||nominal||tool)/2+.003;
    if(d>0) {
      points=[[x+d,y],[x-d,y],[x,y+d],[x,y-d]];
      stack=all.filter(l=>l.kind==='Copper');
    }
  }
  for(const layer of copper) {
    if(stack&&!drillReachesCopper(drill.layer,layer,stack)) continue;
    const inverse=materialInverted(layer),mask=layer.layerProfile||profile;
    for(const p of points) {
      const hit=probe(layer,p);
      if(!inverse&&hit) return hit;
      if(inverse&&!hit&&mask) {
        makePath(ctx,mask);
        if(ctx.isPointInPath(...p,'evenodd')) return {layer,point:p};
      }
    }
  }
  if(!drill) for(const layer of copper) {
    if(materialInverted(layer)) continue;
    const near=probe(layer,point,pad);
    if(near?.info.net) return near;
  }
}

function inversePoint(p,f) {
  const dx=p[0]-f.x,dy=p[1]-f.y,angle=radians(f.angle||0),s=f.scale??1;
  const cos=Math.cos(angle),sin=Math.sin(angle);
  return [(dx*cos+dy*sin)/s*(f.mx?-1:1),(-dx*sin+dy*cos)/s*(f.my?-1:1)];
}
