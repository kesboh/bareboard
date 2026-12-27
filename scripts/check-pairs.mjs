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
  let conventional=0;
  for(const name of names) {
    const other=pairName(name);
    if(other&&name<other&&names.has(other)) conventional++;
    const out=run({name,stack});
    assert.ok(!out.error,out.error);
    if(!out.mate) continue;
    let matched=0,supported=0;
    for(const s of out.sections) if(Number.isFinite(s.pair?.differential)) {
      matched+=s.length;
      if(s.pairRefs.status!=='missing') supported+=s.length;
    }
    results.set(name,{mate:out.mate,source:out.pairSource,planar:out.net.planar,matched,supported});
  }
  const pairs=[];
  for(const [name,a] of results) {
    const b=results.get(a.mate);
    assert.equal(b?.mate,name,'Non-reciprocal partner on '+path+' '+name);
    assert.equal(b.source,a.source);
    if(name<a.mate) pairs.push({name,...a,otherPlanar:b.planar,otherMatched:b.matched,otherSupported:b.supported,
      coverage:(a.matched+b.matched)/(a.planar+b.planar)});
  }
  console.log(JSON.stringify({path,nets:names.size,conventional,pairs}));
}
