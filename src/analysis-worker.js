import {measurementIndex} from './measurement-index.js';
import {measurementClipper} from './measurement-clipper.js';
import {powerIndex} from './power.js';
import {signalIndex} from './signals.js';
import {connectivityIndex,measureBoard,section,comparePlots} from './analysis.js';
import {Artwork} from './artwork.js';
import {materialInverted} from './materials.js';
import {featureBounds,boardBounds,union} from './model.js';
import {shapePaths,asRegion} from './plots.js';
import {placedItem} from './inspection.js';
import {drillChanges,compareBoard,rotateBounds,rotationAxes} from './revisions.js';
import {minimumPair} from './measure.js';

function raster({a,b,profileA,profileB,shift,rotation,summary}) {
  const extent=(layer,p)=>p?union([...featureBounds(p)],layer.features.length?boardBounds([layer]):null):boardBounds([layer]);
  const offset=rotateBounds(extent(b,profileB),rotation).map((n,i)=>n+shift[i%2]);
  const bounds=union([...extent(a,profileA)],offset);
  const [x,y,right,top]=bounds;
  const s=1800/Math.max(.01,right-x,top-y);
  const w=Math.ceil((right-x)*s)+4,h=Math.ceil((top-y)*s)+4;
  const make=()=>new OffscreenCanvas(w,h),art=new Artwork(make);
  function coverage(layer,p,[dx,dy],angle) {
    const c=make().getContext('2d');
    c.setTransform(s,0,0,-s,2+(dx-x)*s,2+(top-dy)*s);
    const [co,si]=rotationAxes(angle);
    if(si||co!==1) c.transform(co,si,-si,co,0,0);
    c.fillStyle=c.strokeStyle='#fff';
    art.paintFeatures(c,layer.features,s,null);
    if(materialInverted(layer)&&p) {
      c.globalCompositeOperation='xor';art.applyRegion(c,p);
    }
    return c.getImageData(0,0,w,h).data;
  }
  const old=coverage(a,profileA,[0,0]),next=coverage(b,profileB,shift,rotation);
  const canvases=summary?[]:[make(),make(),make()],images=canvases.map(c=>c.getContext('2d').createImageData(w,h));
  const [diff,left,rightPixels]=images.map(image=>image.data);
  const changes=new Map();
  for(let i=3;i<old.length;i+=4) {
    if(!old[i]&&!next[i]) continue;
    const was=old[i]>=128,is=next[i]>=128;
    if(was!==is) {
      const col=Math.floor(i/4)%w,row=Math.floor(i/(4*w));
      const k=[is,col>>5,row>>5].join('/');
      if(!changes.has(k)) changes.set(k,{type:is?'Added':'Removed',bounds:[Infinity,Infinity,-Infinity,-Infinity]});
      const px=x+(col-2)/s,py=top-(row-2)/s;
      union(changes.get(k).bounds,[px,py-1/s,px+1/s,py]);
    }
    if(summary) continue;
    diff[i-3]=was===is?146:is?70:251;
    diff[i-2]=was===is?146:is?230:96;
    diff[i-1]=was===is?146:is?143:96;
    diff[i]=Math.max(old[i],next[i]);
    left[i-3]=left[i-2]=left[i-1]=205;left[i]=old[i];
    rightPixels[i-3]=rightPixels[i-2]=rightPixels[i-1]=205;rightPixels[i]=next[i];
  }
  const bitmaps=canvases.map((canvas,i)=>{
    canvas.getContext('2d').putImageData(images[i],0,0);
    return canvas.transferToImageBitmap();
  });
  return {changes:[...changes.values()],resolution:1/s,bitmaps,rect:[x-2/s,top+2/s,w/s,h/s]};
}

function compareLayer(data,engine) {
  let out;
  if(data.method==='raster') out=raster(data);
  else {
    try {out=comparePlots(data,engine);}
    catch(error) {
      if(!engine) throw error;
      out=comparePlots(data);
    }
  }
  if(data.a.kind==='Drill'||data.b.kind==='Drill') out.drills=drillChanges([data.a],[data.b],data.shift,data.rotation);
  return out;
}
async function revision(data) {
  try {
    let engine;
    if(data.method==='geometry'&&typeof WebAssembly==='object') {
      try {engine=await measurementClipper();} catch {}
    }
    const compare=input=>compareLayer(input,engine);
    const result=data.task==='revisionBoard'?compareBoard(data,compare,progress=>self.postMessage({progress})):compare(data);
    self.postMessage({result},result.bitmaps||[]);
  } catch(error) {self.postMessage({error:error.message||String(error)});}
}

function measurable(r) {
  const ap=r.f.ap;
  if(!ap?.features&&!ap?.hole&&!ap?.rectHole&&!ap?.squareHole) return r;
  return placedItem(asRegion(shapePaths(r)),{});
}
globalThis.ClipperLib.Error=message=>{throw Error(message);};
// The inspector sends board geometry only with its first worker request.
// Either analysis can be the first one opened.
let connectivity,signals,pdn,board;
function power(data,progress) {
  try {
    pdn??=powerIndex(board??=data,progress);
    return pdn(data.query);
  } catch(error) {return {error:error.message};}
}
function signal(data,progress) {
  signals??=signalIndex(board??=data,progress);
  return signals(data.query);
}
function trace(data,progress) {
  connectivity??=connectivityIndex(data,progress);
  return data.query.list?connectivity.list():connectivity.select(data.query);
}
async function acceleratedMeasurements(data) {
  const progress=(progress,partial)=>self.postMessage({progress,partial});
  try {
    const [clipper,geometry]=await Promise.all([measurementClipper(),measurementIndex()]);
    const result=measureBoard({...data,clipper,geometry},progress);
    self.postMessage({result,wasm:true});
  } catch {
    // A disabled module or an exhausted Wasm heap must leave the board measurable.
    self.onmessage({data:{...data,accelerate:false}});
  }
}
self.onmessage=({data})=>{
  if(data.task==='revisionBoard'||data.task==='revisionLayer') return revision(data);
  if(data.task==='manufacturing'&&data.accelerate&&typeof WebAssembly==='object') {
    return acceleratedMeasurements(data);
  }
  if(data.port) {
    const {port,...request}=data;
    port.onmessage=({data:{geometry,error}})=>{
      port.close();
      if(error) return self.postMessage({error});
      request.layers.forEach((l,i)=>Object.assign(l,geometry[i]));
      self.onmessage({data:request});
    };
    port.onmessageerror=()=>self.postMessage({error:'Could not read the copper artwork.'});
    return;
  }
  try {
    const run={signal,power,connectivity:trace,manufacturing:measureBoard,section,geometry:input=>comparePlots(input),raster,
      minimum:({first,second})=>minimumPair(measurable(first),measurable(second))};
    const result=run[data.task](data,(progress,partial)=>self.postMessage({progress,partial}));
    if(data.a?.kind==='Drill'&&data.b?.kind==='Drill') {
      result.drills=drillChanges([data.a],[data.b],data.shift,data.rotation);
    }
    const transfer=result?.field?[result.field.buffer,...(result.temperatures?[result.temperatures.buffer]:[])]:result?.bitmaps||[];
    self.postMessage({result},transfer);
  } catch(error) {self.postMessage({error:error.message||String(error)});}
};
