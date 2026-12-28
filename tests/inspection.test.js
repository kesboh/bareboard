import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';
import Clip from 'clipper-lib';
import {createCanvas,Path2D,loadImage} from '@napi-rs/canvas';
import {circle,flash,rectangle,region,stroke,sheet} from '../src/model.js';
import {Artwork} from '../src/artwork.js';
import {catalog,items,drillCsv,attachNets,componentPicker} from '../src/inspection.js';
import {distance,minimumPair,snapPoint,constrain} from '../src/measure.js';
import {align,drillChanges,matchLayers} from '../src/revisions.js';
import {exportCamera,density,exportPng} from '../src/export.js';
import {parseODB} from '../src/odb.js';

globalThis.ClipperLib=Clip;
const {measureBoard,section,comparePlots,connectivity}=await import('../src/analysis.js');
const {insidePlot,plot}=await import('../src/plots.js');
const layer=(features,side='Top',kind='Copper')=>({...sheet(side+' '+kind,kind,side,features,'Gerber'),visible:true,opacity:1});
const hole=(x,y,d=.4,plating='Plated')=>flash(x,y,circle(d),{plating});
const drills=features=>({...layer(features,'','Drill'),span:'Through'});
const pad=(x,y,d=2)=>flash(x,y,circle(d));
const profile=region([[[0,0],[20,0],[20,10],[0,10]]]);

test('snaps to placed centres, edges, line intersections and orthogonal projections',()=>{
  const viewer={view:{s:100},geometry:new Artwork(()=>null)};
  const state={measure:[],layers:[layer([{type:'group',x:3,y:1,angle:90,scale:2,children:[pad(1,0)]},
    stroke([[6,5],[10,5]],.3),stroke([[8,3],[8,7]],.3)])]};
  const snap=(p,mode)=>snapPoint(viewer,state,p,mode);
  assert.deepEqual(snap([3.01,3],'Centre').point,[3,3]);
  assert.deepEqual(snap([4.98,3],'Edge').point,[5,3]);
  assert.deepEqual(snap([8.04,5.04],'Auto').point,[8,5]);
  assert.deepEqual(constrain([1,2],[3,4],'Horizontal'),[3,2]);
  assert.deepEqual(constrain([1,2],[3,4],'Vertical'),[1,4]);
  state.layers[0].visible=false;
  assert.equal(snap([3,3],'Centre'),undefined);
});

test('a partial arc can be snapped at its centre outside its artwork bounds',()=>{
  const viewer={view:{s:100},geometry:new Artwork(()=>null)};
  const state={measure:[],layers:[layer([stroke([[5,0],[4,3,0,0,false]],.2)])]};
  assert.deepEqual(snapPoint(viewer,state,[.01,0],'Centre').point,[0,0]);
});

test('minimum clearance respects radius, trace width, containment and rotated rectangles',()=>{
  const [a,b,c,d]=[...items(layer([pad(0,0),stroke([[3,-3],[3,3]],.5),
    flash(6,0,rectangle(2,4),{angle:90}),pad(.25,0,.1)]))];
  assert.equal(distance(...minimumPair(a,b)),1.75);
  assert.ok(Math.abs(distance(...minimumPair(b,c))-.75)<1e-8);
  assert.equal(distance(...minimumPair(a,d)),0);
});

test('nested drills have world coordinates, scaled sizes and safe CSV fields',()=>{
  const l=drills([{type:'group',x:5,y:0,scale:2,children:[{...hole(1,1),net:'=1+2',component:'U1',pin:'1'},pad(2,2)]}]);
  const {holes,parts,nets,groups}=catalog([l]);
  assert.deepEqual(holes[0].centre,[7,2]);
  assert.equal(groups.length,2);
  assert.equal(parts.get('U1')[0].diameter,.8);
  assert.equal(nets.get('=1+2').length,1);
  assert.ok(drillCsv(holes).includes('"\'=1+2"'));
});

test('ODB++ EDA feature IDs survive skipped records and identify component pins',()=>{
  const entries={'matrix/matrix':'LAYER {\nTYPE=SIGNAL\nROW=1\nNAME=top\n}',
    'steps/pcb/eda/data':'LYR top\nNET BAD\nFID C 0 0\nNET GND\nSNT TOP T 0 0\nFID C 0 1',
    'steps/pcb/layers/top/features':'UNITS=MM\n$0 r500 M\nP 1 2 99 P 0 0\nP 4 2 0 P 0 0',
    'steps/pcb/layers/comp_+_top/components':'CMP 0 4 2 0 N U1 Chip\nTOP 0 4 2 0 N 1 1 A1'};
  const {boards}=parseODB(Object.entries(entries).map(([name,text])=>({name,data:Buffer.from(text)})),'');
  attachNets(boards);attachNets(boards);
  const {nets}=catalog(boards[0].layers);
  assert.equal(nets.size,1);
  const [r]=nets.get('GND');
  assert.equal(r.info.component,'U1');assert.equal(r.info.pin,'A1');
});

test('ODB++ NET names exclude attributes and IDs with or without whitespace',()=>{
  const records=['GND','/USB_D_P;;ID=78','/USB_D_N ;;ID=79','DATA[0];0=1,2;ID=80',
    'DATA[1] ; 0=1,2','DATA[2];0=1','$NONE$;;ID=81','$NONE$ ;0=1',';0=1;ID=82'];
  const top=layer(records.map((_,i)=>pad(i,0)));
  const eda=['LYR top',...records.map((r,i)=>'NET '+r+'\nFID C 0 '+i)].join('\n');
  top.name='top';
  attachNets([{layers:[top],eda:Buffer.from(eda)}]);
  assert.deepEqual(top.features.map(f=>f.net),['GND','/USB_D_P','/USB_D_N','DATA[0]','DATA[1]','DATA[2]',
    undefined,undefined,undefined]);
  assert.equal(catalog([top]).nets.size,6);
});

test('component picks cover BGA gaps, prioritise direct hits and ignore remote labels',()=>{
  const pads=[[1,1],[1,9],[9,1],[9,9]].map(([x,y])=>({...pad(x,y,1),component:'U1'}));
  const label={type:'text',text:'U1',x:20,y:5,h:1,component:'U1'};
  const top=layer([...pads,label,{...pad(5,5),component:'R1'}]);
  const state={layers:[top],viewSide:'Top'};
  const pick=componentPicker(catalog(state.layers).parts);
  assert.equal(pick([3,5],state).name,'U1');
  assert.equal(pick([5,5],state).name,'R1');
  const hit={info:{component:'U1'},parents:[],layer:top};
  assert.equal(pick([5,5],state,hit).name,'U1');
  assert.equal(pick([15,5],state),undefined);
  assert.equal(pick([20,5],state,hit).name,'U1');
  top.opacity=0;
  assert.equal(pick([3,5],state),undefined);
});

test('component picks follow visible faces, solo layers and individual repeated copies',()=>{
  const group=x=>({type:'group',repeat:true,x,y:0,angle:90,children:[1,5].map(u=>({
    type:'group',x:u,y:0,component:'U1',children:[pad(0,0,1)]}))});
  const top=layer([group(2),group(22)]);
  const bottom=layer([{...pad(2,3),component:'C1'}],'Bottom');
  const state={layers:[top,bottom],viewSide:'All'};
  const pick=componentPicker(catalog(state.layers).parts);
  assert.equal(pick([2,3],state).name,'U1');
  assert.equal(pick([12,3],state),undefined);
  const copy=pick([22,3],state);
  assert.equal(copy.members.length,2);
  assert.equal(copy.members[0].parents[1].x,22);
  state.viewSide='Bottom';
  assert.equal(pick([2,3],state).name,'C1');
  state.solo=true;state.active=top;
  assert.equal(pick([2,3],state).name,'U1');
  state.solo=false;bottom.visible=false;
  assert.equal(pick([2,3],state).name,'U1');
});

test('hidden ODB++ placement pins allow board picking without EDA feature links',()=>{
  const entries={'matrix/matrix':'LAYER {\nTYPE=SIGNAL\nROW=1\nNAME=top\n}',
    'steps/pcb/layers/top/features':'UNITS=MM\n$0 r500 M\nP 1 2 0 P 0 0',
    'steps/pcb/layers/comp_+_top/components':'UNITS=MM\nCMP 0 5 5 0 N U1 BGA\nTOP 0 1 2 0 N 1 1 A1\nTOP 1 9 8 0 N 2 1 J9'};
  const {boards}=parseODB(Object.entries(entries).map(([name,text])=>({name,data:Buffer.from(text)})),'');
  const layers=boards[0].layers;
  const top=layers.find(l=>l.kind==='Copper');
  Object.assign(top,{visible:true,opacity:1,side:'Top'});
  const pick=componentPicker(catalog(layers).parts);
  const state={layers,viewSide:'Top'};
  assert.equal(pick([2,3],state).name,'U1');
  assert.equal(pick([11,3],state),undefined);
  top.visible=false;
  assert.equal(pick([2,3],state),undefined);
});

test('connectivity uses final copper polarity, plating and drill spans',()=>{
  const top=layer([stroke([[2,5],[18,5]],1),{...pad(10,5),clear:true}]);
  const lower=layer([pad(2,5)],'Bottom');
  const mid=layer([pad(2,5)],'Inner');
  const plated=drills([hole(2,5)]);
  const count=d=>connectivity({layers:[top,mid,lower,d],profile}).length;
  assert.equal(count(plated),2);
  assert.equal(count(drills([hole(2,5,.4,'Non-plated')])),4);
  assert.equal(count({...plated,span:'Top',from:top.name,to:mid.name}),3);
  const paths=plot(top,profile);
  assert.ok(insidePlot([5,5],paths));
  assert.ok(!insidePlot([10,5],paths));
});

test('a non-plated hole can sever a drawn trace',()=>{
  const top=layer([stroke([[1,2],[8,2]],.3)]);
  assert.equal(connectivity({layers:[top,drills([hole(4,2,.7,'Non-plated')])],profile}).length,2);
});

test('manufacturing returns measured dimensions and locations without fabrication limits',()=>{
  const top=layer([stroke([[.05,2],[.05,3]],.08),pad(2,5,.2)]);
  const mask=layer([pad(5,5),pad(7.05,5)],'Top','Solder mask');
  const d=drills([hole(2,5,.15),hole(2.3,5,.2)]);
  const {results,notes}=measureBoard({layers:[top,mask,d],profile,declared:2});
  assert.ok(notes.includes('Copper stack incomplete.'));
  for(const [name,expected] of Object.entries({'Pad ring':.025,'Hole diameter':.15,'Drawn trace':.08,
    'Hole spacing':.125,'Mask web':.05,'Copper to edge':.01,'Hole to copper':.1})) {
    const measurement=results.find(r=>r.name===name);
    assert.ok(measurement?.bounds.every(Number.isFinite),name);
    assert.ok(Math.abs(measurement.value-expected)<.002,name+' '+measurement.value);
  }
});

test('copper gaps use separate resolved regions including cutouts, hidden layers and negative planes',()=>{
  const top=layer([pad(4,4),pad(6.05,4)]);
  const bottom={...layer([pad(5,5,4),{...pad(5,5,2),clear:true},pad(5,5,1)],'Bottom'),visible:false};
  const negative={...layer([pad(5,5,4),{...pad(5,5,2),clear:true}],'Inner'),negative:true};
  const {results}=measureBoard({layers:[top,bottom,negative],profile});
  const gaps=results.filter(r=>r.name==='Copper gap');
  assert.equal(gaps.length,3);
  for(const gap of gaps) {
    assert.ok(Math.abs(gap.value-[.05,.5,1][gap.index])<.003);
    assert.equal(distance(...gap.pair),gap.value);
  }
  const joined=layer([pad(4,4),pad(5,4)]);
  assert.ok(!measureBoard({layers:[joined]}).results.some(r=>r.name==='Copper gap'));
  assert.ok(measureBoard({layers:[negative]}).notes.some(n=>n.includes('needs a closed outline')));
});

test('pad ring uses nearest pad centre, offset, rotation and reached layers',()=>{
  const top=layer([flash(4,4,rectangle(2,1),{angle:90}),pad(4.85,4,1)]);
  const bottom=layer([pad(4.4,4,.6)],'Bottom');
  const d={...drills([hole(4.4,4,.4)]),span:'Top'};
  const {results}=measureBoard({layers:[top,bottom,d],profile});
  const rings=results.filter(r=>r.name==='Pad ring');
  assert.equal(rings.length,1);
  assert.ok(Math.abs(rings[0].value+.1)<1e-8);
  assert.equal(rings[0].related,2);
});

test('large films merge across batches and preserve holes and clear polarity',()=>{
  // The grid is one large island with many cutouts. A small island inside
  // a cutout and two other pads exercise both directions of the gap search.
  const grid=[];
  for(let i=0;i<=24;i++) {
    for(let j=0;j<24;j++) {
      grid.push(flash(1.5+j,i+1,rectangle(1.1,.2)));
      grid.push(flash(1+i,j+1.5,rectangle(.2,1.1)));
    }
  }
  const area=region([[[0,0],[32,0],[32,27],[0,27]]]);
  const top=layer([...grid,pad(12.5,12.5,.4),pad(28,2,1),pad(29.15,2,1)]);
  const gap=()=>measureBoard({layers:[top],profile:area}).results.find(r=>r.name==='Copper gap');
  assert.ok(Math.abs(gap().value-.15)<1e-8);
  top.features.push({...pad(29.15,2,1.2),clear:true});
  assert.ok(Math.abs(gap().value-.2)<1e-8);
  top.features.push(pad(29.05,2,1));
  assert.ok(Math.abs(gap().value-.05)<1e-8);
});

test('batched negative planes and masks respect the layer profile and keep nested islands',()=>{
  const features=Array.from({length:500},(_,i)=>flash(1+i%25,1+Math.floor(i/25),rectangle(.8)));
  const area=region([[[0,0],[26,0],[26,21],[0,21]]]);
  const mask={...layer(features,'Top','Solder mask'),layerProfile:area};
  const plane={...layer(features,'Inner'),layerProfile:area,negative:true};
  const {results}=measureBoard({layers:[mask,plane]});
  assert.ok(Math.abs(results.find(r=>r.name==='Mask web').value-.2)<1e-8);
  assert.ok(!results.some(r=>r.name==='Copper gap'));
});

test('drill minima preserve converted dimensions, slots and zero spacing without a pass/fail cutoff',()=>{
  const d=drills([hole(3,4,.199898),hole(3,4,.2),stroke([[1,2],[3,2]],.32)]);
  const {results}=measureBoard({layers:[d]});
  const value=name=>results.find(r=>r.name===name).value;
  assert.equal(value('Hole diameter'),.199898);
  assert.equal(value('Hole spacing'),0);
  assert.equal(value('Slot width'),.32);
});

test('section through a via cuts only the drill span and preserves plane clearances',()=>{
  const top=layer([pad(5,5)]),middle=layer([pad(5,5)],'Inner'),bottom={...layer([pad(5,5)],'Bottom'),negative:true};
  const d={...drills([hole(5,5)]),span:'Top',from:top.name,to:middle.name};
  const result=section({layers:[top,middle,bottom,d],profile,a:[0,5],b:[10,5]});
  assert.equal(result.holes[0].first,0);assert.equal(result.holes[0].last,1);
  assert.equal(result.rows[2].intervals.length,2);
  assert.ok(Math.abs(result.rows[0].intervals[0][0]-4)<.003);
  assert.ok(Math.abs(result.holes[0].ranges[0][1]-5.2)<.003);
});

test('revision matching, translation, drill moves and vector differences',()=>{
  const a=layer([pad(5,4)]),b=layer([pad(7,5)]);
  const da=drills([hole(1,1),hole(5,1),hole(1,6),hole(7,2),hole(10,4)]);
  const db=drills([hole(3,2),hole(7,2),hole(3,7),hole(9,3,.7),hole(12.1,5)]);
  assert.deepEqual(matchLayers([a,da],[db,b]),[[a,b],[da,db]]);
  const {shift}=align([da],[db]);
  assert.deepEqual(shift,[-2,-1]);
  const changes=drillChanges([da],[db],shift);
  assert.equal(changes.length,2);
  assert.match(changes[0].type,/Diameter/);assert.match(changes[1].type,/Moved/);
  assert.equal(comparePlots({a,b,shift}).changes.length,0);
  const out=comparePlots({a,b,shift:[0,0]});
  assert.deepEqual(out.changes.map(r=>r.type),['Added','Removed']);
});

test('export fits physical DPI or viewport, respects flip, bounds size and writes PNG density',async()=>{
  const v={bounds:[0,0,25.4,12.7],width:300,height:200,view:{x:4,y:9,s:10,flip:true}};
  const cam=exportCamera(v,'Board',600,'DPI');
  assert.deepEqual([cam.width,cam.height,cam.flip],[600,300,true]);
  assert.equal(exportCamera(v,'View',1500,'Width (px)').height,1000);
  assert.throws(()=>exportCamera(v,'Board',40000,'Width (px)'));
  const blob=await density(new Blob([createCanvas(4,4).toBuffer('image/png')]),600);
  const bytes=Buffer.from(await blob.arrayBuffer());
  assert.equal(bytes.readUInt32BE(bytes.indexOf('pHYs')+4),23622);
});

test('transparent PNG preserves the artwork across a tile boundary',async t=>{
  const canvas=()=>{
    const c=createCanvas(1,1);
    c.toBlob=fn=>fn(new Blob([c.toBuffer('image/png')]));
    return c;
  };
  globalThis.document={createElement:canvas};
  globalThis.requestAnimationFrame=setImmediate;
  globalThis.Path2D=Path2D;
  t.after(()=>{delete globalThis.document;delete globalThis.requestAnimationFrame;delete globalThis.Path2D;});
  const top={...layer([flash(10,5,rectangle(6,2))]),color:'#00ff00',index:0};
  const state={layers:[top],board:{},dimensions:[],units:'mm'};
  const viewer={bounds:[0,0,20,10],view:{flip:false}};
  const cam=exportCamera(viewer,'Board',2048,'Width (px)');
  const blob=await exportPng(state,viewer,cam,{layer:top},new AbortController().signal);
  const img=await loadImage(Buffer.from(await blob.arrayBuffer()));
  const c=createCanvas(img.width,img.height).getContext('2d');
  c.drawImage(img,0,0);
  assert.deepEqual([img.width,img.height],[2048,1024]);
  assert.equal(c.getImageData(5,5,1,1).data[3],0);
  for(const x of [1022,1023,1024,1025]) assert.equal(c.getImageData(x,512,1,1).data[3],255);
});

test('offline analysis worker handles vector and raster differences without changing base artwork',async()=>{
  const html=await readFile(new URL('../dist/index.html',import.meta.url),'utf8');
  const source=/<script type="text\/plain" id="analysis-source">([\s\S]*?)<\/script>/.exec(html)[1];
  const messages=[];
  class OffscreenCanvas {
    constructor(w,h){const c=createCanvas(w,h);c.transferToImageBitmap=()=>c;return c;}
  }
  const scope={navigator:{userAgent:'Chrome',appName:'Netscape'},OffscreenCanvas,Path2D,postMessage:m=>messages.push(m)};
  scope.self=scope;vm.runInNewContext(source,scope);
  const a=layer([pad(1,1)]),b=layer([pad(4,4)]);
  scope.onmessage({data:{task:'manufacturing',layers:[a,b],profile}});
  assert.ok(messages.pop().result.results.some(r=>r.name==='Copper to edge'));
  for(const task of ['geometry','raster']) {
    scope.onmessage({data:{task,a,b,profileA:profile,profileB:profile,shift:[0,0]}});
    const {result,error}=messages.pop();
    assert.equal(error,undefined);
    assert.ok(result.changes.some(r=>r.type==='Added'));
    assert.ok(result.changes.some(r=>r.type==='Removed'));
  }
});
