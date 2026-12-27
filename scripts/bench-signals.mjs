import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {basename} from 'node:path';
import Clip from 'clipper-lib';
import {importBoard} from '../src/importer.js';
import {attachNets} from '../src/inspection.js';
import {channelKey,signalStack} from '../src/signal-stack.js';
import {demo} from '../src/demo.js';

globalThis.ClipperLib=Clip;
const {signalIndex}=await import('../src/signals.js');
const [path,name='GPIO_02']=process.argv.slice(2);
const board=path?await importBoard([new File([await readFile(path)],basename(path))]):demo;
attachNets(board.boards);
const step=board.boards.find(s=>s.name===board.initial);
const stack=signalStack(step.layers,step.stackup);
const start=performance.now(),run=signalIndex({...step,profile:board.backdrop}),indexed=performance.now();
const group=run({}).names.filter(n=>channelKey(n)===channelKey(name));
const query={name,group,stack,includeMates:true};
const first=performance.now(),result=run(query),end=performance.now();
assert.ok(!result.error,result.error);
assert.ok(result.sections.some(s=>s.method==='field'),'WebAssembly field solver unavailable');
const times=[];
for(let i=0;i<7;i++) {
  const t=performance.now();
  const next=run(query);
  times.push(performance.now()-t);
  assert.deepEqual({...next,stats:result.stats},result);
}
console.log({name,mate:result.mate,pairSource:result.pairSource,planarMm:result.net.planar,vias:result.net.vias,group:result.group.length,
  fieldModes:result.stats.solves,resolved:result.group.filter(r=>!r.error).length,pairedSections:result.sections.filter(s=>s.pair).length,
  indexMs:indexed-start,firstMs:end-first,medianRepeatMs:times.sort((a,b)=>a-b)[3]});
