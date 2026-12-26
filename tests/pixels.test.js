import nodeTest from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';
import {createCanvas,Path2D,ImageData} from '@napi-rs/canvas';
import {Artwork} from '../src/artwork.js';
import {Viewer} from '../src/viewer.js';
import {endpoints,routePicker} from '../src/signal-route.js';
import {RenderQueue} from '../src/render-queue.js';
import {parseODB} from '../src/odb.js';
import {parseGerber} from '../src/gerber.js';
import {parseIPC} from '../src/ipc.js';
import {circle,flash,rectangle,region,stroke,featureBounds} from '../src/model.js';
import {tileCamera,TILE,GUTTER} from '../src/tile-renderer.js';

const surface=()=>createCanvas(1,1);
function test(name,run) {
  nodeTest(name,t=>{
    globalThis.document={createElement:surface};
    globalThis.Path2D=Path2D;
    t.after(()=>{delete globalThis.document;delete globalThis.Path2D;});
    return run(t);
  });
}
const copper=features=>({kind:'Copper',side:'Top',color:'#ff0000',features,opacity:1,visible:true});
const pixel=(canvas,x,y)=>[...canvas.getContext('2d').getImageData(x,y,1,1).data];
const pixels=c=>Buffer.from(c.getContext('2d').getImageData(0,0,c.width,c.height).data);
const camera={x:0,y:0,s:10,width:200,height:100,flip:false};
function draw(layers,{profile,view=camera,shown=layers,realistic=true,solo=false,art=new Artwork(surface)}={}) {
  art.configure(layers,profile);
  const cache=art.cache(),state={realistic,solo,viewSide:'Top',board:{}};
  for(const _ of art.renderArtwork(cache,state,shown,'test',view,1e6,'#102c29')) { /* Finish all slices. */ }
  return cache.canvas;
}

test('board path picks snap to pad extents and trace centrelines, excluding the differential mate',()=>{
  const pad={i:0,p:[-4,0],bounds:[-5,-1,-3,1],id:'U1.2'};
  const mateRun={a:[-4,2],b:[4,2],w:.2};
  const sections=[{a:pad.p,b:[4,0],w:.2,i:0,to:0,mateRun},{a:[0,-4],b:[0,4],w:.2,i:1,to:1}];
  const settings={name:'CLK_P',stack:[{name:'Top'},{name:'Bottom'}]};
  for(const flip of [false,true]) {
    const v={width:500,height:400,view:{x:0,y:0,s:40,flip},screen:Viewer.prototype.screen,world:Viewer.prototype.world};
    const picker=routePicker({sections,ends:[pad]},v,settings,{diff:true});
    assert.equal(picker.point(v.screen(-4.5,.75)),pad);
    assert.deepEqual(picker.point(v.screen(2,.08)),{i:0,p:[2,0]});
    assert.equal(picker.point(v.screen(2,2)),undefined);
    assert.equal(picker.section([2,2],.1),0);
    const hit={layer:settings.stack[1],info:{net:settings.name}};
    assert.deepEqual(picker.point(v.screen(0,0),hit),{i:1,p:[0,0]});
    assert.equal(picker.point(v.screen(2,.18),{info:{net:'CLK_N'}}),undefined);
  }
});

test('route markers follow the exact copper centreline on scaled and flipped canvases',()=>{
  const a=[-4,3],b=[6,-2],width=303,height=205;
  const annotate=endpoints([{a,b,w:.2}],['C8.1','P1.G22']);
  for(const dpr of [1,1.25,1.75,2]) for(const flip of [false,true]) {
    const canvas=createCanvas(Math.round(width*dpr),Math.round(height*dpr)),ctx=canvas.getContext('2d');
    const view={x:1.25,y:-.5,s:11,flip};
    const v={ctx,canvas,dpr,width,height,view,screen:Viewer.prototype.screen};
    // Tile drawing resets the transform. Render the centreline as the
    // overlay does and check that both markers cover their endpoint.
    const scale=dpr*view.s,dir=flip?-1:1;
    const points=[a,b].map(([x,y])=>[canvas.width/2+(x-view.x)*scale*dir,canvas.height/2+(view.y-y)*scale]);
    ctx.strokeStyle='#00ff00';ctx.lineWidth=3*dpr;ctx.beginPath();
    ctx.moveTo(...points[0]);ctx.lineTo(...points[1]);ctx.stroke();
    annotate(v);
    for(const [x,y] of points) {
      assert.deepEqual(pixel(canvas,Math.floor(x),Math.floor(y)),[36,35,33,255]);
    }
  }
});

test('scaled and rotated rectangular Gerber strokes survive partial tile queries',()=>{
  for(const [angle,x,y] of [[0,5,1.5],[90,5,3.5]]) {
    const layer=parseGerber('%FSLAX24Y24*%%MOMM*%%ADD10R,2X1*%%LS4*%%LR'+angle+'*%D10*X0Y0D02*X100000Y0D01*M02*','scaled.gtl');
    assert.deepEqual(layer.warnings,[]);
    const f=layer.features[0];
    assert.ok(featureBounds(f)[3]>=y);
    const view={...camera,x,y,s:100,width:20,height:20};
    const image=draw([copper([f])],{view});
    assert.equal(pixel(image,10,10)[3],255);
  }
});

test('profile culling preserves edge pixels, polarity and unmasked views',()=>{
  const profile=region([[[-4,-3],[4,-3],[4,3],[-4,3]],[[-1,-1],[1,-1],[1,1],[-1,1]]]);
  const outside=flash(7,0,circle(2));
  const layer=copper([outside,flash(-4,0,circle(2)),flash(4.05,1,circle(.4)),
    stroke([[-7,2],[8,2]],.25),flash(-3.9,0,circle(.5),{clear:true}),
    {type:'group',x:3,y:0,angle:90,children:[flash(0,-1,circle(1)),outside]}]);
  const mask={...copper([flash(2,0,circle(1)),outside]),kind:'Solder mask'};
  for(const [realistic,solo] of [[true,false],[true,true],[false,false]]) {
    const layers=solo?[layer]:[layer,mask];
    const options={profile,realistic,solo,view:{...camera,s:10.35,flip:true}};
    const reference=new Artwork(surface);
    reference.renderIndices=function*(){return null;}; // Draw every feature, then apply the true mask.
    const expected=draw(layers,{...options,art:reference});
    const art=new Artwork(surface);
    let offBoard=0;
    const paint=art.paint;
    art.paint=function(ctx,f,...args){if(f===outside) offBoard++;return paint.call(this,ctx,f,...args);};
    const actual=draw(layers,{...options,art});
    assert.ok(pixels(actual).equals(pixels(expected)));
    assert.equal(offBoard===0,realistic&&!solo);
  }
});

test('drill spans override filename sides and through holes open both faces',()=>{
  const row=(n,name,type,extra='')=>'LAYER {\nROW='+n+'\nNAME='+name+'\nTYPE='+type+'\n'+extra+'\n}';
  const drills=['drill_bottom-top','drill_bottom','drill_top','buried'];
  const matrix=[row(1,'top','SIGNAL'),row(2,'mid1','SIGNAL'),row(3,'mid2','SIGNAL'),row(4,'bottom','SIGNAL'),
    ...[['top','bottom'],['top','mid1'],['mid2','bottom'],['mid1','mid2']].map(([a,b],i)=>
      row(5+i,drills[i],'DRILL','START_NAME='+a+'\nEND_NAME='+b))].join('\n');
  const entries=[['matrix/matrix',matrix],...drills.map(name=>['steps/pcb/layers/'+name+'/features','UNITS=MM\n$0 r1000 M\nP 0 0 0 P 0 0'])];
  const layers=parseODB(entries.map(([name,data])=>({name,data:Buffer.from(data)})),'').boards[0].layers;
  assert.deepEqual(layers.map(l=>[l.span,l.side]),[['Through',''],['Top','Top'],['Bottom','Bottom'],['Inner','Inner']]);
  for(const side of ['Top','Bottom']) {
    const face={...copper([flash(0,0,circle(4))]),side};
    const image=draw([face,{...layers[0],opacity:1}],{view:{...camera,flip:side==='Bottom'}});
    assert.equal(pixel(image,100,50)[3],0);
    assert.equal(pixel(image,110,50)[3],255);
  }
});

test('panel profile controls the body without losing repeated outlines or standalone child profiles',()=>{
  const box=(w,h)=>'S P 0\nOB 0 0 I\nOS '+w+' 0\nOS '+w+' '+h+'\nOS 0 '+h+'\nOS 0 0\nOE\nSE';
  const files={'misc/info':'UNITS=MM','matrix/matrix':'LAYER {\nROW=1\nTYPE=SIGNAL\nNAME=top\n}',
    'steps/pcb/profile':box(10,10),'steps/pcb/layers/top/features':'$0 r1000 M\nP 5 5 0 P 0 0',
    'steps/panel/stephdr':'STEP-REPEAT {\nNAME=pcb\nX=2\nY=2\nDX=14\nNX=2\nNY=1\n}'};
  for(const parent of [false,true]) {
    if(parent) files['steps/panel/profile']=box(30,14);
    const {boards}=parseODB(Object.entries(files).map(([name,data])=>({name,data:Buffer.from(data)})),'');
    const layers=boards.find(b=>b.name==='panel').layers.map(l=>({...l,opacity:1}));
    const [top,outline]=layers;
    assert.equal(outline.features.filter(f=>f.type==='group').length,2);
    assert.equal(top.features[0].children,top.features[1].children);
    assert.deepEqual(top.features.map(f=>featureBounds(f)[0]),[6.5,20.5]);
    const image=draw(layers,{view:{...camera,x:15,y:7,width:300,height:140}});
    for(const x of [70,210]) assert.deepEqual(pixel(image,x,70),[226,164,103,255]);
    assert.equal(pixel(image,140,70)[3],parent?255:0);
  }
});

test('IPC dictionary references reuse one bitmap and retain per-pad attributes',()=>{
  const xml='<IPC-2581><Content><DictionaryStandard><EntryStandard id="p"><RectCenter width="1" height="2"/></EntryStandard></DictionaryStandard></Content>'+
    '<Ecad><CadData><Layer name="top" layerFunction="CONDUCTOR" side="TOP"/><Step><LayerFeature layerRef="top">'+
    [-3,3].map(x=>'<Set net="N'+x+'"><Pad><Location x="'+x+'" y="0"/><StandardPrimitiveRef id="p"/></Pad></Set>').join('')+
    '</LayerFeature></Step></CadData></Ecad></IPC-2581>';
  const {features}=parseIPC(xml,'pads').boards[0].layers[0];
  assert.deepEqual(features.map(f=>f.net),['N-3','N3']);
  assert.equal(features[0].children[0].ap,features[1].children[0].ap);
  let count=0;
  const art=new Artwork(()=>{count++;return surface();});
  const image=draw([copper(features)],{art});
  const shared=count;
  const independent=features.map(f=>structuredClone(f));
  count=0;
  const reference=draw([copper(independent)],{art});
  assert.equal(count,shared+1);
  assert.ok(pixels(image).equals(pixels(reference)));
});

test('inspection follows dark/clear order, transformed blocks and isolated compound holes',()=>{
  const bottom={...copper([flash(0,0,circle(10))]),side:'Bottom'};
  const top=copper([]);
  const state={layers:[top,bottom],active:top,viewSide:'Top',realistic:true};
  const v=new Viewer(surface(),surface(),()=>state);
  v.view.s=100;
  const hit=(x,y=0)=>v.hit(...v.screen(x,y));
  const dark=flash(0,0,circle(6)),clear=flash(0,0,circle(4),{clear:true}),refill=flash(0,0,circle(1));
  top.features=[dark,clear,refill];
  assert.equal(hit(0).f,refill);
  assert.equal(hit(1).layer,bottom);
  assert.equal(hit(2.5).f,dark);
  top.features=[dark,{type:'group',clear:true,x:1,y:0,angle:90,children:[dark,clear]}];
  assert.equal(hit(1).f,clear);
  assert.equal(hit(1,2.4).layer,bottom);
  const ring=flash(1,0,{features:[dark,clear]},{angle:45});
  top.features=[dark,ring];
  assert.equal(hit(1).f,dark);
  assert.equal(hit(1,2.5).f,ring);
  assert.equal(hit(4.5).layer,bottom);
});

test('net picking sees through non-electrical layers and follows active, solo and visible copper',()=>{
  const top=copper([{type:'group',x:3,y:0,angle:90,net:'SDA',children:[flash(0,2,circle(1))]}]);
  const bottom={...copper([flash(1,0,circle(1),{net:'GND'})]),side:'Bottom'};
  const silk={...copper([flash(1,0,circle(3))]),kind:'Silkscreen'};
  const state={layers:[top,bottom,silk],active:silk,viewSide:'All',realistic:true};
  const v=new Viewer(surface(),surface(),()=>state);
  v.view.s=30;
  const p=v.screen(1,0),pick=()=>v.hit(...p,'net');
  assert.equal(v.hit(...p).layer,silk);
  assert.equal(pick().info.net,'SDA');
  state.active=bottom;
  assert.equal(pick().info.net,'GND');
  bottom.opacity=0;
  assert.equal(pick().info.net,'SDA');
  top.visible=false;
  assert.equal(pick(),undefined);
  state.solo=true;state.active=top;
  assert.equal(pick().info.net,'SDA');
  state.active=silk;
  assert.equal(pick(),undefined);
});

test('net picking prefers exact copper to adjacent strokes and respects voids and inverted planes',()=>{
  const top=copper([stroke([[-2,0],[2,0]],.1,{net:'D+'}),stroke([[-2,.23],[2,.23]],.1,{net:'D-'})]);
  const state={layers:[top],active:top};
  const v=new Viewer(surface(),surface(),()=>state);
  v.view.s=10;
  const pick=(x,y=0)=>v.hit(...v.screen(x,y),'net');
  assert.equal(pick(0).info.net,'D+');
  assert.equal(pick(0,.25).info.net,'D-');
  assert.equal(pick(0,.45).info.net,'D-');
  assert.equal(pick(0,2),undefined);
  top.features=[flash(0,0,circle(6)),flash(0,0,circle(2),{clear:true})];
  assert.equal(pick(0),undefined);
  assert.deepEqual(pick(2).point,[2,0]);
  top.negative=true;
  v.profile=region([[[-4,-4],[4,-4],[4,4],[-4,4]]]);
  assert.equal(pick(0).layer,top);
  assert.equal(pick(2),undefined);
  assert.equal(pick(5),undefined);
});

test('net picks at via centres resolve drill names or sample copper just outside plated walls',()=>{
  const top=copper([flash(0,0,circle(1,.4),{net:'VCC'})]);
  const drill={...copper([flash(0,0,circle(.4),{plating:'Plated'})]),kind:'Drill',span:'Through'};
  const state={layers:[top,drill],active:top};
  const v=new Viewer(surface(),surface(),()=>state);
  const pick=()=>v.hit(...v.screen(0,0),'net');
  assert.equal(pick().info.net,'VCC');
  assert.ok(pick().point[0]>.2);
  drill.features[0].net='VIA_NET';
  assert.equal(pick().info.net,'VIA_NET');
  drill.visible=false;
  assert.equal(pick(),undefined);
});

test('adjacent tiles at fractional scale preserve a trace across the seam',()=>{
  const layers=[copper([flash(0,0,rectangle(8,4)),stroke([[-8,3],[8,3]],.4)])];
  const s=12.75;
  for(const edge of [TILE,1088]) for(const flip of [false,true]) {
    const tiles=[-1,0].map(i=>draw(layers,{view:tileCamera({i,j:0,s,edge},{x:0,y:5},flip)}));
    const full=draw(layers,{view:{x:0,y:5-edge/2/s,s,width:2*edge,height:edge,flip}});
    for(let y=0;y<120;y++) for(let x=-2;x<2;x++) {
      assert.deepEqual(pixel(tiles[x<0?0:1],GUTTER+(x<0?edge+x:x),GUTTER+y),pixel(full,edge+x,y));
    }
  }
});

test('bundled import worker renders the selected step and honors reassignment without resending geometry',async()=>{
  const html=await readFile(new URL('../dist/index.html',import.meta.url),'utf8');
  const source=/<script type="text\/plain" id="worker-source">([\s\S]*?)<\/script>/.exec(html)[1];
  const replies=[];
  const self={postMessage:data=>replies.push(data)};
  class OffscreenCanvas {
    constructor(w,h) {
      const canvas=createCanvas(w,h);
      canvas.transferToImageBitmap=()=>canvas;
      return canvas;
    }
  }
  vm.runInNewContext(source,{self,OffscreenCanvas,Path2D,TextDecoder});
  const step=x=>'<Step name="S'+x+'"><LayerFeature layerRef="top"><Set><Pad><Location x="'+x+
    '" y="0"/><Circle diameter="2"/></Pad></Set></LayerFeature></Step>';
  const xml='<IPC-2581><Ecad><CadData><Layer name="top" layerFunction="CONDUCTOR" side="TOP"/>'+
    step(-4)+step(4)+'</CadData></Ecad></IPC-2581>';
  await self.onmessage({data:{files:[new File([xml],'test.xml')]}});
  const {board,error}=replies.shift();
  assert.equal(error,undefined);
  assert.equal(board.boards.length,2);
  for(const [epoch,stepIndex,kind,rgb] of [[1,0,'Copper',[226,164,103]],[2,1,'Silkscreen',[234,229,210]]]) {
    self.onmessage({data:{initialize:{bounds:[-10,-5,10,5],epoch,stepIndex}}});
    self.onmessage({data:{newLayers:[[0,{kind,side:'Top'}]],camera,signature:'test',
      options:{visible:[[0,1]],realistic:true,viewSide:'Top',board:{}}}});
    const reply=replies.shift();
    assert.equal(reply.error,undefined);
    assert.equal(reply.epoch,epoch);
    assert.deepEqual(pixel(reply.image,stepIndex?140:60,50),[...rgb,255]);
    assert.equal(pixel(reply.image,stepIndex?60:140,50)[3],0);
  }
});

test('pixel transfer keeps each tile independent when the worker reuses its canvas',async t=>{
  const html=await readFile(new URL('../dist/index.html',import.meta.url),'utf8');
  const source=/<script type="text\/plain" id="render-worker-source">([\s\S]*?)<\/script>/.exec(html)[1];
  globalThis.bareboardPixelTransfer=true;
  globalThis.ImageData=ImageData;
  t.after(()=>{delete globalThis.bareboardPixelTransfer;delete globalThis.ImageData;});
  let transferred=0;
  const worker={postMessage:data=>self.onmessage({data}),terminate(){assert.fail('Unexpected fallback');}};
  const self={postMessage(data,transfer){
    if(data.error) assert.fail(data.error);
    assert.equal(transfer[0],data.pixels.buffer);
    const received=structuredClone(data,{transfer});
    assert.equal(data.pixels.byteLength,0);
    transferred++;
    worker.onmessage({data:received});
  }};
  class OffscreenCanvas {
    constructor(w,h) {
      const canvas=createCanvas(w,h),ctx=canvas.getContext('2d');
      const read=ctx.getImageData.bind(ctx);
      // Native napi buffers cannot be transferred. Model browser-owned ImageData.
      ctx.getImageData=(...args)=>{
        const {data,width,height}=read(...args);
        return {data:new Uint8ClampedArray(data),width,height};
      };
      return canvas;
    }
  }
  vm.runInNewContext(source,{self,OffscreenCanvas,Path2D});
  const queue=new RenderQueue(()=>worker,surface);
  queue.reset({layers:[copper([flash(-4,0,circle(2))])],bounds:[-10,-5,10,5]});
  const render=x=>{
    let tile;
    queue.request({camera:{...camera,x},signature:'test',
      options:{visible:[[0,1]],realistic:true,viewSide:'Top',board:{}}},
      reply=>{tile=reply.image;},()=>true);
    return tile;
  };
  const first=render(0),second=render(-8);
  assert.equal(transferred,2);
  assert.notEqual(first,second);
  assert.equal(pixel(first,60,50)[3],255);
  assert.equal(pixel(first,140,50)[3],0);
  assert.equal(pixel(second,60,50)[3],0);
  assert.equal(pixel(second,140,50)[3],255);
});
