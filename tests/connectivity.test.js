import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFile} from 'node:fs/promises';
import Clip from 'clipper-lib';
import {circle,flash,rectangle,region,stroke} from '../src/model.js';
import {electricalLayer} from '../src/inspection.js';
import {parseNetlist} from '../src/drill.js';
import {renderHandler} from '../src/render-handler.js';
import {RenderQueue} from '../src/render-queue.js';

globalThis.ClipperLib=Clip;
const {connectivityIndex}=await import('../src/analysis.js');
const copper=(index,side,features)=>({kind:'Copper',index,side,name:side,format:'Gerber',features});
const pad=(x,y,extra)=>flash(x,y,circle(.8),extra);
const hole=(x,y,plating='Plated')=>flash(x,y,circle(.2),{plating});
const drills=features=>({kind:'Drill',span:'Through',features});
const profile=region([[[-1,-1],[21,-1],[21,12],[-1,12]]]);

test('IPC-D-356A access confines coincident pad names to their copper layers',()=>{
  const netlist=parseNetlist([
    'P  VER IPC-D-356A',
    '327FRONT            U1    -1          A01X+000000Y+000000',
    '327BACK             U2    -1          A06X+000000Y+000000',
    '327INNER            U3    -1          A03X+000000Y+000000',
    '327MISSING          U4    -1          A07X+000000Y+000000'
  ].join('\n'),'board.ipc');
  const top=copper(9,'Top',[pad(0,0)]);
  const bottom=copper(0,'Bottom',[pad(0,0)]);
  const inner=[2,3,4,5].map(n=>({...copper(n,'Inner',[pad(0,0)]),fileFunction:'Copper,L'+n+',Inr'}));
  const layers=[bottom,netlist,...inner.reverse(),top];
  const index=connectivityIndex({layers});
  const pick=source=>index.select({source,point:[0,0]}).nets;
  assert.deepEqual(pick(0),['BACK']);
  assert.deepEqual(pick(9),['FRONT']);
  assert.equal(index.list().length,6);
  assert.deepEqual(pick(3),['INNER']);
  assert.deepEqual(pick(2),[]);
  assert.deepEqual(pick(4),[]);
  assert.deepEqual(pick(5),[]);
});

test('IPC-D-356 respects incomplete stacks and leaves actual layer links to plated drills',()=>{
  const netlist=parseNetlist([
    'P  UNITS CUST 1',
    '327BACK             U1    -1          A04X+000000Y+000000',
    '327ABSENT           U2    -1          A02X+000000Y+000000',
    '327L3               U4    -1          A03X+000000Y+000000',
    '317BOTH             VIA   -    MD0200PA00X+002000Y+000000',
    '327LEGACY           U3    -1             X+004000Y+000000'
  ].join('\n'),'board.net');
  const pads=()=>[pad(0,0),pad(2,0),pad(4,0)];
  const top=copper(0,'Top',pads()),bottom=copper(1,'Bottom',pads());
  const layers=[top,bottom,netlist,drills([hole(2,0)])];
  const index=connectivityIndex({layers,copperCount:4});
  const pick=(source,x)=>index.select({source,point:[x,0]});
  assert.deepEqual(pick(0,0).nets,[]);
  assert.deepEqual(pick(1,0).nets,['BACK']);
  assert.deepEqual(pick(0,2.2).nets,['BOTH']);
  assert.equal(pick(0,2.2).id,pick(1,2.2).id);
  assert.deepEqual(pick(1,4).nets,['LEGACY']);
  assert.notEqual(pick(0,4).id,pick(1,4).id);
  const inner={...copper(2,'Inner',pads()),manualAssignment:true,copperNumber:3};
  const partial=connectivityIndex({layers:[...layers,inner]});
  assert.deepEqual(partial.select({source:2,point:[0,0]}).nets,['L3']);
  assert.deepEqual(partial.select({source:1,point:[0,0]}).nets,[]);
});

test('a pick traces only reachable layers, follows chained vias and retains IDs after listing',()=>{
  const top=copper(4,'Top',[pad(0,0,{net:'VDD',holeDiameter:.2}),pad(10,0)]);
  const mid=copper(6,'Inner',[stroke([[0,0],[5,0]],.5)]);
  const bottom=copper(9,'Bottom',[pad(5,0),pad(10,0)]);
  const a={...drills([hole(0,0)]),span:'Top',from:'Top',to:'Inner'};
  const b={...drills([hole(5,0)]),span:'Bottom',from:'Inner',to:'Bottom'};
  const testPoints={kind:'Netlist',features:[pad(5.2,0,{net:'TEST'})]};
  const log=[];
  const index=connectivityIndex({layers:[a,top,mid,bottom,b,testPoints]},label=>log.push(label));
  const pick=(source,x)=>index.select({source,point:[x,0]});
  const single=pick(4,10);
  assert.deepEqual(single.sources,[4]);
  assert.ok(!log.some(l=>/Inner|Bottom/.test(l)));
  assert.equal(pick(4,0),null);
  const linked=pick(4,.2);
  assert.deepEqual(linked.sources,[4,6,9]);
  assert.deepEqual(linked.nets.sort(),['TEST','VDD']);
  assert.equal(pick(9,5.2).id,linked.id);
  const list=index.list();
  assert.equal(list.length,3);
  assert.ok(list.every(g=>!('features' in g)&&!('sources' in g)));
  assert.deepEqual(index.select(list[single.id]),single);
  assert.notEqual(pick(9,10).id,single.id);
});

test('disjoint batches preserve clear order, late redraws, narrow bridges and profile clipping',()=>{
  const pads=Array.from({length:300},(_,i)=>pad(i%30,Math.floor(i/30)));
  const layer=copper(1,'Top',[...pads,stroke([[0,5],[20,5]],.05),
    flash(9,5,rectangle(.9,1),{clear:true}),pad(9,5)]);
  const index=connectivityIndex({layers:[layer],profile});
  const pick=x=>index.select({source:1,point:[x,5]});
  assert.equal(pick(0).id,pick(8).id);
  assert.notEqual(pick(8).id,pick(10).id);
  assert.notEqual(pick(9).id,pick(10).id);
  assert.equal(pick(10).id,pick(20).id);
  assert.equal(pick(9.425),null);
  assert.equal(pick(25),null);
  assert.equal(index.list().length,9*22+4);
});

test('a negative plane with many holes retains its profile, cutouts and distinct drill plating',()=>{
  const hits=Array.from({length:180},(_,i)=>hole(i%20,Math.floor(i/20),'Non-plated'));
  const top={...copper(0,'Top',[pad(3,10)]),negative:true};
  const lower=copper(1,'Bottom',[pad(1,1),pad(2,10)]);
  const index=connectivityIndex({layers:[top,lower,drills([...hits,hole(2,10)])],profile});
  const pick=(x,y)=>index.select({source:0,point:[x,y]});
  for(const h of hits) assert.equal(pick(h.x,h.y),null);
  assert.equal(pick(3,10),null);
  assert.equal(pick(22,0),null);
  const plane=pick(15.3,4);
  assert.deepEqual(plane.sources,[0,1]);
  assert.notEqual(index.select({source:1,point:[1.2,1]}).id,plane.id);
  assert.equal(index.list().length,2);
});

test('bundled worker obtains only requested geometry from the right step and reuses it for picks and lists',async()=>{
  const html=await readFile(new URL('../dist/index.html',import.meta.url),'utf8');
  const source=/<script type="text\/plain" id="analysis-source">([\s\S]*?)<\/script>/.exec(html)[1];
  const silk={kind:'Silkscreen',index:0,get features(){assert.fail('unrelated layer was read');}};
  const layer=copper(1,'Top',Array.from({length:256},(_,i)=>pad(i,1)));
  const layers=[silk,layer];
  const handle=renderHandler([{layers:[]},{layers}]);
  const queue=new RenderQueue();
  queue.reset({stepIndex:1},{postMessage:data=>handle({data})});
  const active=layers.filter(electricalLayer);
  const port=queue.tracePort(active.map(l=>l.index));
  let receive;
  const scope={navigator:{userAgent:'Chrome',appName:'Netscape'},postMessage:msg=>{
    if(!msg.progress) receive(msg);
  }};
  scope.self=scope;vm.runInNewContext(source,scope);
  async function request(query,extra) {
    const response=new Promise(resolve=>{receive=resolve;});
    scope.onmessage({data:{task:'connectivity',query,...extra}});
    const {result,error}=await response;
    assert.equal(error,undefined);
    return result;
  }
  const selected=await request({source:1,point:[31,1]},
    {port,layers:active.map(({features,...metadata})=>metadata)});
  assert.equal(selected.features.length,1);
  const all=await request({list:true});
  assert.equal(all.length,256);
  assert.ok(all.every(g=>!g.features));
  const other=await request({source:1,point:[251,1]});
  assert.notEqual(selected.id,other.id);
  assert.equal((await request({id:selected.id})).features.length,1);
});

test('a lost render worker releases the pending trace for a local retry only once',()=>{
  const queue=new RenderQueue();
  let retries=0;
  const worker={postMessage(data){data.tracePort?.close();},terminate(){}};
  queue.reset({stepIndex:1,layers:[]},worker);
  queue.renderLocally=()=>{};
  queue.tracePort([],()=>retries++).close();
  const render=()=>queue.request({options:{visible:[]}},()=>{},()=>true);
  render();
  worker.onerror();
  assert.equal(retries,1);
  assert.equal(queue.tracePort([]),undefined);
  render();
  assert.equal(retries,1);
});
