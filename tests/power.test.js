import test from 'node:test';
import assert from 'node:assert/strict';
import Clip from 'clipper-lib';
import {circle,flash,region,stroke} from '../src/model.js';
import {catalog} from '../src/inspection.js';
import {powerPads,powerPadAt,partLoads,railVoltage,pinGroups,pickedLoads,pinNames} from '../src/power-pads.js';
import {signalLayers,signalStack} from '../src/signal-stack.js';
import {maps,powerMap,voltageAt} from '../src/power-map.js';
import {demo} from '../src/demo.js';

globalThis.ClipperLib=Clip;
const {powerIndex}=await import('../src/power.js');
const check=(v,expected,tol=1e-6)=>assert.ok(Math.abs(v-expected)<=tol, v+' ≠ '+expected);
const foil=(features,side='Top')=>({name:side,side,kind:'Copper',features});
const box=(x,y,w,h,extra)=>region([[[x,y],[x+w,y],[x+w,y+h],[x,y+h]]],extra);
const pin=(x,y=0,i=0,radius=.05)=>({x,y,i,label:'Pin '+x,radius});
const source=(p,voltage=5,resistance=0)=>({pins:[p],voltage,resistance});
const load=(p,current=1)=>({pins:[p],current});
const inputs=(layers,sources,loads)=>({stack:signalStack(layers),sources,loads,ambient:20,plating:.025,cooling:200});
const sheet=1.724e-5/.035;

test('negative voltage names require a rail token and preserve decimal conventions',()=>{
  for(const [name,value] of [['N1V8',-1.8],['N5V0',-5],['n12v',-12],['-5V',-5],['−12V',-12],
    ['N0V85',-.85],['VEE_N2V5_A',-2.5],['/analog/-1.8V',-1.8],['N1P35V',-1.35],
    ['VIN1V8',3.3],['N5V0SENSE',3.3],['SFP_N',3.3],['N0V',3.3]]) check(railVoltage(name),value);
  check(voltageAt(-5,.020),-4.980);
});

test('negative supply mirrors voltage and current, preserving shared load sag, heat and resistance',()=>{
  const layers=[foil([stroke([[0,0],[10,0]],.2)])];
  const run=powerIndex({layers});
  const q={...inputs(layers,[source(pin(0),5,.02)],[{pins:[pin(3),pin(10)],current:.5}]),thermal:true};
  const pos=run(q);
  q.sources[0].voltage=-5;
  const neg=run(q);
  check(neg.reference,-5);check(neg.supply[0].amps,-.5);check(neg.supply[0].voltage,-4.99);
  check(neg.layers[0].incoming,.5);check(neg.layers[0].crossing,-.5);
  check(neg.worst,pos.worst);check(neg.loss,pos.loss);check(neg.rise,pos.rise);
  check(neg.loads[0].resistance,pos.loads[0].resistance);
  check(neg.loads[0].voltage,-5+neg.worst);
  assert.ok(neg.loads[0].volts[1]>neg.loads[0].volts[0]);
  neg.loads[0].volts.forEach((v,i)=>check(v,-pos.loads[0].volts[i]));
  assert.deepEqual(neg.warnings,pos.warnings);
  const f=neg.field;
  for(let j=0;j<f.length;j+=10) {
    check(f[j+4],-pos.field[j+4]);check(f[j+5],-pos.field[j+5]);
    for(const k of [6,7,8,9]) check(f[j+k],pos.field[j+k]);
  }
  const tip=powerMap(neg,'drop',0).tooltip(10,0,100);
  assert.equal(tip.title,'Top · '+neg.loads[0].voltage.toFixed(5)+' V');
  q.sources[0].voltage=-.001;
  assert.ok(run(q).warnings.some(w=>w.includes('reversed supply polarity')));
});

test('negative sources share loads, flag backfeed and reject mixed polarities or zero volts',()=>{
  const layers=[foil([stroke([[0,0],[10,0]],.2)])];
  const run=powerIndex({layers});
  const q=inputs(layers,[source(pin(0),-5,.01),source(pin(10),-5,.01)],[load(pin(3),.5),load(pin(7),.5)]);
  const out=run(q);
  for(const s of out.supply) check(s.amps,-.5,.005);
  check(out.supply.reduce((p,s)=>p+s.amps*s.voltage,0),out.loss-out.loads.reduce((p,l)=>p+l.current*l.voltage,0));
  assert.ok(!out.warnings.some(w=>w.includes('backfed')));
  q.sources[1].voltage=-5.1;
  const changed=run(q);
  check(changed.reference,-5.1);
  assert.ok(changed.supply[0].amps>0&&changed.warnings.some(w=>w.includes('backfed')));
  q.sources[1].voltage=5;
  assert.throws(()=>run(q),/same polarity/);
  q.sources[1].voltage=0;
  assert.throws(()=>run(q),/Check power inputs/);
});

test('DC strip agrees with sheet resistance, source sag and I²R on the actual foil',()=>{
  const layers=[foil([stroke([[0,0],[10,0]],.2)])];
  const run=powerIndex({layers});
  const q=inputs(layers,[source(pin(0),3.3,.03)],[load(pin(10),2)]);
  const out=run(q);
  check(out.loss,4*sheet*50,.001);
  check(out.supply[0].voltage,3.24);
  check(out.worst,out.loss/2+.06);
  check(out.loads[0].voltage,3.3-out.worst);
  check(out.loads[0].resistance,out.worst/2);
  check(out.layers[0].loss,out.loss);
  check(out.layers[0].incoming,2);
  q.stack[0].thickness*=2;
  check(run(q).loss,out.loss/2);
  q.ambient=70;
  check(run(q).loss,out.loss/2*(1+.00393*50));
});

test('diagonal trace resolves tangential current and source resistance offset',()=>{
  const layers=[foil([stroke([[0,0],[10,10]],.2)])];
  const q=inputs(layers,[source(pin(0),5,.1)],[load(pin(10,10))]);
  const out=powerIndex({layers})(q),f=out.field;
  check(out.loss,sheet*50*Math.SQRT2,.002);
  const map=powerMap(out,'drop',0);
  check(map.min,100);
  check(map.max,1000*out.worst);
  let x=0,y=0;
  for(let j=0;j<f.length;j+=10) {
    x+=f[j+4]*f[j+2]**2;
    y+=f[j+5]*f[j+2]**2;
  }
  check(x,10,.2);check(y,10,.2);
});

test('pour with a cleared slot carries parallel currents, with finer mesh at edges',()=>{
  const layers=[foil([box(0,-2,10,4),box(2,-1,6,2,{clear:true})])];
  const q=inputs(layers,[source(pin(1))],[load(pin(9))]);
  const out=powerIndex({layers})(q),f=out.field;
  let upper=0,lower=0,max=0;
  for(let j=0;j<f.length;j+=10) {
    const x=f[j],y=f[j+1],w=f[j+2];
    max=Math.max(max,w);
    if(Math.abs(x-5.001)>w/2) continue;
    assert.ok(Math.abs(y)>=1);
    if(y>0) upper+=f[j+4]*w;
    else lower+=f[j+4]*w;
  }
  assert.ok(max>out.h);
  check(upper,.5,.03);check(lower,.5,.03);
  const solid=[foil([box(0,-2,10,4)])];
  assert.ok(powerIndex({layers:solid})(q).loss<out.loss);
  layers[0].features.push(box(6,-2,1,4,{clear:true}));
  assert.throws(()=>powerIndex({layers})(q),/no copper path/);
});

test('two supplies feed independent sinks, with incremental port resistance and energy balance',()=>{
  const layers=[foil([stroke([[0,0],[10,0]],.2)])];
  const q=inputs(layers,[source(pin(0),5,.01),source(pin(10),5,.01)],[load(pin(3),.5),load(pin(7),.5)]);
  const run=powerIndex({layers}),out=run(q);
  for(const s of out.supply) check(s.amps,.5,.005);
  check(out.supply.reduce((p,s)=>p+s.amps*s.voltage,0),out.loss+out.loads.reduce((p,l)=>p+l.current*l.voltage,0));
  q.loads[0].current+=.2;
  const changed=run(q);
  check(out.loads[0].voltage-changed.loads[0].voltage,out.loads[0].resistance*.2);
  q.sources[0].voltage=5.1;
  assert.ok(run(q).supply[1].amps<0);
});

test('parallel plated holes share current, obey spans and dissipate barrel losses',()=>{
  const holes=[-1,1].map(y=>flash(2,y,circle(.3),{plating:'Plated'}));
  const layer=side=>foil([box(-.5,-2,5,4)],side);
  const layers=[layer('Top'),layer('Bottom'),{kind:'Drill',features:holes,span:'Through'}];
  const q=inputs(layers,[source(pin(0))],[load(pin(4,0,1))]);
  const run=powerIndex({layers}),out=run(q);
  assert.equal(out.vias.length,2);
  for(const v of out.vias) {
    check(v.amps,.5,.01);
    check(v.loss,v.amps**2*1.724e-5*1.565/(Math.PI*.325*.025),1e-10);
  }
  check(out.layers[1].incoming,1);
  check(out.layers[0].loss+out.layers[1].loss+out.viaLoss,out.loss);
  q.sources[0].voltage=-5;
  const neg=run(q);
  check(neg.layers[0].incoming,1);check(neg.layers[1].incoming,1);
  check(neg.viaLoss,out.viaLoss);
  for(const [i,v] of neg.vias.entries()) {
    check(v.amps,-out.vias[i].amps);
    assert.equal(powerMap(neg,'flow',-1).tooltip(v.x,v.y,100).title,'L2 → L1 · '+(-5+v.drop).toFixed(5)+' V');
  }
  q.sources[0].voltage=5;
  holes[0].plating='Non-plated';
  check(powerIndex({layers})(q).vias[0].amps,1);
  layers[2].span='Top';
  assert.throws(()=>powerIndex({layers})(q),/no copper path/);
});

test('overlapping via readouts follow the strongest visible segment of the selected map',()=>{
  const via={x:0,y:0,area:.01,diameter:.3,loss:.001};
  const vias=[{...via,from:0,to:1,amps:.1,drop:.003},{...via,from:1,to:2,amps:-.9,drop:.002}];
  for(const order of [vias,[...vias].reverse()]) {
    const out={field:[],vias:order,reference:3.3};
    const hit=(mode,layer)=>powerMap(out,mode,layer).tooltip(0,0,100);
    assert.match(hit('flow',-1).title,/L3 → L2/);
    assert.match(hit('density',1).detail,/900 mA/);
    assert.match(hit('flow',0).detail,/100 mA/);
    assert.match(hit('drop',-1).title,/L1 → L2/);
  }
});

test('thermal feedback increases resistance and the distributed sink removes copper heat',()=>{
  const layers=[foil([stroke([[0,0],[5,0]],.25)])];
  const q=inputs(layers,[source(pin(0))],[load(pin(5),.5)]);
  const run=powerIndex({layers}),cold=run(q);
  const hot=run({...q,thermal:true});
  assert.ok(hot.loss>cold.loss&&hot.rise>0);
  let removed=0;
  for(let i=0;i<hot.temperatures.length;i++) removed+=hot.temperatures[i]*hot.field[i*10+2]**2*q.cooling*1e-6;
  check(removed,hot.loss,hot.loss*.001);
  const cooled=run({...q,thermal:true,cooling:500});
  assert.ok(cooled.rise<hot.rise);
  for(const [mode] of maps) {
    const map=powerMap(hot,mode,-1);
    assert.ok(map.max>0);
    assert.match(map.tooltip(1.005,.01,100).title,/Top · .* V/);
  }
});

test('source ranking uses output names, part numbers and connectors, suppressing regulator inputs',()=>{
  const pad=(x,component,pin,part)=>flash(x,0,circle(.5),{net:'1V8',component,pin,part});
  const pads=[pad(1,'U1','VIN','TPS62160'),pad(2,'U2','VOUT'),pad(3,'J1','1'),pad(4,'U3','3','LM2596')];
  const copy=x=>({type:'group',x,y:0,repeat:true,children:pads});
  const layers=[foil([copy(0),copy(10)]),foil([copy(0),copy(10)],'Bottom')];
  const {parts,nets}=catalog(layers);
  const all=powerPads(nets.get('1V8'),parts,signalLayers(layers));
  assert.equal(all.length,8);
  assert.deepEqual(all.slice(0,4).map(p=>p.reason),[undefined,'Output pin','Connector','Regulator / converter']);
  assert.equal(partLoads(all).length,8);
  check(railVoltage('1V8'),1.8);check(railVoltage('+5V'),5);
  check(railVoltage('P1V8'),1.8);check(railVoltage('P12V'),12);
  check(railVoltage('1P35V'),1.35);check(railVoltage('3.3V'),3.3);
  check(railVoltage('VCC_P2V5_A'),2.5);check(railVoltage('SFP1V8'),3.3);
});

test('manual picks group only selected pins by reference and physical placement',()=>{
  const pad=(component,pin,key='')=>({component,pin,key});
  const picks=[pad('U1','12'),pad('U2','4'),pad('U1','3'),pad('U1','2'),pad('U1','3','copy')];
  const groups=pinGroups(picks);
  assert.deepEqual(groups.map(g=>[g.component,g.key,pinNames(g.pins)]),[
    ['U1','','2, 3, 12'],['U2','','4'],['U1','copy','3']
  ]);
  const loads=pickedLoads(picks,.5,'mA',true);
  assert.deepEqual(loads.map(l=>l.pins.length),[3,1,1]);
  for(const l of loads) check(l.current/l.pins.length,.1);
  check(loads.reduce((sum,l)=>sum+l.current,0),.5);
  assert.deepEqual(pickedLoads(picks,.5,'mA',false),[{pins:picks,current:.5,unit:'mA'}]);
  const unknown=[{x:1,y:2},{component:'VIA',x:3,y:4}];
  assert.deepEqual(partLoads(unknown),[]);
  assert.deepEqual(pinGroups([...picks,...unknown]).at(-1).pins,unknown);
});

test('a coincident named test point identifies an otherwise anonymous power pad',()=>{
  const pad=flash(0,0,circle(1),{net:'VCC'});
  const layers=[foil([pad]),{kind:'Netlist',features:[{...pad,component:'U1',pin:'7'}]}];
  const {nets,parts}=catalog(layers),members=nets.get('VCC');
  const pads=powerPads(members,parts,signalLayers(layers));
  assert.equal(powerPadAt(pads,signalLayers(layers),'VCC',members[0],[0,0]).label,'U1.7');
});

test('demo component receives equal current per pin through a parallel trace and pour',()=>{
  const {layers}=demo.boards[0],{parts,nets}=catalog(layers);
  const pads=powerPads(nets.get('+5V'),parts,signalLayers(layers));
  const output=pads.find(p=>p.reason==='Output pin');
  const trace=nets.get('+5V').find(r=>r.f.type==='stroke');
  assert.equal(powerPadAt(pads,signalLayers(layers),'+5V',trace,[32,46.3]),output);
  assert.equal(powerPadAt(pads,signalLayers(layers),'+5V',trace,[38,46.3]),undefined);
  const consumer=partLoads(pads).find(c=>c.component==='U4');
  assert.equal(consumer.pins.length,2);
  const q=inputs(layers,[source(output)],[{...consumer,current:.1}]);
  const out=powerIndex({layers})(q);
  const [v1,v2]=out.loads[0].volts;
  assert.ok(v2<v1&&v1<5);
  check(out.loss,.05*(10-v1-v2));
  check(out.vias[0].amps,-out.vias[1].amps);
  check(out.layers[1].crossing,out.vias[0].amps);
  check(out.layers[0].crossing+out.layers[1].crossing,.1);
  assert.ok(out.vias[0].amps>.05&&out.vias[0].amps<.1);
});
