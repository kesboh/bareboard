import test from 'node:test';
import assert from 'node:assert/strict';
import {Viewer} from '../src/viewer.js';
import {Artwork} from '../src/artwork.js';
import {SpatialIndex} from '../src/spatial.js';
import {tileRect} from '../src/tile-renderer.js';
import {boardBounds, circle, featureBounds, flash, localPoint, overlaps, region, stroke} from '../src/model.js';
import {materialSwatches} from '../src/materials.js';
import {drillReachesCopper} from '../src/board-details.js';

test('spatial queries keep source order and include geometry crossing cell boundaries',()=>{
  const features=Array.from({length:4096},(_,i)=>flash(i%64,Math.floor(i/64),circle(.8)));
  features.splice(13,0,stroke([[0,32],[63,32]],.4,{clear:true}));
  features.splice(21,0,region([[[28,29],[28,40],[31,35],[28,29]]]));
  const index=new SpatialIndex(features,boardBounds([{features}]));
  for(const clip of [[27,32,30,34],[60.2,62.2,60.2,62.2],[62.9,31.9,63.4,32.1],[-10,-10,-1,-1]]) {
    const linear=features.flatMap((f,i)=>overlaps(featureBounds(f),clip)?[i]:[]);
    assert.deepEqual(index.query(clip),linear);
  }
  assert.equal(index.query([-1,-1,64,64]),null);
});

function canvas(w=300,h=150) {
  const el={width:w,height:h,clientWidth:w,clientHeight:h,offsetWidth:w,draws:[],ops:[]};
  const noop=()=>{};
  const ctx=new Proxy({canvas:el,
    drawImage(source,...args){el.draws.push([source,args]);},
    setTransform(...args){el.transform=args;},
    fill(){el.ops.push(ctx.globalCompositeOperation);},
    isPointInPath(){return true;}
  },{get:(target,key)=>target[key]??noop});
  el.getContext=()=>ctx;
  return el;
}

test('empty positive layers skip compositing while an inverse mask still fills its profile',()=>{
  const profile=region([[[0,0],[64,0],[64,64],[0,64]]]);
  const copper={kind:'Copper',format:'ODB++',opacity:1,features:[flash(1,1,circle(.5))]};
  const mask={kind:'Solder mask',format:'ODB++',opacity:1,features:[flash(1,1,circle(.5))]};
  const artwork=new Artwork(canvas);
  artwork.configure([copper,mask],profile);
  const cache=artwork.cache();
  const state={realistic:true,solo:false,board:{},viewSide:'Top'};
  const camera={x:48,y:48,s:4,width:32,height:32,flip:false};
  for(const _ of artwork.renderArtwork(cache,state,[copper,mask],'test',camera,1e6,'#102c29')) { /* Render fully. */ }
  assert.deepEqual([...cache.buffers.keys()],[mask]);
  const rendered=cache.buffers.get(mask).canvas;
  assert.deepEqual(rendered.ops,['xor','destination-in']);
  assert.equal(rendered.getContext('2d').fillStyle,materialSwatches['Solder mask']);
});

test('a cached compound region uses even-odd fill and clipping on every draw',t=>{
  const prior=Object.getOwnPropertyDescriptor(globalThis,'Path2D');
  class Path2D {
    constructor(){this.contours=0;}
    moveTo(){this.contours++;}
    lineTo(){}
    closePath(){}
  }
  Object.defineProperty(globalThis,'Path2D',{configurable:true,writable:true,value:Path2D});
  t.after(()=>{if(prior) Object.defineProperty(globalThis,'Path2D',prior);else delete globalThis.Path2D;});
  const profile=region([[[0,0],[64,0],[64,64],[0,64]],[[4,4],[8,4],[8,8],[4,8]]]);
  const calls=[];
  const ctx={fill(...args){calls.push(args);},clip(...args){calls.push(args);}};
  const artwork=new Artwork(canvas);
  artwork.paint(ctx,profile,1);
  artwork.applyRegion(ctx,profile,'clip');
  const [[path,fillRule],[clipPath,clipRule]]=calls;
  assert.equal(path.contours,2);
  assert.equal(clipPath,path);
  assert.equal(fillRule,'evenodd');
  assert.equal(clipRule,'evenodd');
});

test('shared compound aperture bounds respect each flash rotation, scale and mirror',()=>{
  const part=flash(2,1,circle(2));
  const aperture={features:[part]};
  for(const f of [flash(7,-4,aperture,{angle:31,scale:2,mx:true}),flash(-11,3,aperture,{angle:179,my:true})]) {
    const [left,bottom,right,top]=featureBounds(part);
    const points=[[left,bottom],[left,top],[right,bottom],[right,top]].map(([x,y])=>localPoint(x,y,f));
    const xs=points.map(p=>p[0]),ys=points.map(p=>p[1]);
    const expected=[Math.min(...xs),Math.min(...ys),Math.max(...xs),Math.max(...ys)];
    featureBounds(f).forEach((n,i)=>assert.ok(Math.abs(n-expected[i])<1e-12));
  }
});

function mockBrowser(t) {
  const globals={document:{createElement:()=>canvas()},devicePixelRatio:2,requestAnimationFrame:()=>1};
  for(const [key,value] of Object.entries(globals)) {
    const prior=Object.getOwnPropertyDescriptor(globalThis,key);
    Object.defineProperty(globalThis,key,{configurable:true,writable:true,value});
    t.after(()=>{if(prior) Object.defineProperty(globalThis,key,prior);else delete globalThis[key];});
  }
}
function fixture() {
  const outline=region([[[0,0],[64,0],[64,64],[0,64]]]);
  const features=Array.from({length:4096},(_,i)=>flash(i%64,Math.floor(i/64),circle(.5)));
  features.push(flash(32,32,circle(.3),{clear:true}),flash(32,32,circle(.1),{net:'GND'}));
  const copper={index:0,visible:true,opacity:1,kind:'Copper',side:'Top',features};
  const state={layers:[copper],active:copper,board:{backdrop:outline},realistic:true,viewSide:'Top',measure:[],units:'mm'};
  return {state,copper,outline};
}

test('pad inspection finds aligned hidden drill hits and excludes other layer spans',t=>{
  mockBrowser(t);
  const {outline,state,copper}=fixture();
  copper.order=1;
  const inner={...copper,name:'inner',side:'Inner',order:3};
  const bottom={...copper,name:'bottom',side:'Bottom',order:5};
  copper.name='top';
  const drill=features=>({kind:'Drill',span:'Top',from:'top',to:'inner',features,visible:false});
  const hole=flash(2,0,circle(.1));
  const blind=drill([{type:'group',x:32,y:30,angle:90,children:[hole,flash(3,0,circle(.1))]}]);
  const buried={...drill([flash(32,32,circle(.2))]),span:'Inner',from:'inner',to:'bottom'};
  const layers=[copper,inner,bottom];
  const eligible=[blind,buried].filter(layer=>drillReachesCopper(layer,copper,layers));
  const v=new Viewer(canvas(800,600),canvas(296,156),()=>state);
  v.reset([...layers,blind,buried],outline);
  const matches=v.flashesAt([32,32],eligible);
  assert.equal(matches.length,1);
  assert.equal(matches[0].layer,blind);
  assert.equal(matches[0].f,hole);
  assert.deepEqual(matches[0].centre,[32,32]);
});

test('Gerber drill matching uses a manual copper number even when the endpoint artwork is missing',()=>{
  const inner={name:'film.gbr',kind:'Copper',side:'Inner',fileFunction:'Copper,L2,Inr'};
  const reassigned={...inner,manualAssignment:true,copperNumber:4};
  const blind={format:'Gerber',span:'Top',from:'L1',to:'L2'};
  const buried={format:'Gerber',span:'Inner',from:'L5',to:'L3'};
  assert.equal(drillReachesCopper(blind,inner,[inner]),true);
  assert.equal(drillReachesCopper(buried,inner,[inner]),false);
  assert.equal(drillReachesCopper(blind,reassigned,[reassigned]),false);
  assert.equal(drillReachesCopper(buried,reassigned,[reassigned]),true);
});

test('pan draws cached tiles and asks only for missing tiles; stale work cannot flash',t=>{
  mockBrowser(t);
  const {state,copper,outline}=fixture(), requests=[];
  const worker={postMessage(m){requests.push(m);},terminate(){}};
  const board=canvas(800,600),v=new Viewer(board,canvas(296,156),()=>state,()=>worker);
  v.reset(state.layers,outline);v.resize();v.draw();
  assert.ok(requests[0].initialize);
  assert.equal(requests[0].layers,undefined);
  assert.ok(requests[1].overview);
  assert.equal(requests[1].newLayers[0][1],copper);
  const reply=(image=canvas())=>worker.onmessage({data:{image}});
  let queued=1;
  while(v.pending) {reply();v.draw();assert.ok(queued++<30);}
  const before=requests.length;
  assert.ok(board.draws.some(([,args])=>args.length===8));
  v.pan(240,0);v.draw();
  assert.equal(requests.length,before+1);
  assert.ok(!requests.at(-1).overview);
  assert.equal(requests.at(-1).newLayers,undefined);
  const cacheSize=v.tiles.size;
  v.pan(-240,0);v.draw();
  assert.equal(requests.length,before+1);
  assert.equal(v.tiles.size,cacheSize);
  v.view.flip=true;state.viewSide='Bottom';v.draw();
  let closed=false;
  reply({close(){closed=true;}});v.draw();
  assert.equal(closed,true);
  assert.equal(v.tiles.size,0);
  assert.ok(requests.at(-1).overview);
  assert.equal(requests.at(-1).camera.flip,true);
  assert.equal(v.hit(...v.screen(32,32)).info.net,'GND');
});

test('the render queue closes a reply from a replaced board',t=>{
  mockBrowser(t);
  const {state,outline}=fixture();
  const worker={postMessage(){},terminate(){this.stopped=true;}};
  const v=new Viewer(canvas(800,600),canvas(296,156),()=>state,()=>worker);
  v.reset(state.layers,outline);v.resize();v.draw();
  const oldReply=worker.onmessage;
  v.reset(state.layers,outline);
  let closed=false;
  oldReply({data:{image:{close(){closed=true;}}}});
  assert.equal(worker.stopped,true);
  assert.equal(closed,true);
  assert.equal(v.preview,null);
});

test('imported workers receive metadata only and discard stale same-worker replies',t=>{
  mockBrowser(t);
  const {state,outline,copper}=fixture(),messages=[];
  copper.layerProfile=outline;
  const worker={postMessage(m){messages.push(m);},terminate(){this.stopped=true;}};
  const v=new Viewer(canvas(800,600),canvas(296,156),()=>state,()=>assert.fail('unexpected new worker'));
  v.reset(state.layers,outline,{stepIndex:0,importWorker:worker});v.resize();v.draw();
  const first=messages[0].initialize;
  assert.equal(first.stepIndex,0);
  const layer=messages[1].newLayers[0][1];
  assert.equal('features' in layer,false);
  assert.equal('layerProfile' in layer,false);
  assert.equal(layer.kind,'Copper');
  copper.kind='Silkscreen';
  v.reset(state.layers,outline,{stepIndex:1});v.draw();
  assert.equal(worker.stopped,undefined);
  const second=messages[2].initialize;
  assert.equal(second.stepIndex,1);
  assert.equal(messages[3].newLayers[0][1].kind,'Silkscreen');
  let closed=false;
  worker.onmessage({data:{epoch:first.epoch,image:{close(){closed=true;}}}});
  assert.ok(closed);
  assert.equal(v.preview,null);
  worker.onmessage({data:{epoch:second.epoch,image:canvas()}});
  assert.ok(v.preview);
  v.reset(state.layers,outline,{importWorker:null});
  assert.ok(worker.stopped);
});

test('opacity work queues no intermediate frames and displays the final swap',t=>{
  mockBrowser(t);
  const frames=[];
  t.mock.method(globalThis,'requestAnimationFrame',fn=>frames.push(fn));
  const {state,copper,outline}=fixture();
  const worker={postMessage(){},terminate(){}};
  const v=new Viewer(canvas(800,600),canvas(296,156),()=>state,()=>worker);
  const reply=()=>worker.onmessage({data:{image:canvas()}});
  v.reset(state.layers,outline);v.resize();frames.shift()();
  while(v.pending) reply();
  frames.shift()();
  const old=v.preview;
  copper.opacity=.5;v.schedule();frames.shift()();
  let replies=0;
  while(v.pending) {
    assert.equal(frames.length,0);
    assert.equal(v.preview,old);
    reply();assert.ok(++replies<40);
  }
  assert.ok(replies>2);
  assert.equal(frames.length,1);
  frames.shift()();
  assert.notEqual(v.preview,old);
  assert.equal(v.preview.signature,v.signature);
});

test('dragging opacity keeps sharp tiles visible until the entire viewport is ready',t=>{
  mockBrowser(t);
  const {state,copper,outline}=fixture(),requests=[];
  const worker={postMessage(request){requests.push(request);},terminate(){}};
  const board=canvas(800,600),mini=canvas(296,156);
  const v=new Viewer(board,mini,()=>state,()=>worker);
  const reply=image=>worker.onmessage({data:{image}});
  const original={close(){this.closed=true;}};
  const image=()=>({close(){this.closed=true;}});
  const opacity=value=>{copper.opacity=value;v.draw();};
  v.reset(state.layers,outline);v.resize();v.draw();
  reply(original);
  while(v.pending) {reply(image());v.draw();}
  const [originalTile,tileRect]=board.draws.at(-1);
  assert.equal(tileRect.length,8);

  opacity(.8);
  assert.ok(requests.at(-1).overview);
  assert.deepEqual(requests.at(-1).options.visible,[[0,.8]]);
  assert.equal(board.draws.at(-1)[0],originalTile);
  assert.equal(mini.draws.at(-1)[0],original);
  assert.equal(original.closed,undefined);

  opacity(.4);
  const intermediate=image();
  reply(intermediate);
  v.draw();
  assert.deepEqual(board.draws.at(-1),[originalTile,tileRect]);
  assert.equal(mini.draws.at(-1)[0],original);
  assert.deepEqual(requests.at(-1).options.visible,[[0,.8]]);
  assert.equal(requests.at(-1).overview,undefined);
  const firstTile=image();
  reply(firstTile);
  v.draw();
  assert.deepEqual(board.draws.at(-1),[originalTile,tileRect]);
  assert.equal(mini.draws.at(-1)[0],original);
  while(v.preview.image===original) {assert.ok(v.pending);reply(image());v.draw();}
  assert.equal(original.closed,true);
  assert.equal(originalTile.closed,true);
  assert.equal(mini.draws.at(-1)[0],intermediate);
  assert.deepEqual(board.draws.at(-1)[1],tileRect);
  assert.ok(board.draws.some(([source,args])=>source===firstTile&&args.length===8));
  assert.deepEqual(requests.at(-1).options.visible,[[0,.4]]);

  const latest=image();
  reply(latest);
  v.draw();
  assert.equal(mini.draws.at(-1)[0],intermediate);
  while(v.pending) {reply(image());v.draw();}
  assert.equal(mini.draws.at(-1)[0],latest);
  assert.equal(intermediate.closed,true);
  assert.deepEqual(board.draws.at(-1)[1],tileRect);

  opacity(0);
  assert.deepEqual(requests.at(-1).options.visible,[]);
  opacity(.4);
  const obsoleteEmpty=image();
  reply(obsoleteEmpty);
  v.draw();
  assert.equal(obsoleteEmpty.closed,true);
  assert.equal(mini.draws.at(-1)[0],latest);
  assert.equal(v.pending,null);
});

test('software fallback renders across frames and keeps artwork polarity in source order',t=>{
  mockBrowser(t);
  let frames=[];
  t.mock.method(globalThis,'requestAnimationFrame',fn=>frames.push(fn));
  let now=0;
  t.mock.method(globalThis.performance,'now',()=>now++);
  const {state,outline}=fixture();
  const v=new Viewer(canvas(800,600),canvas(296,156),()=>state);
  v.reset(state.layers,outline);v.resize();v.draw();
  const frame=()=>{const batch=frames;frames=[];for(const f of batch) f();};
  assert.equal(v.preview,null);
  frame();
  assert.equal(v.preview,null);
  v.pan(10,5);
  for(let i=0;i<1300&&!v.preview;i++) frame();
  assert.ok(v.preview);
  const record=[...v.queue.renderer.preview.buffers.values()][0];
  assert.deepEqual(record.canvas.ops.slice(-4),['source-over','destination-out','source-over','destination-in']);
});

test('adjacent tile edges share destination pixels at fractional zoom',()=>{
  const origin={x:12.24,y:-67.18};
  const left=tileRect({i:-1,j:0,s:4},origin,4.25);
  const right=tileRect({i:0,j:0,s:4},origin,4.25);
  const below=tileRect({i:0,j:1,s:4},origin,4.25);
  assert.equal(left[0]+left[2],right[0]);
  assert.equal(right[1]+right[3],below[1]);
});

test('RGBA zoom anchors follow the first viewport and stay stable for pan and fallback',t=>{
  mockBrowser(t);
  globalThis.bareboardPixelTransfer=true;
  t.after(()=>{delete globalThis.bareboardPixelTransfer;});
  const {state,outline}=fixture(),board=canvas(758,681);
  const worker={postMessage(){},terminate(){}};
  const v=new Viewer(board,canvas(296,156),()=>state,()=>worker);
  const settle=()=>{
    let requests=0;
    while(v.pending) {
      worker.onmessage({data:{image:canvas()}});
      v.draw();
      assert.ok(++requests<40);
    }
  };
  v.reset(state.layers,outline);v.resize();v.draw();settle();
  assert.equal(v.plan.edge,512);
  const previous=[...v.tiles.values()];
  const first=v.plan.anchor;
  v.zoom(1.75,570,218);
  board.draws=[];v.draw();
  assert.equal(v.plan.edge,1088);
  assert.equal(v.plan.tiles.length,4);
  const {anchor,tiles}=v.plan;
  assert.notDeepEqual(anchor,first);
  const s=tiles[0].s;
  assert.ok(Math.abs(anchor.x-v.view.x)*s<=.5);
  assert.ok(Math.abs(anchor.y-v.view.y)*s<=.5);
  const [x,y]=v.screen(first.x,first.y);
  const origin={x:x*v.dpr,y:y*v.dpr};
  const old=previous.find(tile=>board.draws.some(([image])=>image===tile.image));
  assert.ok(old);
  const args=board.draws.find(([image])=>image===old.image)[1];
  assert.deepEqual(args.slice(4),tileRect(old,origin,v.view.s*v.dpr));
  settle();
  v.pan(90,-76);v.draw();settle();
  assert.equal(v.plan.anchor,anchor);
  v.fit();v.draw();settle();
  assert.equal(v.plan.anchor,first);
  for(let i=0;i<6;i++) {v.zoom(1.5);v.draw();settle();}
  assert.ok([...v.tiles.values()].reduce((area,tile)=>area+tile.edge**2,0)<=72*512**2);
  board.clientWidth=420;board.clientHeight=360;
  v.resize();v.draw();settle();
  assert.ok(v.plan.edge<1088);
  assert.ok([...v.tiles.values()].every(tile=>tile.edge===v.plan.edge));
});
