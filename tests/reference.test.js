import test from 'node:test';
import assert from 'node:assert/strict';
import Clip from 'clipper-lib';
import {circle,flash,region,sheet,stroke} from '../src/model.js';
import {signalStack,usedStackInputs} from '../src/signal-stack.js';

globalThis.ClipperLib=Clip;
const {signalIndex}=await import('../src/signals.js');
const {fieldSolver}=await import('../src/signal-field.js');
const box=(x1=-2,x2=12,y1=-3,y2=3)=>[[x1,y1],[x2,y1],[x2,y2],[x1,y2]];
const plane=(...holes)=>region([box(),...holes],{net:'GND'});
const trace=(name='D',y=0)=>stroke([[0,y],[10,y]],.15,{net:name});
const close=(a,b)=>assert.ok(Math.abs(a-b)<1e-6,a+' != '+b);
function board(foils,extra=[],profile) {
  const layers=foils.map((fs,i)=>sheet('L'+(i+1),'Copper',i===0?'Top':i===foils.length-1?'Bottom':'Inner',
    Array.isArray(fs)?fs:fs.features,'Gerber',{copperNumber:i+1,...(Array.isArray(fs)?{}:fs)})).concat(extra);
  const stack=signalStack(layers);
  for(const l of stack) Object.assign(l,{gap:.1,dk:4,thickness:.035});
  const run=signalIndex({layers,profile});
  return {stack,inspect:(params={})=>run({name:'D',stack,...params})};
}

test('a slot switches one side to a farther reference for exactly its extent',()=>{
  const {stack,inspect}=board([[plane()],[plane(box(4,6))],[trace()],[plane()]]);
  stack[0].dk=3;
  const out=inspect(),[a,b,c]=out.sections;
  assert.deepEqual(out.sections.map(s=>s.length),[4,2,4]);
  assert.deepEqual(b.refs,{above:0,below:3,status:'farther'});
  assert.equal(a.refs.status,'adjacent');close(a.z,c.z);
  const other=fieldSolver()().solve([{gap:.235,dk:.235/(.1/3+.135/4)},stack[2],{}],1,.15);
  close(b.z,other.z);assert.ok(b.z>a.z);
  close(out.delay,8*a.ps+2*b.ps);close(out.net.planar,10);
  const used=usedStackInputs(stack,out.sections);
  assert.ok(used[0].gap&&used[1].thickness&&!used[0].thickness);
  const reverse=inspect({paths:{D:out.ends.map(e=>e.id).reverse()}});
  close(reverse.delay,out.delay);close(reverse.sections[0].a[0],10);
  assert.equal(reverse.pathCount,3);
  const part=inspect({paths:{D:[{i:2,p:[3,0]},{i:2,p:[7,0]}]}});
  close(part.planar,4);close(part.net.planar,10);close(part.delay,2*(a.ps+b.ps));
});

test('one-sided stripline keeps resin to the open face, mirrors and updates with edits',()=>{
  const {stack,inspect}=board([[],[trace()],[plane()]]);
  const [a]=inspect().sections;
  assert.deepEqual(a.refs,{above:null,below:2,status:'one-sided'});
  close(a.z,board([[plane()],[trace()],[]]).inspect().sections[0].z);
  const exposed=board([[trace()],[plane()]]).inspect().sections[0];
  assert.ok(a.z<exposed.z&&a.er>exposed.er);
  stack[0].dk=3;
  assert.ok(inspect().sections[0].z>a.z);
  const b=board([[trace()],[plane(box(2,8,.2,.3))]]);
  assert.equal(b.inspect().sections.length,1);
  b.stack[0].gap=.15;
  assert.deepEqual(b.inspect().sections.map(s=>s.refs.status),['adjacent','missing','adjacent']);
});

test('narrow clearances, drill spans, profile clipping and negative planes',()=>{
  const drill=sheet('via','Drill','Inner',[flash(5,0,circle(.2)),stroke([[0,0],[10,0]],0)],
    'Gerber',{from:'L1',to:'L2'});
  const layers=[[trace()],{negative:true,features:[region([box(3,3.005)])]},[plane()]];
  const {inspect}=board(layers,[drill],region([box(-1,9)]));
  const out=inspect();
  assert.deepEqual(out.sections.map(s=>s.refs.below),[1,2,1,2,1,null]);
  close(out.sections[1].length,.005);close(out.sections[3].length,.2);
  close(out.net.planar,10);
  assert.equal(board(layers).inspect().sections[0].refs.below,2);
});

test('reject isolated pads, thin strokes and own copper, flag nominal skew timing',()=>{
  const {inspect}=board([[trace()],[flash(5,0,circle(2)),trace('B',0),region([box()],{net:'D'})]]);
  const out=inspect({group:['D']});
  assert.deepEqual(out.sections.map(s=>s.refs.status),['missing']);
  assert.ok(out.group[0].nominal);close(out.group[0].delay,out.delay);
  const cleared=board([[trace()],[plane(),region([box(1,9)],{clear:true}),region([box(3,7)])]]);
  assert.deepEqual(cleared.inspect().sections.map(s=>s.refs.status),['adjacent','missing','adjacent','missing','adjacent']);
});

test('a clearance under the mate changes differential impedance only on the common run',()=>{
  const {inspect}=board([[trace('D_P'),trace('D_N',.35)],[plane(box(2,8,.28,.42))],[plane()]]);
  const out=inspect({name:'D_P',group:['D_P','D_N']});
  assert.deepEqual(out.sections.map(s=>s.pairRefs.status),['adjacent','farther','adjacent']);
  const [a,b,c]=out.sections;
  assert.ok(b.pair.differential>a.pair.differential);
  close(a.z,b.z);close(a.z,c.z);close(b.length,6);
  close(b.mateRun.a[0],2);close(b.mateRun.b[0],8);
  const other=inspect({name:'D_N'});
  close(other.delay,out.group[1].delay);
  close(other.sections[1].pair.differential,b.pair.differential);
});

test('diagonal trace detects the full width of a slot and a missing pair reference',()=>{
  const diagonal=stroke([[0,0],[2,2]],.2,{net:'D'});
  const {inspect}=board([[diagonal],[plane(box(.9,1.1))]]);
  const [a,b,c]=inspect().sections;
  assert.equal(b.refs.status,'missing');
  close(b.length,.2*Math.SQRT2+.4);
  close(a.length,c.length);
  const pair=board([[trace('D_P'),trace('D_N',.35)],[plane(box(2,8,.28,.42))]]);
  const out=pair.inspect({name:'D_P'});
  assert.equal(out.sections[1].refs.status,'adjacent');
  assert.equal(out.sections[1].pairRefs.status,'missing');
  assert.ok(out.sections[1].pair.differential>0);
});
