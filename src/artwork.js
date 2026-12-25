import {arcAngles, boardBounds, emptyBounds, featureBounds, localPoint, overlaps, radians, TAU, union} from './model.js';
import {materialSwatches, materialInverted, profileBounds, profileRegion} from './materials.js';
import {SpatialIndex} from './spatial.js';

const covers=(a,b)=>a[0]<=b[0]&&a[1]<=b[1]&&a[2]>=b[2]&&a[3]>=b[3];
function groupClip([a,b,c,d],f) {
  const t=radians(f.angle||0),s=f.scale??1,co=Math.cos(t)/s,si=Math.sin(t)/s;
  const corners=[[a,b],[a,d],[c,b],[c,d]].map(([x,y])=>[
    ((x-f.x)*co+(y-f.y)*si)*(f.mx?-1:1), (-(x-f.x)*si+(y-f.y)*co)*(f.my?-1:1)
  ]);
  return [Math.min(...corners.map(p=>p[0])),Math.min(...corners.map(p=>p[1])),Math.max(...corners.map(p=>p[0])),Math.max(...corners.map(p=>p[1]))];
}
export function appendPath(ctx, points, close=false) {
  if(!points.length) return;
  ctx.moveTo(points[0][0],points[0][1]);
  for(let i=1;i<points.length;i++) {
    const p=points[i];
    if(p.length>=5) {
      const [a,b]=arcAngles(points[i-1],p);
      const r=Math.hypot(points[i-1][0]-p[2],points[i-1][1]-p[3]);
      if(r>0) ctx.arc(p[2],p[3],r,a,b,p[4]);
    }
    ctx.lineTo(p[0],p[1]);
  }
  if(close) ctx.closePath();
}
function aperturePath(ctx, ap, cx=0, cy=0) {
  const {shape,w,h}=ap;
  if(!(w>0&&h>0)) return;
  const x=w/2, y=h/2;
  if(shape==='circle') { ctx.moveTo(cx+x,cy); ctx.arc(cx,cy,x,0,TAU); }
  else if(shape==='rect') {
    if(ap.r>0) ctx.roundRect(cx-x,cy-y,w,h,Math.min(x,y,ap.r));
    else ctx.rect(cx-x,cy-y,w,h);
  }
  else if(shape==='poly') {
    for(let i=0;i<ap.n;i++) {
      const a=radians(ap.angle||0)+TAU*i/ap.n;
      if(i) ctx.lineTo(cx+x*Math.cos(a),cy+y*Math.sin(a));
      else ctx.moveTo(cx+x*Math.cos(a),cy+y*Math.sin(a));
    }
    ctx.closePath();
  } else if(shape==='chamfer') {
    const cut=Math.min(x,y,ap.cut||0);
    appendPath(ctx,[[cx-x+cut,cy-y],[cx+x-cut,cy-y],[cx+x,cy-y+cut],[cx+x,cy+y-cut],[cx+x-cut,cy+y],[cx-x+cut,cy+y],[cx-x,cy+y-cut],[cx-x,cy-y+cut]],true);
  }
  if(ap.hole>0) { ctx.moveTo(cx+ap.hole/2,cy); ctx.arc(cx,cy,ap.hole/2,0,TAU); }
  if(ap.squareHole>0) ctx.rect(cx-ap.squareHole/2,cy-ap.squareHole/2,ap.squareHole,ap.squareHole);
  if(ap.rectHole?.w>0&&ap.rectHole?.h>0) aperturePath(ctx,ap.rectHole,cx,cy);
}
function hull(points) {
  const sorted=points.sort((a,b)=>a[0]-b[0]||a[1]-b[1]);
  const cross=(a,b,c)=>(b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0]);
  const half=points=>{
    const out=[];
    for(const p of points) {
      while(out.length>=2&&cross(out.at(-2),out.at(-1),p)<=0) out.pop();
      out.push(p);
    }
    return out.slice(0,-1);
  };
  return [...half(sorted),...half(sorted.reverse())];
}
function setTransform(ctx,f) {
  ctx.translate(f.x,f.y); ctx.rotate(radians(f.angle||0));
  ctx.scale((f.mx?-1:1)*(f.scale??1),(f.my?-1:1)*(f.scale??1));
}
export function setLine(ctx,f) {
  ctx.lineWidth=Math.max(f.w,.00001); ctx.lineCap=f.cap||'round'; ctx.lineJoin='round';
}
export function makePath(ctx,f) {
  ctx.beginPath();
  appendFeaturePath(ctx,f);
}
function appendFeaturePath(ctx,f) {
  if(f.type==='flash') aperturePath(ctx,f.ap);
  else if(f.type==='region') for(const path of f.paths) appendPath(ctx,path,true);
  else if(f.type==='stroke') {
    if(f.ap) {
      const w=f.ap.w/2, h=f.ap.h/2;
      for(let i=1;i<f.path.length;i++) {
        const corners=[[-w,-h],[-w,h],[w,-h],[w,h]];
        const polygon=hull([f.path[i-1],f.path[i]].flatMap(([x,y])=>corners.map(([a,b])=>localPoint(a,b,{...f,x,y}))));
        appendPath(ctx,polygon,true);
      }
    } else appendPath(ctx,f.path);
  }
}

export class Artwork {
  constructor(createSurface) {
    this.createSurface=createSurface;
    this.resetGeometry();
  }
  resetGeometry() {
    this.compound=new WeakMap();this.compoundBounds=new WeakMap();this.spatial=new WeakMap();
    this.regionPaths=new WeakMap();this.regionPoints=0;
  }
  regionPath(feature) {
    if(typeof Path2D!=='function') return null;
    const cached=this.regionPaths.get(feature);
    if(cached) return cached;
    const points=feature.paths.reduce((n,path)=>n+path.length,0);
    if(this.regionPoints+points>300000) return null;
    const path=new Path2D();
    appendFeaturePath(path,feature);
    this.regionPaths.set(feature,path);this.regionPoints+=points;
    return path;
  }
  applyRegion(ctx,feature,operation='fill') {
    const path=this.regionPath(feature);
    if(path) ctx[operation](path,'evenodd');
    else {makePath(ctx,feature);ctx[operation]('evenodd');}
  }
  configure(layers,backdrop,bounds,profile) {
    this.profile=bounds?profile:backdrop||profileRegion(layers);
    this.layers=layers;this.allBounds=null;
    const physical=layers.filter(l=>l.kind!=='Other'&&l.context!=='MISC');
    this.bounds=bounds||(this.profile?profileBounds(this.profile):boardBounds(physical.length?physical:layers,true));
    this.resetGeometry();
  }
  cache() {
    return {canvas:this.createSurface(),cutter:this.createSurface(),buffers:new Map(),pool:[]};
  }
  featureQuery(features,clip) {
    if(features.length<768) return null;
    const record=this.featureRecord(features);
    if(covers(clip,record.bounds)) return null;
    if(!overlaps(record.bounds,clip)) return [];
    record.index??=new SpatialIndex(features,record.bounds);
    return record.index.query(clip);
  }
  featureRecord(features) {
    let record=this.spatial.get(features);
    if(!record) {
      record={bounds:boardBounds([{features}])};
      this.spatial.set(features,record);
    }
    return record;
  }
  *layerExtent(layers) {
    const bounds=emptyBounds();
    for(const layer of layers) {
      if(layer.features.length) union(bounds,(yield* this.featureRecordSlices(layer.features)).bounds);
      if(layer.layerProfile) union(bounds,featureBounds(layer.layerProfile));
    }
    return bounds;
  }
  *featureRecordSlices(features) {
    let record=this.spatial.get(features);
    if(!record) {
      const bounds=emptyBounds();
      for(let i=0;i<features.length;i++) {
        union(bounds,featureBounds(features[i]));
        if((i&63)===63) yield;
      }
      record={bounds};this.spatial.set(features,record);
    }
    return record;
  }
  paint(ctx,f,drawScale,clip=null,inverted=false) {
    if(clip && !overlaps(featureBounds(f),clip)) return;
    const clear=Boolean(f.clear)!==inverted;
    if(f.type==='group') {
      ctx.save(); setTransform(ctx,f);
      this.paintFeatures(ctx,f.children,drawScale*(f.scale??1),clip&&groupClip(clip,f),clear);
      ctx.restore(); return;
    }
    if(f.type==='stroke'&&!f.ap&&f.w===0) return;
    const operator=clear?'destination-out':'source-over';
    if(ctx.globalCompositeOperation!==operator) ctx.globalCompositeOperation=operator;
    if(f.type==='flash'&&!f.ap.features&&!f.angle&&!f.mx&&!f.my&&(f.scale??1)===1) {
      ctx.beginPath();aperturePath(ctx,f.ap,f.x,f.y);ctx.fill('evenodd');
    } else if(f.type==='flash') {
      ctx.save(); setTransform(ctx,f);
      if(f.ap.features) {
        const bitmap=this.compoundBitmap(ctx,f.ap,drawScale*(f.scale??1));
        if(bitmap) ctx.drawImage(bitmap.canvas,bitmap.x,bitmap.y,bitmap.w,bitmap.h);
      } else { makePath(ctx,f); ctx.fill('evenodd'); }
      ctx.restore();
    } else if(f.type==='text') {
      ctx.save(); setTransform(ctx,f);
      ctx.scale(1,-1);ctx.font=f.h+'px ' + (f.font||'Consolas, monospace');
      ctx.textBaseline='alphabetic';ctx.fillText(f.text,0,0);ctx.restore();
    } else if(f.type==='region') this.applyRegion(ctx,f);
    else {
      makePath(ctx,f);
      if(f.type==='stroke'&&!f.ap) {
        setLine(ctx,f);
        if(f.minPixels) ctx.lineWidth=Math.max(ctx.lineWidth,f.minPixels/drawScale);
        ctx.stroke();
      }
      else ctx.fill('nonzero');
    }
  }
  paintFeatures(ctx,features,scale,clip,inverted=false) {
    const indices=clip&&this.featureQuery(features,clip);
    if(indices) for(const i of indices) this.paint(ctx,features[i],scale,clip,inverted);
    else for(const f of features) this.paint(ctx,f,scale,clip,inverted);
  }
  compoundBitmap(ctx,ap,drawScale) {
    let b=this.compoundBounds.get(ap);
    if(!b) {
      b=featureBounds({type:'flash',x:0,y:0,ap});
      this.compoundBounds.set(ap,b);
    }
    if(!b.every(Number.isFinite)) return null;
    const w=Math.max(.0001,b[2]-b[0]),h=Math.max(.0001,b[3]-b[1]);
    const scale=Math.min(3070/Math.max(w,h),Math.max(1,Math.pow(2,Math.ceil(Math.log2(drawScale)))));
    const color=ctx.fillStyle+'|'+ctx.strokeStyle;
    const found=this.compound.get(ap);
    if(found?.scale===scale && found.color===color) return found;
    const canvas=this.createSurface(), c=canvas.getContext('2d');
    const x=b[0]-1/scale,y=b[1]-1/scale;
    canvas.width=Math.ceil(w*scale)+2; canvas.height=Math.ceil(h*scale)+2;
    c.setTransform(scale,0,0,scale,-x*scale,-y*scale);
    c.fillStyle=ctx.fillStyle;c.strokeStyle=ctx.strokeStyle;
    for(const f of ap.features) this.paint(c,f,scale);
    const bitmap={canvas,scale,x,y,w:canvas.width/scale,h:canvas.height/scale,color};
    this.compound.set(ap,bitmap);
    return bitmap;
  }
  prepare(canvas,ctx,width,height) {
    if(canvas.width!==width||canvas.height!==height) {canvas.width=width;canvas.height=height;}
    ctx.setTransform(1,0,0,1,0,0);
    ctx.globalCompositeOperation='source-over';ctx.globalAlpha=1;
    ctx.clearRect(0,0,width,height);
  }
  *drawLayers(cache,st,shown,camera,key,pixelBudget,backdropColor,retainLayers) {
    const {canvas,cutter,buffers,pool}=cache,{width,height,s,x,y,flip}=camera;
    const ctx=canvas.getContext('2d'),dir=flip?-1:1;
    const setup=c=>c.setTransform(s*dir,0,0,-s,width/2-x*s*dir,height/2+y*s);
    // Allow room for edge antialiasing before rejecting features outside the canvas.
    const dx=(width/2+1)/s,dy=(height/2+1)/s,clip=[x-dx,y-dy,x+dx,y+dy];
    this.prepare(canvas,ctx,width,height);
    const realistic=st.realistic;
    const profile=realistic?this.profile:st.board.backdrop;
    // Limit work only for layers that will be clipped with destination-in.
    // Keep the original camera, mask and antialiasing at the profile edge.
    let profileClip;
    if(realistic&&profile) {
      const [left,bottom,right,top]=featureBounds(profile),pad=2/s;
      profileClip=[Math.max(clip[0],left-pad),Math.max(clip[1],bottom-pad),
        Math.min(clip[2],right+pad),Math.min(clip[3],top+pad)];
    }
    const cutterMask=profile?.toolpath?cutter:null;
    const cutterKey=key+'/'+realistic;
    if(cutterMask&&cache.cutterKey!==cutterKey) {
      const cutterCtx=cutterMask.getContext('2d');
      this.prepare(cutterMask,cutterCtx,width,height);
      setup(cutterCtx);
      cutterCtx.fillStyle=materialSwatches.Laminate;
      this.paint(cutterCtx,profile,s,clip);
      for(const pass of profile.toolpath) {
        this.paint(cutterCtx,pass,s,clip,!pass.clear);
        yield;
      }
      cache.cutterKey=cutterKey;
    }
    if(profile&&(!realistic||!st.solo&&shown.length)) {
      if(cutterMask) ctx.drawImage(cutterMask,0,0);
      else {
        setup(ctx);ctx.fillStyle=realistic?materialSwatches.Laminate:backdropColor;
        this.paint(ctx,profile,s,clip);
      }
    }
    const hasSurface=Boolean(profile)||shown.some(l=>l.kind==='Copper'||l.kind==='Solder mask'&&!materialInverted(l));
    const ordered=[...shown].reverse().sort((a,b)=>this.paintRank(a,st)-this.paintRank(b,st));
    const bufferLimit=retainLayers?Math.max(1,Math.floor(pixelBudget/(width*height))-1):0;
    const keep=new Set([...shown].sort((a,b)=>b.features.length-a.features.length).slice(0,bufferLimit));
    const frame=[key,realistic,st.solo,hasSurface].join('/');
    for(const [layer,record] of buffers) if(!keep.has(layer)) {
      buffers.delete(layer);pool.push(record.canvas);
    }
    pool.length=Math.min(pool.length,keep.size+1-buffers.size);
    for(const l of ordered) {
      const cached=buffers.get(l);
      const drill=realistic&&l.kind==='Drill'&&!st.solo&&hasSurface&&(!l.span||l.span==='Through');
      const invert=realistic?materialInverted(l):l.negative;
      // With no perimeter, an inverse mask can tint artwork but cannot define a board body.
      const maskWithoutProfile=realistic&&l.kind==='Solder mask'&&invert&&!profile;
      const tintOnly=maskWithoutProfile&&hasSurface&&!st.solo;
      const invertArea=invert&&(!maskWithoutProfile||tintOnly);
      const layerProfile=realistic&&l.layerProfile;
      if(layerProfile&&!overlaps(featureBounds(layerProfile),clip)) continue;
      const masked=profileClip&&(!st.solo||invert&&l.kind==='Copper')&&
        ['Copper','Solder mask','Paste','Silkscreen'].includes(l.kind);
      const query=masked?profileClip:clip;
      if(query[0]>query[2]||query[1]>query[3]) continue;
      let indices=null;
      if(cached?.key!==frame) {
        // An inverse layer can still fill this tile even if it has no openings here.
        indices=yield* this.renderIndices(l.features,query);
        if(!invertArea&&!(indices??l.features).length) continue;
      }
      const buff=cached?.canvas||pool.pop()||this.createSurface(), layerCtx=buff.getContext('2d');
      if(cached?.key!==frame) {
        this.prepare(buff,layerCtx,width,height);
        setup(layerCtx);
        // Paint in the final material color. Clear flashes, inverse fills and
        // profile masks only change coverage, so no separate recolor pass is needed.
        const color=realistic?(drill?'#fff':materialSwatches[l.kind]||l.color):l.color;
        layerCtx.fillStyle=layerCtx.strokeStyle=color;
        if(layerProfile) {
          layerCtx.save();this.applyRegion(layerCtx,layerProfile,'clip');
        }
        yield* this.paintSlices(layerCtx,l.features,s,query,false,indices);
        if(invertArea) {
          layerCtx.globalCompositeOperation='xor';
          const area=layerProfile||(realistic&&profile&&['Copper','Solder mask','Paste'].includes(l.kind)?profile:null);
          if(area) this.applyRegion(layerCtx,area);
          else {
            const b=this.bounds;
            const [x,y,right,top]=b[0]===b[2]||b[1]===b[3]?(this.allBounds??=boardBounds(this.layers)):b;
            layerCtx.fillRect(x,y,right-x,top-y);
          }
        }
        if(layerProfile) layerCtx.restore();
        if(masked) {
          // Fabrication exports can carry registration marks beyond the physical board.
          layerCtx.globalCompositeOperation='destination-in';
          if(cutterMask) {
            layerCtx.resetTransform();
            layerCtx.drawImage(cutterMask,0,0);
          } else {
            this.applyRegion(layerCtx,profile);
          }
        }
      }
      ctx.resetTransform();
      ctx.globalCompositeOperation=drill?'destination-out':tintOnly?'source-atop':'source-over';
      const materialOpacity=realistic?(l.kind==='Solder mask'?.64:l.kind==='Outline'?.48:1):(l.kind==='Solder mask'&&st.board.demo?.72:1);
      ctx.globalAlpha=l.opacity*materialOpacity;
      ctx.drawImage(buff,0,0);
      ctx.globalAlpha=1;ctx.globalCompositeOperation='source-over';
      if(keep.has(l)) buffers.set(l,{key:frame,canvas:buff});
      else pool.push(buff);
      yield;
    }
    pool.length=Math.min(pool.length,1);
  }
  *renderArtwork(cache,st,shown,signature,camera,budget,backdropColor,retainLayers=true) {
    const {x,y,s,flip,width,height}=camera,key=[x,y,s,flip,width,height].join('/');
    if(cache.signature!==signature||cache.key!==key) {
      yield* this.drawLayers(cache,st,shown,camera,key,budget,backdropColor,retainLayers);
      cache.signature=signature;cache.key=key;cache.camera=camera;
    }
    return cache;
  }
  *renderIndices(features,clip) {
    if(!features.length) return [];
    const record=yield* this.featureRecordSlices(features);
    if(!overlaps(record.bounds,clip)) return [];
    if(covers(clip,record.bounds)) return null;
    if(features.length<768) {
      const indices=[];
      for(let i=0;i<features.length;i++) {
        if(overlaps(featureBounds(features[i]),clip)) indices.push(i);
        if((i&127)===127) yield;
      }
      return indices;
    }
    if(!record.index) {
      record.index=new SpatialIndex(features,record.bounds,false);
      yield* record.index.build();
    }
    return record.index.query(clip);
  }
  *paintSlices(ctx,features,s,clip,inverted=false,indices=undefined) {
    if(indices===undefined) indices=yield* this.renderIndices(features,clip);
    for(let i=0;i<(indices??features).length;i++) {
      const f=features[indices?indices[i]:i];
      if(f.type==='group') {
        ctx.save();setTransform(ctx,f);
        yield* this.paintSlices(ctx,f.children,s*(f.scale??1),groupClip(clip,f),Boolean(f.clear)!==inverted);
        ctx.restore();
      } else this.paint(ctx,f,s,null,inverted);
      yield;
    }
  }
  paintRank(l,st) {
    const side=st.viewSide==='Bottom'?'Bottom':'Top';
    if(st.realistic) {
      // Only an opening in the face mask should reveal the drill underneath.
      const order={'Copper':0,'Solder mask':2,'Silkscreen':3,'Paste':4};
      if(l.kind in order) return (l.side==='Inner'?0:l.side&&l.side!==side?5:10)+order[l.kind];
      return ({Drill:11,Outline:15,Components:16,Netlist:17})[l.kind]??4;
    }
    return l.kind==='Drill'?6:l.kind==='Outline'?5:l.kind==='Silkscreen'?4:l.kind==='Components'?7:l.side===side?3:l.side==='Inner'?2:1;
  }
}
