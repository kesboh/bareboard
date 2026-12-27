import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';
import Clip from 'clipper-lib';
import {parseODB} from '../src/odb.js';
import {signalStack,usedStackInputs} from '../src/signal-stack.js';
import {impedanceMap,impedanceScale,impedanceRange} from '../src/signal-map.js';
import {sheet,stroke} from '../src/model.js';

globalThis.ClipperLib=Clip;
const {signalIndex}=await import('../src/signals.js');
const {fieldSolver}=await import('../src/signal-field.js');

const close=(a,b,tol=1e-6)=>assert.ok(Math.abs(a-b)<tol,a+' != '+b);
const copper=(name,side,features=[])=>sheet(name,'Copper',side,features,'Gerber');
const layers=[copper('top','Top'),copper('bottom','Bottom')];
function odb(top,dielectric) {
  const matrix=['top',...(dielectric?['core']:[]),'bottom'].map((name,i)=>
    'LAYER {\nROW='+(i+1)+'\nNAME='+name+'\nTYPE='+(name==='core'?'DIELECTRIC':'SIGNAL')+'\n}').join('\n');
  const draw='U MM\n$0 r100\nL 0 0 1 1 0 P 0';
  const files={'matrix/matrix':matrix,'steps/pcb/layers/top/features':draw,'steps/pcb/layers/bottom/features':draw,
    'steps/pcb/layers/top/attrlist':top,'steps/pcb/layers/core/attrlist':dielectric||''};
  const b=parseODB(Object.entries(files).map(([name,data])=>({name,data:new TextEncoder().encode(data)})),'').boards[0];
  return signalStack(b.layers,b.stackup);
}

test('ODB++ uses local attribute units, explicit dielectric rows and legacy below-foil gaps',()=>{
  const [a]=odb('UNITS=MM\n.copper_weight=35\n.layer_dielectric=1.4',
    'UNITS=MM\n.layer_dielectric=.18\n.dielectric_constant=3.7');
  close(a.thickness,.035);close(a.gap,.18);close(a.dk,3.7);
  assert.ok(a.imported.thickness&&a.imported.gap&&a.imported.dk);
  const [b]=odb('UNITS=INCH\n.layer_dielectric=.0034\n.copper_weight=1\n.dielectric_constant=0');
  close(b.thickness,.0348);close(b.gap,.08636);
  assert.equal(a.source.thickness,'Imported');
  assert.equal(b.source.thickness,a.source.thickness);
  assert.ok(b.imported.thickness&&b.imported.gap&&!b.imported.dk);
  assert.equal(b.source.gap,'Below foil');
});

test('ODB++ combines coverlay with dielectric, ignores area masks and keeps explicit mask Dk',()=>{
  const rows=[
    ['mask','SOLDER_MASK','',.01,1],['top','SIGNAL'],['core','DIELECTRIC','',.075,4.4],
    ['cover','SOLDER_MASK','COVERLAY',.0127,3.3],['mid','SIGNAL'],
    ['base','DIELECTRIC','',.125,4.4],['stiffener','MASK','STIFFENER'],['bottom','SIGNAL']
  ];
  const matrix=rows.map(([name,type,subtype],i)=>
    `LAYER {\nROW=${i+1}\nNAME=${name}\nTYPE=${type}\nADD_TYPE=${subtype||''}\n}`).join('\n');
  const files={'matrix/matrix':matrix};
  for(const [name,type,,h,dk] of rows) {
    const base='steps/pcb/layers/'+name+'/';
    if(type==='SIGNAL') {
      files[base+'features']='U MM\n$0 r100\nL 0 0 1 1 0 P 0';
      files[base+'attrlist']='UNITS=INCH\n.copper_weight=0.875563';
    } else if(h) files[base+'attrlist']=`UNITS=MM\n.layer_dielectric=${h}\n.dielectric_constant=${dk}`;
  }
  const b=parseODB(Object.entries(files).map(([name,data])=>({name,data:new TextEncoder().encode(data)})),'').boards[0];
  const stack=signalStack(b.layers,b.stackup);
  assert.equal(stack.length,3);
  assert.ok(!b.stackup.rows.some(l=>l.name==='stiffener'));
  close(stack[0].gap,.0877);close(stack[0].dk,.0877/(.075/4.4+.0127/3.3));
  close(stack[1].gap,.125);close(stack[1].dk,4.4);
  close(stack[0].cover,.01);close(stack[0].maskDk,1);
  assert.equal(stack[0].source.gap,'Combined');
  assert.ok(stack[0].imported.maskDk&&stack.every(l=>l.imported.thickness));
  assert.ok(stack.slice(0,2).every(l=>l.imported.dk&&l.imported.gap));
});

test('route inputs include both stripline gaps, crossed via layers and only relevant mask values',()=>{
  const stack=signalStack([layers[0],copper('mid','Inner'),layers[1]]);
  stack[0].cover=stack[2].cover=.01;
  const inner=usedStackInputs(stack,[{w:.2,i:1,method:'field'}]);
  assert.ok(inner[0].dk&&inner[1].gap&&inner[1].thickness);
  assert.ok(!inner[0].maskDk&&!inner[0].thickness&&!inner[2].maskDk);
  const outer=usedStackInputs(stack,[{w:.2,i:0,method:'field'},{w:0,i:2,to:0}]);
  assert.ok(outer[0].maskDk&&outer[1].dk&&outer[2].thickness&&!outer[2].maskDk);
});

test('incomplete stacks retain known gaps, combine plies and distinguish mask from foil',()=>{
  const foil={kind:'Copper',thickness:.02},ply={kind:'Dielectric',thickness:.1};
  const stack=signalStack([layers[0],copper('mid','Inner'),layers[1]],{thickness:1,rows:[
    {kind:'SolderMask',thickness:.015,dk:3.4},{...foil},{...ply,dk:3},{...ply,dk:6},{...foil},{...foil}
  ]});
  close(stack[0].cover,.015);close(stack[0].maskDk,3.4);close(stack[0].gap,.2);close(stack[0].dk,4);
  close(stack[1].gap,.74);assert.equal(stack[1].imported.gap,false);
  assert.equal(stack[2].cover,0);
});

test('thin homogeneous stripline agrees with the conformal mapping limit over five widths',()=>{
  // b=1, Dk=4. K(k)=pi/(2 AGM(1,sqrt(1-k²))). See the Sonnet
  // stripline benchmark linked in the README. Compare at t/b=1e-6.
  function agm(a,b) {
    for(let j=0;j<12;j++) [a,b]=[(a+b)/2,Math.sqrt(a*b)];
    return a;
  }
  const {solve}=fieldSolver()();
  for(const w of [.1,.3,.5,1,2]) {
    const k=Math.tanh(Math.PI*w/2);
    const exact=376.730313668/8*agm(1,Math.sqrt(1-k*k))/agm(1,k);
    const result=solve([{gap:.5,dk:4},{thickness:.000001,gap:.5,dk:4},{}],1,w);
    assert.equal(result.method,'field');
    close(result.er,4);
    close(result.z/exact,1,.02);
  }
});

test('2D microstrip supports air, coating and scale invariance, including cache invalidation',()=>{
  const stack=signalStack(layers);
  Object.assign(stack[0],{gap:.1,dk:1,thickness:.015});
  const calc=fieldSolver(),{solve,stats}=calc();
  const air=solve(stack,0,.2);close(air.er,1);
  assert.equal(solve(stack,0,.2),air);assert.equal(stats.solves,1);
  stack[0].dk=4;
  const board=solve(stack,0,.2);
  assert.ok(board.z<air.z&&board.er>1&&board.er<4);
  stack[0].cover=.02;
  const masked=solve(stack,0,.2);
  assert.ok(masked.z<board.z&&masked.ps>board.ps);
  assert.equal(stats.solves,3);
  Object.assign(stack[0],{gap:.2,thickness:.03,cover:.04});
  close(solve(stack,0,.4).z,masked.z);
  assert.equal(calc().solve(stack,0,.4).method,'field');
});

test('off-centre stripline changes impedance and is invariant to reflection',()=>{
  const stack=signalStack([layers[0],copper('mid','Inner'),layers[1]]);
  const {solve}=fieldSolver()();
  stack[0].gap=stack[1].gap=.15;
  const centred=solve(stack,1,.15);
  stack[0].gap=.05;stack[1].gap=.25;
  assert.ok(solve(stack,1,.15).z<centred.z);
  stack[1].dk=3.2;
  const a=solve(stack,1,.15);
  stack[1].gap=.05;stack[0].gap=.25;stack[1].dk=4.2;stack[0].dk=3.2;
  close(solve(stack,1,.15).z,a.z);
});

test('odd and even modes split only the matched run and preserve route length and delay',()=>{
  const tracks=[stroke([[0,0],[10,0]],.2,{net:'CLK_P1'}),stroke([[8,.3],[2,.3]],.2,{net:'CLK_N1'})];
  const layers=[copper('top','Top',tracks),copper('bottom','Bottom')];
  const stack=signalStack(layers);stack[0].gap=.12;
  const run=signalIndex({layers}),query={name:'CLK_P1',stack};
  const a=run(query),b=run(query);
  assert.equal(a.stats.solves,3);assert.equal(b.stats.solves,0);
  assert.deepEqual(a.sections.map(s=>s.length),[2,6,2]);
  close(a.delay,a.sections.reduce((v,s)=>v+s.delay,0));
  const {pair,z,mateRun}=a.sections[1];
  close(mateRun.a[0],2);close(mateRun.b[0],8);
  assert.ok(pair.even.z>z&&pair.odd.z<z&&pair.coupling>0&&pair.coupling<1);
  close(pair.differential,2*pair.odd.z);
  assert.equal(a.sections[0].pair,undefined);
  assert.ok(a.sections.every(s=>s.method==='field'&&!s.fallbackReason));
});

test('only sections beyond the solver budget use formulas, including on repeat requests',()=>{
  const tracks=Array.from({length:97},(_,i)=>stroke([[i,0],[i+1,0]],.1+i*.001,{net:'TX'}));
  tracks.push(stroke([[0,1],[1,1]],.25,{net:'RX'}));
  const board=[copper('top','Top',tracks),layers[1]];
  const run=signalIndex({layers:board}),query={name:'TX',stack:signalStack(board),group:['TX','RX']};
  for(const solves of [97,0]) {
    const out=run(query);
    assert.equal(out.stats.solves,solves);
    assert.equal(out.sections.filter(s=>s.method==='field'&&!s.fallbackReason).length,96);
    const last=out.sections.at(-1);
    assert.equal(last.method,'formula');
    assert.equal(last.fallbackReason,'Cross-section limit reached');
    assert.ok(last.z>0&&last.delay>0);
    assert.deepEqual(out.group.map(g=>g.fallback),[true,false]);
    const reversed=run({...query,name:'RX',group:['RX','TX']});
    assert.equal(out.group[1].delay,reversed.delay);
    assert.equal(reversed.group[1].delay,out.delay);
  }
});

test('colour bands stay fixed across nets and distinguish unavailable sections',()=>{
  const {bounds,color}=impedanceScale(false);
  assert.deepEqual(bounds,[40,45,55,60]);
  assert.equal(new Set([30,44,50,58,70,undefined].map(color)).size,6);
  assert.equal(color(45),color(55));assert.equal(color(100),color(70));
  const diff=impedanceScale(true);
  assert.deepEqual(diff.bounds,[80,90,110,120]);
  assert.equal(diff.color(100),color(50));
});

test('the range includes only sections with a calculated impedance in the displayed mode',()=>{
  const sections=[{z:45},{},{z:55,pair:112},{z:65,pair:90},{z:32}];
  assert.equal(impedanceRange(sections,s=>s.z),'32.0–65.0 Ω');
  assert.equal(impedanceRange(sections,s=>s.pair),'90.0–112.0 Ω');
  assert.equal(impedanceRange([{}, {z:NaN}],s=>s.z),undefined);
});

test('a uniform route shows its impedance once at the displayed precision',()=>{
  assert.equal(impedanceRange([{z:56.7},{z:56.71}],s=>s.z),'56.7 Ω');
});

test('bundled worker without WebAssembly reports formula fallback',async()=>{
  const html=await readFile(new URL('../dist/index.html',import.meta.url),'utf8');
  const source=/<script type="text\/plain" id="analysis-source">([\s\S]*?)<\/script>/.exec(html)[1];
  let reply;
  const scope={WebAssembly:undefined,atob,navigator:{userAgent:'test'},postMessage:m=>{reply=m;}};
  scope.self=scope;vm.runInNewContext(source,scope);
  const board=[copper('top','Top',[stroke([[0,0],[5,0]],.2,{net:'TX'})]),layers[1]];
  scope.onmessage({data:{task:'signal',layers:board,query:{name:'TX',stack:signalStack(board),group:['TX']}}});
  assert.equal(reply.result.sections[0].fallbackReason,'WebAssembly unavailable');
  assert.equal(reply.result.group[0].fallback,true);
  assert.equal(reply.result.sections[0].method,'formula');
  assert.ok(reply.result.sections[0].z>0);
});

test('two-conductor matrix agrees with mirror symmetry and converges to isolated traces',()=>{
  const {solve}=fieldSolver()();
  for(const stack of [[{gap:.2,dk:4,thickness:.018,cover:.01,maskDk:3.6},{}],
      [{gap:.18,dk:3.8},{gap:.2,dk:4.2,thickness:.035},{}]]) {
    const i=stack.length-2;
    const mirror=solve(stack,i,.25,.15);
    const matrix=solve(stack,i,.25,.15,null,.250002);
    close(matrix.differential,mirror.differential,.001);
    close(matrix.coupling,mirror.coupling,.00001);
    const isolated=solve(stack,i,.15).z+solve(stack,i,.3).z;
    const near=solve(stack,i,.15,.08,null,.3),far=solve(stack,i,.15,.9,null,.3);
    assert.ok(near.differential<far.differential&&near.coupling>far.coupling);
    close(far.differential/isolated,1,.05);
    assert.equal(near,solve(stack,i,.3,.08,null,.15));
  }
});

test('the legend keeps overlapping partial and isolated estimates in range and excludes missing references',t=>{
  const saved=globalThis.document;
  globalThis.document={createElement:()=>({style:{},children:[],setAttribute(){},append(...els){this.children.push(...els);}})};
  t.after(()=>{if(saved) globalThis.document=saved;else delete globalThis.document;});
  const sections=[
    {w:.2,length:2,pair:{differential:114,uncoupled:true},pairRefs:{status:'adjacent',partial:true}},
    {w:.2,length:1,pair:{differential:97},pairRefs:{status:'adjacent'}},
    {w:.2,length:3,pair:{differential:180},pairRefs:{status:'missing'}},
    {w:.2,length:4,z:51}
  ];
  const map=impedanceMap(sections,{differential:true},()=>{},[]);
  const entries=map.el.children.filter(e=>e.className==='signal-reference');
  assert.equal(map.el.children.find(e=>e.className==='signal-range').textContent,'97.0–114.0 Ω');
  assert.deepEqual(entries.map(e=>e.children.slice(1).map(c=>c.textContent)),[
    ['Partial reference','2.00 mm'],['Uncoupled estimate','2.00 mm'],
    ['Unsupported geometry','4.00 mm'],['No reference · excluded','3.00 mm']
  ]);
  assert.equal(map.color(sections[0]),impedanceScale(true).color(114));
  assert.notEqual(map.color(sections[2]),map.color(sections[3]));
});
