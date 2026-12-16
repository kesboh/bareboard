import assert from 'node:assert/strict';
import Clip from 'clipper-lib';
import {flash,circle,sheet} from '../src/model.js';

globalThis.ClipperLib=Clip;
const {connectivityIndex}=await import('../src/analysis.js');

function sample(width,plated) {
  const pads=[],holes=[];
  for(let y=0;y<width;y++) for(let x=0;x<width;x++) {
    pads.push(flash(x,y,circle(.75)));
    if(plated) holes.push(flash(x,y,circle(.25),{plating:'Plated'}));
  }
  const layers=['Top','Bottom'].map((side,index)=>sheet(side,'Copper',side,pads,'Gerber',{index}));
  if(plated) layers.push(sheet('Drills','Drill','',holes,'Excellon',{index:2,span:'Through'}));
  return {layers};
}

function measure(width,plated) {
  const input=sample(width,plated),mid=Math.floor(width/2);
  const query={source:0,point:[mid+.2,mid]};
  const start=performance.now();
  const index=connectivityIndex(input);
  const first=index.select(query);
  const ready=performance.now();
  assert.equal(first.features.length,plated?2:1);
  for(let i=0;i<100;i++) assert.equal(index.select(query).id,first.id);
  const repeated=performance.now();
  const list=index.list();
  const end=performance.now();
  assert.equal(list.length,width*width*(plated?1:2));
  return [ready-start,(repeated-ready)/100,end-start];
}

for(const [width,plated] of [[75,true],[100,true],[150,false]]) {
  const runs=Array.from({length:3},()=>measure(width,plated));
  const [first,repeat,total]=runs[0].map((_,i)=>runs.map(run=>run[i]).sort((a,b)=>a-b)[1].toFixed(i===1?4:2));
  console.log(width*width*2+' pads, '+(plated?width*width:0)+' plated holes · first '+first+
    ' ms · repeat '+repeat+' ms · through full list '+total+' ms');
}
