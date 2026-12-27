// Audit the same initial steps as check-examples.mjs. Output one JSON record per file.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {basename} from 'node:path';
import Clip from 'clipper-lib';
import {importBoard} from '../src/importer.js';
import {attachNets} from '../src/inspection.js';
import {signalStack,pairName} from '../src/signal-stack.js';

globalThis.ClipperLib=Clip;
const {signalIndex}=await import('../src/signals.js');
const manifest=JSON.parse(await readFile(new URL('./examples.json',import.meta.url)));
const samples=manifest.flatMap(item=>Object.keys(item.files)).sort();
for(const path of samples) {
  if(path.startsWith('import-issues/')||!path.startsWith(process.argv[2]||'')) continue;
  const data=await readFile(new URL('../examples/'+path,import.meta.url));
  const board=await importBoard([new File([data],basename(path))]);
  attachNets(board.boards);
  const step=board.boards.find(s=>s.name===board.initial);
  const stack=signalStack(step.layers,step.stackup),run=signalIndex({...step,profile:board.backdrop});
  const names=new Set(run({}).names),results=new Map();
  const timing=new Map();
  let conventional=0;
  for(const name of names) {
    const other=pairName(name);
    if(other&&name<other&&names.has(other)) conventional++;
    const out=run({name,stack});
    assert.ok(!out.error,out.error);
    if(!out.mate) continue;
    timing.set(name,{delay:out.delay,length:out.length,error:out.pathError});
    let matched=0,supported=0,partial=0,uncoupled=0,asymmetric=0;
    let min=Infinity,max=-Infinity;
    const planar=out.sections.reduce((sum,s)=>sum+(s.w?s.length:0),0);
    assert.ok(Math.abs(out.net.planar-planar)<1e-5,'Lost route length on '+name);
    for(const s of out.sections) if(s.pair) {
      matched+=s.length;
      assert.ok(Number.isFinite(s.pair.differential)&&s.pair.differential>0&&s.mateRun);
      if(s.pairRefs.status==='missing') continue;
      supported+=s.length;
      min=Math.min(min,s.pair.differential);max=Math.max(max,s.pair.differential);
      if(s.pairRefs.partial) partial+=s.length;
      if(s.pair.uncoupled) {
        assert.equal(s.pair.differential,s.z+s.pair.mateZ);
        uncoupled+=s.length;
      }
      if(s.pair.asymmetric) asymmetric+=s.length;
    }
    results.set(name,{mate:out.mate,source:out.pairSource,planar,matched,supported,partial,uncoupled,asymmetric,range:supported?[min,max]:null});
  }
  const pairs=[];
  for(const [name,a] of results) {
    const b=results.get(a.mate);
    assert.equal(b?.mate,name,'Non-reciprocal partner on '+path+' '+name);
    assert.equal(b.source,a.source);
    assert.ok(Math.abs(a.supported-b.supported)<.001,'Reference coverage differs on '+path+' '+name);
    assert.deepEqual(a.range,b.range,'Differential range differs on '+path+' '+name);
    if(name<a.mate) pairs.push({name,...a,otherPlanar:b.planar,otherMatched:b.matched,otherSupported:b.supported,otherRange:b.range,
      coverage:(a.matched+b.matched)/(a.planar+b.planar)});
  }
  // The same route must give the same delay alone and in a busy skew group.
  let timed=0,unresolved=0;
  for(let i=0;i<pairs.length;i+=16) {
    const group=pairs.slice(i,i+16).flatMap(p=>[p.name,p.mate]);
    const out=run({name:group[0],stack,group});
    assert.equal(out.group.length,group.length);
    for(const g of out.group) {
      const single=timing.get(g.name);
      assert.equal(g.error,single.error);
      if(g.error) {unresolved++;continue;}
      assert.equal(g.mate,results.get(g.name).mate);
      assert.ok(Number.isFinite(g.delay)&&Math.abs(g.delay-single.delay)<1e-5,'Skew delay differs on '+path+' '+g.name);
      assert.ok(Math.abs(g.length-single.length)<1e-5,'Skew length differs on '+path+' '+g.name);
      timed++;
    }
  }
  console.log(JSON.stringify({path,nets:names.size,conventional,timed,unresolved,pairs}));
}
