import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFile} from 'node:fs/promises';
import Clip from 'clipper-lib';
import {circle,flash,region,sheet,stroke} from '../src/model.js';
import {signalStack,pairName,channelKey,transmission} from '../src/signal-stack.js';
import {odbFeatures} from '../src/odb.js';
import {parseIPC} from '../src/ipc.js';

globalThis.ClipperLib=Clip;
const {signalIndex}=await import('../src/signals.js');
const line=(a,b,net='CLK_P1',w=.2)=>stroke([a,b],w,{net});
const copper=(features,side='Top')=>sheet(side,'Copper',side,features,'Gerber');
const plane=(features=[])=>copper(features,'Bottom');
const query=(layers,opts={})=>signalIndex({layers})({stack:signalStack(layers),name:'CLK_P1',...opts});
const close=(value,expected,tolerance=1e-6)=>assert.ok(Math.abs(value-expected)<tolerance,value+' != '+expected);

test('ODB++ feature units override the job default for coordinates and apertures',()=>{
  const source='#Units\r\nU MM\r\n$0 r101.6\r\nL 0 0 4 3 0 P 0';
  const [s]=odbFeatures(source,25.4);
  assert.deepEqual(s.path[1],[4,3]);
  close(s.w,.1016);
  close(odbFeatures(source.replace('U MM','U INCH'),1)[0].path[1][1],76.2);
});

test('IPC dielectric attributes and foil thickness feed the stack only in matching order',()=>{
  const xml='<IPC-2581><Ecad><CadHeader units="INCH"/><CadData>'+
    '<Layer name="Top" layerFunction="CONDUCTOR" side="TOP"/><Layer name="Bottom" layerFunction="CONDUCTOR" side="BOTTOM"/>'+
    '<Stackup><StackupLayer layerOrGroupRef="Top" thickness=".001"/><StackupLayer layerOrGroupRef="Core" thickness=".008">'+
    '<NonstandardAttribute name="LAYER_TYPE" value="DIELECTRIC"/><NonstandardAttribute name="LAYER_DIELECTRIC_CONSTANT" value="4.5"/>'+
    '</StackupLayer><StackupLayer layerOrGroupRef="Bottom" thickness=".001"/></Stackup>'+
    '<Step><LayerFeature layerRef="Top"><Set><Line startX="1" startY="2" endX="3" endY="4"><LineDesc lineWidth=".01"/></Line></Set></LayerFeature></Step></CadData></Ecad></IPC-2581>';
  const {stackup}=parseIPC(xml).boards[0];
  const layers=[copper([]),plane()].map(l=>({...l,format:'IPC-2581'}));
  const [top]=signalStack(layers,stackup);
  close(top.thickness,.0254);close(top.gap,.2032);close(top.dk,4.5);
  assert.equal(top.imported.dk,true);
  const revB=xml.replace('<CadHeader units="INCH"/>','<CadHeader units="INCH"><Spec name="D">'+
    '<Dielectric type="DIELECTRIC_CONSTANT"><Property value="4.5"/></Dielectric></Spec></CadHeader>')
    .replace('<NonstandardAttribute name="LAYER_DIELECTRIC_CONSTANT" value="4.5"/>','<SpecRef id="D"/>')
    .replace('layerFunction="CONDUCTOR" side="BOTTOM"','layerFunction="PLANE" side="BOTTOM"');
  assert.deepEqual(signalStack(layers,parseIPC(revB).boards[0].stackup)[0],top);
  layers[1].manualAssignment=true;
  assert.equal(signalStack(layers,stackup)[0].imported.dk,false);
});

test('pair and bus suggestions preserve lane numbers and polarity',()=>{
  for(const [a,b] of [['CLK_P1','CLK_N1'],['USB_DP','USB_DN'],['D+','D-'],['TX3_n','TX3_p']]) {
    assert.equal(pairName(a),b);assert.equal(pairName(b),a);assert.equal(channelKey(a),channelKey(b));
  }
  assert.equal(channelKey('CLK_P1'),channelKey('CLK_N15'));
  assert.equal(channelKey('DQ[7]'),channelKey('DQ[14]'));
  assert.equal(pairName('OPEN'),undefined);
});

test('the full net includes stubs once while timing and skew follow only the chosen path',()=>{
  const layers=[copper([line([0,0],[10,0]),line([5,0],[5,5],'CLK_P1',.4),
    line([5,5],[5,0],'CLK_P1',.4),flash(0,0,circle(1),{component:'U1',pin:'2',net:'CLK_P1'}),
    line([5.4,0],[5.4,5],'OTHER')]),plane()];
  const group=['CLK_P1'];
  const out=query(layers,{group});
  assert.equal(out.error,undefined);assert.equal(out.ends.length,3);
  assert.match(out.ends[0].label,/U1.2/);
  assert.equal(out.sections.length,3);
  assert.equal(out.net.planar,15);assert.equal(out.pathCount,0);assert.equal(out.delay,null);
  assert.equal(out.stats.solves,2);
  assert.ok(out.sections.every(s=>s.method==='field'&&s.z>0));
  assert.ok(out.sections[2].z<out.sections[0].z);
  assert.match(out.group[0].error,/endpoints/);assert.equal(out.group[0].path,undefined);
  const [a,b,c]=out.ends.map(e=>e.id);
  const selected=query(layers,{group,paths:{CLK_P1:[b,a]}});
  assert.equal(selected.planar,10);assert.equal(selected.pathCount,2);
  assert.equal(selected.sections.length,3);assert.deepEqual(selected.net,out.net);
  assert.deepEqual(selected.group[0].path,[[10,0],[5,0],[0,0]]);
  close(selected.delay,selected.sections[0].ps*10);
  assert.equal(selected.group[0].delay,selected.delay);
  assert.equal(selected.hits[0].name,'OTHER');assert.equal(selected.gaps.length,3);
  const side=query(layers,{group,paths:{CLK_P1:[c,b]}});
  assert.deepEqual(side.group[0].path,[[5,5],[5,0],[10,0]]);
  assert.deepEqual(side.net,out.net);
});

test('board picks split only the measured run and clear without changing the cached net',()=>{
  const layers=[copper([line([0,0],[10,0]),line([5,0],[5,4]),line([5,4],[5,0]),
    flash(0,0,circle(1),{component:'U1',pin:'2',net:'CLK_P1'})]),plane()];
  const run=signalIndex({layers}),stack=signalStack(layers);
  const measure=pair=>run({name:'CLK_P1',stack,group:['CLK_P1'],paths:{CLK_P1:pair}});
  const all=measure(),pad=all.ends[0];
  assert.deepEqual(pad.p,[0,0]);
  assert.equal(pad.i,0);
  assert.deepEqual(pad.bounds,[-.5,-.5,.5,.5]);
  const a={i:0,p:[1,0]},b={i:0,p:[4,0]},c={i:0,p:[5,2]};
  const short=measure([a,b]);
  assert.equal(short.pathCount,1);
  assert.equal(short.planar,3);
  close(short.delay,short.sections[0].ps*3);
  assert.deepEqual(short.net,all.net);
  assert.deepEqual(measure([b,a]).group[0].path,[b.p,a.p]);
  const branch=measure([pad.id,c]);
  assert.deepEqual(branch.group[0].path,[pad.p,[5,0],c.p]);
  assert.equal(branch.length,7);
  assert.equal(branch.ends.filter(e=>e.picked).length,1);
  assert.equal(measure([c,c]).delay,null);
  const restored=measure();
  assert.deepEqual(restored.ends,all.ends);
  assert.equal(restored.sections.length,all.sections.length);
  assert.equal(restored.pathCount,0);
});

test('a point at an ambiguous crossing cannot connect two separate draws',()=>{
  const layers=[copper([line([0,0],[10,0]),line([5,-5],[5,5])]),plane()];
  const out=query(layers,{paths:{CLK_P1:[{i:0,p:[5,0]},{i:0,p:[5,2]}]}});
  assert.equal(out.delay,null);
  assert.match(out.pathError,/crossing/);
  assert.equal(out.net.planar,20);
});

test('disconnected draws, invalid choices and loops keep local impedance without invented timing',()=>{
  const layers=[copper([line([0,0],[1,0]),line([2,0],[3,0])]),plane()];
  const initial=query(layers);
  const [a,b,c]=initial.ends.map(e=>e.id);
  for(const out of [initial,query(layers,{paths:{CLK_P1:[a,c]}}),query(layers,{paths:{CLK_P1:[a,a]}}),
    query([copper([line([0,0],[1,0]),line([1,0],[1,1]),line([1,1],[0,0])]),plane()])]) {
    assert.equal(out.error,undefined);
    assert.ok(out.pathError);assert.equal(out.pathCount,0);assert.equal(out.delay,null);
    assert.ok(out.sections.length>=2&&out.sections.every(s=>s.z>0));
  }
  const path=query(layers,{paths:{CLK_P1:[a,b]}});
  assert.equal(path.length,1);assert.equal(path.net.planar,2);assert.ok(path.delay>0);
});

test('choosing a path does not change the solver budget for the net',()=>{
  const traces=Array.from({length:97},(_,i)=>line([i,0],[i+1,0],'CLK_P1',.1+i*.001));
  traces.push(line([96,0],[96,1]));
  const layers=[copper(traces),plane()];
  const run=signalIndex({layers}),opts={name:'CLK_P1',stack:signalStack(layers),limit:0};
  const net=run(opts);
  const reverse=run({...opts,paths:{CLK_P1:net.ends.slice(0,2).map(e=>e.id).reverse()}});
  assert.equal(net.sections[96].method,'formula');
  assert.equal(reverse.sections[0].method,'formula');
  assert.equal(reverse.stats.solves,0);
  assert.equal(reverse.pathCount,97);
  assert.deepEqual(reverse.sections.slice(0,97).map(s=>s.z).reverse(),net.sections.slice(0,97).map(s=>s.z));
});

test('pair splits preserve the path boundary and include the other branches of both nets',()=>{
  const layers=[copper([line([0,0],[10,0]),line([5,0],[5,5]),
    line([1,.3],[3,.3],'CLK_N1'),line([5.3,0],[5.3,5],'CLK_N1')]),plane()];
  const all=query(layers);
  assert.equal(all.sections.filter(s=>s.pair).length,2);assert.equal(all.pathCount,0);
  assert.equal(all.matePath.length,2);
  const out=query(layers,{paths:{CLK_P1:all.ends.slice(0,2).map(e=>e.id)}});
  assert.equal(out.pathCount,4);
  assert.deepEqual(out.sections.map(s=>s.length),[1,2,2,5,5]);
  assert.equal(out.sections.filter(s=>s.pair).length,2);
  assert.ok(out.sections.at(-1).pair);
  close(out.delay,out.sections.slice(0,out.pathCount).reduce((t,s)=>t+s.delay,0));
});

test('within-span plated vias contribute length and delay, non-plated and blind holes cannot bridge',()=>{
  const drill=sheet('D','Drill','',[flash(4,0,circle(.25),{plating:'Plated'})],'Gerber',{span:'Through'});
  const layers=[copper([line([0,0],[4,0])]),copper([],'Inner'),plane([line([4,0],[4,3])]),drill];
  const path=query(layers);
  assert.equal(path.planar,7);assert.equal(path.vias,1);close(path.vertical,1.565);
  close(path.length,8.565);
  assert.ok(path.delay>path.planar*3.34);
  drill.span='Top';assert.equal(query(layers).pathCount,0);
  drill.span='Through';drill.features[0].plating='Non-plated';assert.equal(query(layers).pathCount,0);
});

test('arc lengths, transforms, clear draws and single-layer estimates',()=>{
  const arc=line([1,0],[0,1,0,0,false]);
  const path=query([copper([{type:'group',x:5,y:4,scale:2,angle:90,children:[arc]},{...arc,clear:true}])]);
  close(path.planar,Math.PI,.003);
  assert.equal(path.delay,null);assert.equal(path.sections[0].z,undefined);
  assert.equal(path.sections[0].w,.4);
});

test('dielectric and width edits change delay and impedance without changing geometry',()=>{
  const layers=[copper([line([0,0],[10,0]),line([10,0],[15,0],'CLK_P1',.4)]),plane()];
  const stack=signalStack(layers);
  stack[0].gap=.12;
  const a=query(layers,{stack});
  assert.ok(a.sections[0].z>a.sections[1].z);
  stack[0].dk=2;
  const b=query(layers,{stack});
  assert.equal(a.length,b.length);assert.ok(a.delay>b.delay);
  assert.ok(a.sections[0].z<b.sections[0].z);
  const strip=signalStack([layers[0],copper([],'Inner'),layers[1]]);
  close(transmission(strip,1,.15).ps,Math.sqrt(4.2)/.299792458);
});

test('reference scan respects voids and later redraws in positive and negative artwork',()=>{
  const rect=(x,end,clear=false)=>region([[[x,-1],[end,-1],[end,1],[x,1]]],{clear});
  const layers=[copper([line([0,0],[10,0])]),plane([rect(0,10),rect(3,6,true),rect(4,5)])];
  assert.deepEqual(query(layers).gaps.map(g=>g.length),[1,1]);
  layers[1]=Object.assign(plane([rect(3,6)]),{negative:true,layerProfile:rect(0,10)});
  close(query(layers).gaps[0].length,3);
});

test('WebAssembly clips reverse runs, filters spacing and angles and handles more than one batch',()=>{
  const tracks=Array.from({length:516},(_,i)=>line([8,.3],[2,.3],'DQ'+i));
  const layers=[copper([line([0,0],[10,0]),line([4,-1],[4,1],'CROSS'),line([1,.8],[7,.8],'FAR'),
    ...tracks,line([-2,.32],[5,.32],'DQ0')]),plane()];
  const {hits}=query(layers);
  assert.equal(hits.length,516);
  close(hits.at(-1).length,6);close(hits[0].gap,.1);
  assert.equal(query(layers,{limit:.05}).hits.length,0);
});

test('bundled analysis worker reuses the indexed board and handles names inherited from Object',async()=>{
  const html=await readFile(new URL('../dist/index.html',import.meta.url),'utf8');
  const source=/<script type="text\/plain" id="analysis-source">([\s\S]*?)<\/script>/.exec(html)[1];
  const layers=[copper([line([0,0],[10,0]),line([0,.3],[12,.3],'constructor')]),plane()];
  let reply;
  const scope={atob,navigator:{userAgent:'test'},postMessage:m=>{reply=m;}};
  scope.self=scope;vm.runInNewContext(source,scope);
  scope.onmessage({data:{task:'signal',layers,query:{}}});
  const group=reply.result.names;
  scope.onmessage({data:{task:'signal',query:{name:'CLK_P1',group,stack:signalStack(layers)}}});
  assert.ok(!reply.error,reply.error);
  assert.equal(reply.result.hits[0].name,'constructor');
  assert.equal(reply.result.group[1].length,12);
  assert.deepEqual(Array.from(reply.result.group[1].path,p=>p[0]),[0,12]);
});
