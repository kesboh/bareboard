import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';
import Clip from 'clipper-lib';
import {createCanvas} from '@napi-rs/canvas';
import {unitScale,dimension,coordinate} from '../src/units.js';
import {align,matchLayers,pairLayer,revisionLayers,drillChanges,changeLabel,compareBoard} from '../src/revisions.js';
import {flash,circle,rectangle,sheet,stroke} from '../src/model.js';

globalThis.ClipperLib=Clip;
const {comparePlots}=await import('../src/analysis.js');
const layer=(name,kind,features=[],extra={})=>sheet(name,kind,'',features,'Gerber',extra);
const hole=(x,y,d=.3,plating='Plated')=>flash(x,y,circle(d),{plating});
const pad=(x,y)=>flash(x,y,rectangle(.7,.9));
const make=(a,b,shift=[0,0])=>({
  pairs:matchLayers(revisionLayers(a),revisionLayers(b)),first:{layers:a},second:{layers:b},shift,method:'geometry'
});

test('mil display scales coordinates and distances without changing board units',()=>{
  assert.equal(dimension(25.4,'mil'),'1000.000 mil');
  assert.equal(dimension(.0254,'mil',4,true),'1 mil');
  assert.equal(dimension(.0254,'in'),'0.0010 in');
  assert.equal(coordinate(-.0127,'mil'),'-0.500');
  assert.equal(coordinate(-1e-15,'mil'),'0.000');
  assert.equal(unitScale('mil')*100,2.54);
});

test('exact matches survive deletion and manual matches leave displaced artwork unpaired',()=>{
  const old=layer('Old','Copper'),keep=layer('Keep','Copper'),copy=layer('KEEP','Copper');
  const b=layer('New','Silkscreen'),a=layer('Legend','Silkscreen');
  const pairs=matchLayers([old,keep,a],[b,copy]);
  assert.deepEqual(pairs,[[old,undefined],[keep,copy],[a,b]]);
  const remapped=pairLayer(pairs,old,b);
  assert.deepEqual(remapped,[[old,b],[keep,copy],[a,undefined]]);
  assert.deepEqual(pairLayer(remapped,old,undefined).at(-1),[undefined,b]);
  assert.equal(matchLayers([layer('a','Copper',[],{copperNumber:2})],
    [layer('b','Copper',[],{copperNumber:3})]).length,2);
});

test('board comparison includes hidden layers, missing artwork and metadata-only drill changes',()=>{
  const holeA=layer('PTH','Drill',[hole(1,2),stroke([[2,2],[3,2]],.2,{plating:'Plated'})],{from:'L1',to:'L4'});
  const holeB=layer('PTH','Drill',[hole(1,2,.3,'Non-plated'),stroke([[2,2],[3,2]],.2,{plating:'Non-plated'})],{from:'L1',to:'L3'});
  const a=[layer('Signal','Copper',[pad(2,4)],{visible:false}),layer('Gone','Paste'),holeA,
    layer('Silk','Silkscreen',[pad(1,2)]),layer('Notes','Other',[],{context:'MISC'})];
  const b=[layer('Signal','Copper',[pad(5,4)]),holeB,layer('Silk','Silkscreen',[pad(1,2)]),layer('New','Outline')];
  const progress=[];
  const out=compareBoard(make(a,b),input=>({...comparePlots(input),drills:drillChanges([input.a],[input.b],input.shift)}),s=>progress.push(s));
  assert.deepEqual(out.layers.map(l=>l.status),['Changed','Removed','Changed','Unchanged','Added']);
  assert.equal(out.layers[0].added,1);
  assert.equal(out.layers[0].removed,1);
  assert.equal(out.layers[2].drills,2);
  assert.equal(out.layers[2].added,0);
  assert.match(out.layers[2].notes[0],/Drill span.*L4.*L3/);
  assert.ok(progress.length>=out.layers.length);
  assert.equal(changeLabel(drillChanges([holeA],[holeB],[0,0])[0],'mil'),'Plating · Plated → Non-plated');
  assert.equal(changeLabel({type:'Diameter',sizes:[.254,.508]},'mil'),'Diameter · 10 mil → 20 mil');
});

test('placements without net names, named pin changes and stack data are compared separately',()=>{
  const part=(x,component)=>flash(x,2,circle(.1),{component});
  const pins=net=>layer('Signal','Copper',[{...pad(1,1),component:'U1',pin:'3',net}]);
  const a=[layer('Parts','Components',[part(1,'U1'),part(5,'C1')],{placementRecords:true}),pins('CLK')];
  const b=[layer('Parts','Components',[part(2,'U1'),part(3,'R1')],{placementRecords:true}),pins('CLK2')];
  const data=make(a,b);
  data.first.stackup={thickness:1.6,rows:[{material:'FR4'}]};
  data.second.stackup={thickness:1.2,rows:[{material:'PI'}]};
  const out=compareBoard(data,comparePlots);
  assert.equal(out.layers[0].status,'Unchanged');
  assert.deepEqual(out.components.map(c=>c.description),['Moved','Removed','Added']);
  assert.equal(out.nets[0].description,'CLK → CLK2');
  assert.deepEqual(out.stack.map(r=>r.to),[1.2,'PI']);
  assert.deepEqual(out.notes,[]);
});

test('assembly drawings with reclassified roles stay paired and separate from placements',()=>{
  const first=layer('Assembly','Other',[pad(2,2)]);
  const second=layer('Assembly','Components',[pad(3,2)]);
  const records=layer('Placements','Components',[],{placementRecords:true});
  const report=compareBoard(make([first],[second,records]),comparePlots);
  assert.equal(report.layers.length,1);
  assert.equal(report.layers[0].status,'Changed');
  assert.match(report.layers[0].notes[0],/Other → Components/);
  assert.equal(report.layers[0].removed,1);
});

test('failed layer comparisons stay distinct from unchanged layers and processing continues',()=>{
  const a=[layer('A','Copper'),layer('B','Drill')];
  const out=compareBoard(make(a,a),({a})=>{
    if(a.kind==='Copper') throw Error('Incomplete geometry');
    return {changes:[]};
  });
  assert.deepEqual(out.layers.map(l=>l.status),['Unavailable','Unchanged']);
  assert.deepEqual(out.layers[0].notes,['Incomplete geometry']);
});

test('offline board comparison aligns a rotated revision in vector and raster modes',async()=>{
  const points=[[1,1],[4,2],[2,6],[8,3],[10,5]];
  const a=[layer('D','Drill',points.map(([x,y])=>hole(x,y))),layer('Top','Copper',[pad(4,2)])];
  const b=[layer('D','Drill',points.map(([x,y])=>hole(y+10,20-x))),
    layer('Top','Copper',[flash(12,16,rectangle(.9,.7))])];
  const {shift,rotation}=align(a,b,null,null,'auto');
  assert.equal(rotation,90);
  assert.deepEqual(shift,[20,-10]);
  assert.deepEqual(drillChanges(a,b,shift,rotation),[]);
  const html=await readFile(new URL('../dist/index.html',import.meta.url),'utf8');
  const source=/<script type="text\/plain" id="analysis-source">([\s\S]*?)<\/script>/.exec(html)[1];
  const replies=[];
  class OffscreenCanvas {
    constructor(w,h){return createCanvas(w,h);}
  }
  const scope={navigator:{userAgent:'Chrome',appName:'Netscape'},atob,TextDecoder,OffscreenCanvas,postMessage:m=>replies.push(m)};
  scope.self=scope;vm.runInNewContext(source,scope);
  for(const method of ['geometry','raster']) {
    await scope.onmessage({data:{task:'revisionBoard',...make(a,b,shift),rotation,method}});
    const reply=replies.at(-1);
    assert.equal(reply.error,undefined);
    assert.deepEqual(Array.from(reply.result.layers,l=>l.status),['Unchanged','Unchanged'],method);
    assert.ok(!reply.result.bitmaps);
  }
});
