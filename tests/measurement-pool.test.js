import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';
import Clip from 'clipper-lib';
import {flash,circle,rectangle,region,sheet,stroke} from '../src/model.js';
import {measurementLayers,measurementPool} from '../src/measurement-pool.js';

globalThis.ClipperLib=Clip;
const {measureBoard}=await import('../src/analysis.js');
const {measurementIndex}=await import('../src/measurement-index.js');
const {measurementClipper}=await import('../src/measurement-clipper.js');
const {measurementIslands,plotScale,shapePaths}=await import('../src/plots.js');
const {items}=await import('../src/inspection.js');
const profile=region([[[0,0],[30,0],[30,24],[0,24]]]);
const features=Array.from({length:500},(_,i)=>flash(1+i%25,1+Math.floor(i/25),rectangle(.8)));
const top=sheet('A','Copper','Top',features,'Gerber');
const bottom=sheet('B','Copper','Bottom',[{type:'group',x:0,y:0,children:features}],'Gerber',{visible:false});
const drill=sheet('H','Drill','',[flash(1,1,circle(.2))],'Gerber',{span:'Top'});
const mask=sheet('M','Solder mask','Top',features.slice(0,2),'Gerber');
const layers=measurementLayers([bottom,{kind:'Components'},drill,top,mask]);
const request={task:'manufacturing',layers,profile,declared:3};

function harness(limit) {
  const messages=[],workers=[];
  const pool=measurementPool(()=>{
    const worker={
      postMessage(data){this.request=structuredClone(data);},
      finish(){this.onmessage({data:{result:measureBoard(this.request)}});},
      terminate(){this.stopped=true;}
    };
    workers.push(worker);
    return worker;
  },limit);
  pool.onmessage=({data})=>messages.push(data);
  pool.onerror=error=>assert.fail(error.message);
  pool.postMessage(request);
  return {pool,workers,messages};
}

test('parallel measurements keep sorted layer order, original indices, spans and coverage notes',()=>{
  const {pool,workers,messages}=harness(4);
  assert.equal(workers.length,2);
  const [first,second]=workers;
  assert.equal(first.request.part,3);
  assert.equal(second.request.part,0);
  assert.equal(first.request.layers[0].features.length,0);
  assert.equal(first.request.layers[2].features.length,1);
  assert.equal(second.request.layers[2].features.length,0);
  second.finish();
  assert.ok(messages[0].partial.some(r=>r.index===0));
  second.finish();
  second.finish();
  first.finish();
  assert.deepEqual(messages.at(-1).result,measureBoard(request));
  pool.terminate();
  assert.ok(workers.every(w=>w.stopped));
});

test('cancel terminates pending layer work and ignores queued replies',()=>{
  const {pool,workers,messages}=harness(2);
  pool.terminate();
  assert.ok(workers.every(w=>w.stopped));
  workers[0].onmessage({data:{result:{results:[],notes:[]}}});
  workers[1].onerror(Error('late error'));
  assert.equal(messages.length,0);
  assert.equal(workers.length,2);
});

test('a worker failure retires its peers and retries the complete board once',()=>{
  const {pool,workers,messages}=harness(2);
  workers[0].onerror(Error('unavailable'));
  assert.equal(workers.length,3);
  assert.ok(workers[0].stopped&&workers[1].stopped);
  assert.equal(workers[2].request.part,undefined);
  workers[2].finish();
  assert.deepEqual(messages.at(-1).result,measureBoard(request));
  pool.terminate();
});

test('standalone worker measures locally with Wasm and falls back when disabled',async()=>{
  const html=await readFile(new URL('../dist/index.html',import.meta.url),'utf8');
  const source=/<script type="text\/plain" id="analysis-source">([\s\S]*?)<\/script>/.exec(html)[1];
  const featuresWithClear=[...features,flash(1,1,circle(.6),{clear:true}),flash(1,1,circle(.4))];
  const input={...request,accelerate:true,layers:[top,{...bottom,features:featuresWithClear},
    {...top,negative:true,layerProfile:profile},{...mask,features},drill]};
  const expected=measureBoard(input);
  for(const mode of ['enabled','disabled','blocked']) {
    const wasm=mode==='enabled';
    const messages=[];
    const scope={navigator:{userAgent:'Chrome',appName:'Netscape'},TextDecoder,atob,
      postMessage:m=>messages.push(m)};
    if(mode==='disabled') scope.WebAssembly=undefined;
    scope.self=scope;
    vm.runInNewContext(source,scope,{contextCodeGeneration:{strings:false,wasm}});
    await scope.onmessage({data:input});
    const reply=messages.at(-1);
    assert.equal(reply.error,undefined);
    assert.equal(!!reply.wasm,wasm);
    const dimensions=out=>out.results.map(({index,name,value,related})=>({index,name,value,related}));
    assert.deepEqual(dimensions(structuredClone(reply.result)),dimensions(expected));
  }
});

test('Wasm pairs skip cutouts in one island and keep a separate outline and point index',async()=>{
  const index=await measurementIndex();
  const rect=(x,y,w,h)=>[[x,y],[x+w,y],[x+w,y+h],[x,y+h]]
    .map(([x,y])=>({X:Math.round(x*plotScale),Y:Math.round(y*plotScale)}));
  const cutouts=Array.from({length:64},(_,i)=>rect(i%8+1,Math.floor(i/8)+1,.9,.9));
  const plane=[rect(0,0,10,10),...cutouts];
  index.build([[rect(-2,-2,14,14)]],true);
  index.build([plane]);
  assert.equal(index.gap().value,Infinity);
  index.build([plane,[rect(4.2,4.2,.4,.4)]]);
  assert.ok(Math.abs(index.gap().value-.2)<1e-12);
  assert.equal(index.edge().value,2);
  assert.deepEqual(index.nearest([11,5]).pair,[[11,5],[10,5]]);
  // Replacing the layer must leave no stale vertices, even if a branch
  // has coincident centres or the two closest segments actually cross.
  index.build([[rect(0,0,10,1)],[rect(4,-2,1,6)]]);
  assert.equal(index.gap().value,0);
  assert.equal(index.edge().value,0);
});

test('accelerated apertures and offsets preserve fractional placement, caps, holes and polarity',async()=>{
  const clipper=await measurementClipper(),geometry=await measurementIndex();
  const pads=Array.from({length:625},(_,i)=>flash(1.0000049+i%25,1.0000051+Math.floor(i/25),
    i%2?circle(.3500098):rectangle(.3,.4,0,.05)));
  const film={...top,features:pads};
  const records=[...items(film)];
  const expected=records.flatMap(r=>shapePaths(r));
  const actual=measurementIslands(film,null,records,undefined,false,clipper).flat();
  // Discard duplicate closing points and contour ordering for comparison.
  const vertices=paths=>[...new Set(paths.flat().map(p=>p.X+','+p.Y))].sort();
  assert.deepEqual(vertices(actual),vertices(expected));
  for(const cap of ['round','butt']) {
    const artwork=[...pads,stroke([[27,1],[27,3],[28,3]],.21,{cap}),
      flash(27,5,circle(1.5,.8)),flash(27,5,circle(.71)),
      region([[[26,7],[29,7],[29,11],[26,11]],[[27,8],[28,8],[28,10],[27,10]]]),
      flash(28,3,circle(.3),{clear:true}),flash(28,3,circle(.24))];
    const input={layers:[{...top,features:artwork},drill],profile};
    const result=measureBoard({...input,clipper,geometry});
    const minima=out=>out.results.map(({name,index,related,value})=>({name,index,related,value}));
    assert.deepEqual(minima(result),minima(measureBoard(input)));
    for(const row of result.results) if(row.pair) {
      const [[x,y],[u,v]]=row.pair;
      assert.ok(Math.abs(Math.hypot(x-u,y-v)-row.value)<1e-10);
    }
  }
});
