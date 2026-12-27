import test from 'node:test';
import assert from 'node:assert/strict';
import {selectionModes,connectionsFor,selectionController} from '../src/selection.js';
import {catalog} from '../src/inspection.js';
import {circle,flash} from '../src/model.js';
import {featureTooltip} from '../src/board-tooltip.js';

const pad=(component,pin,net,x)=>flash(x,1,circle(1),{component,pin,net});
const copper=features=>({name:'Top copper',side:'Top',kind:'Copper',features,visible:true,opacity:1});

test('pin links collapse duplicate artwork but keep repeated placements distinct',()=>{
  const copy=x=>({type:'group',x,y:0,repeat:true,children:[pad('J1','1','SDA',0)]});
  const layer=copper([copy(0),copy(20)]);
  const paste={...layer,kind:'Paste',features:[copy(0),copy(20)]};
  const model=catalog([paste,layer]);
  const pins=connectionsFor(model.parts.get('J1'),true);
  assert.deepEqual(pins.map(([label,r])=>[label,r.layer.kind,r.centre]),[
    ['1','Copper',[0,1]],['1','Copper',[20,1]]
  ]);
  assert.equal(connectionsFor(model.nets.get('SDA'),false).length,2);
});

// Exercise the same event handlers as the inspector without a browser dependency.
function fixture(t,features,overrides={}) {
  function element(tag) {
    return {tag,children:[],style:{},closest:()=>({scrollTop:0}),setAttribute(){},insertAdjacentHTML(){},
      append(...nodes){this.children.push(...nodes);},
      replaceChildren(...nodes){this.children=nodes;},
      get childElementCount(){return this.children.length;},
      *walk(){yield this;for(const child of this.children) if(child.walk) yield* child.walk();}};
  }
  const panel=element('div'),feature=element('div');
  globalThis.document={createElement:element,getElementById:id=>id==='feature-pane'?feature:panel};
  t.after(()=>{delete globalThis.document;});
  const layers=[copper(features)],model=catalog(layers);
  const state={selectionMode:'feature',layers,viewSide:'Top'};
  const viewer={canvas:{focus(){}},hit(){},world:(x,y)=>[x,y],screen:(x,y)=>[x,y],width:100,height:50};
  const focused=[],highlights=[];
  const selection=selectionController({
    state,viewer,data:()=>model,enter:mode=>{state.selectionMode=mode;state.tab='selection';},
    refreshSelection:()=>selection.render(),cancel(){},clearOverlay(){highlights.length=0;},
    highlight:(groups,dim,bounds)=>highlights.push(bounds),focus:b=>focused.push(b),...overrides
  });
  const find=predicate=>[...panel.walk()].find(predicate);
  const button=title=>find(n=>n.title===title);
  const name=()=>find(n=>n.tag==='h3')?.textContent;
  return {selection,state,viewer,panel,feature,button,name,find,focused,highlights};
}

test('hover uses placed dimensions and pin identity without selecting or highlighting',t=>{
  const f=pad('J1','2','SDA',0);
  const {selection,state,viewer,highlights}=fixture(t,[f]);
  viewer.hit=()=>({layer:state.layers[0],f,info:f,parents:[{x:0,y:0,scale:2}]});
  const {hit}=selection.hover([0,2]);
  const size=(ap,s)=>ap.w*s+' mm';
  assert.deepEqual(featureTooltip(hit,String,size),{title:'SDA · J1.2',detail:'Pad · Top copper · 2 mm'});
  assert.equal(selection.net,undefined);
  assert.equal(highlights.length,0);
});

test('unnamed picks skip catalogs, coalesce clicks and discard cancelled results',t=>{
  const jobs=[];
  const {selection,state,viewer,name}=fixture(t,[],{
    data:()=>assert.fail('Unnamed copper should not index the board'),
    run:(task,params,done)=>jobs.push({task,params,done})
  });
  state.layers[0].index=0;
  viewer.hit=(x,y)=>({layer:state.layers[0],point:[x,y]});
  const island={name:'Island 2',features:[pad(null,null,null,3)],sources:[0],layers:['Top'],nets:['SDA']};
  selection.activate('net');
  const {hit}=selection.hover([1,1]);
  assert.equal(featureTooltip(hit).title,'Copper plane');
  assert.equal(jobs.length,0);
  selection.pick([1,1]);selection.pick([2,1]);selection.pick([3,1]);
  assert.equal(jobs.length,1);
  assert.equal(jobs[0].task,'connectivity');
  jobs[0].done(null);
  assert.deepEqual(jobs[1].params,{query:{source:0,point:[3,1]}});
  jobs[1].done(island);
  assert.equal(name(),island.name);
  selection.pick([3,1]);
  assert.equal(jobs.length,2);
  selection.pick([4,1]);selection.cancelTrace();
  jobs[2].done(island);
  assert.equal(name(),'NET');
  selection.pick([3,1]);
  assert.equal(jobs.length,4);
});

test('net-only catalog skips unrelated layers and unlabelled geometry and keeps inherited names',()=>{
  const unrelated={kind:'Silkscreen',get features(){assert.fail('silk was read');}};
  const anonymous={type:'flash',get ap(){assert.fail('unnamed geometry was evaluated');}};
  const group={type:'group',net:'CLK',x:10,y:5,children:[pad('U2','1',null,2)]};
  const model=catalog([unrelated,copper([anonymous,group])],true);
  assert.deepEqual([...model.nets.keys()],['CLK']);
  assert.deepEqual(model.nets.get('CLK')[0].centre,[12,6]);
  assert.equal(model.parts.size,0);
});

test('feature, net and component modes support round trips, pin zoom and clearing',t=>{
  assert.deepEqual(selectionModes.map(m=>[m.key,m.id]),[['V','feature'],['N','net'],['C','component']]);
  const {selection,state,viewer,panel,feature,button,name,focused,highlights}=fixture(t,[
    pad('U1','2','SDA',5),pad('R2','1','SDA',25)
  ]);
  selection.activate('component');selection.pick([5,1]);
  assert.equal(name(),'U1');assert.equal(feature.hidden,true);
  button('Select net SDA').onclick();
  assert.equal(name(),'SDA');assert.equal(state.selectionMode,'net');
  button('Select component R2').onclick();
  assert.equal(name(),'R2');assert.equal(state.selectionMode,'component');
  assert.equal(focused.length,0);
  button('Zoom to Pin 1').onclick();
  assert.deepEqual(focused,[[24.5,.5,25.5,1.5]]);
  selection.pick([50,1]);
  assert.equal(state.selectionMode,'component');assert.equal(highlights.length,0);
  selection.activate('net');
  viewer.hit=()=>({layer:state.layers[0],info:{net:'SDA'}});
  selection.pick([5,1]);assert.equal(name(),'SDA');
  selection.clear();selection.render();
  assert.equal(state.selectionMode,'net');assert.equal(highlights.length,0);
  selection.activate('feature');selection.pick([5,1]);
  assert.equal(panel.hidden,true);assert.equal(feature.hidden,false);
  assert.deepEqual(state.selection.point,[5,1]);
});

test('filtering a long net list preserves links to the right component and board copy',t=>{
  const features=Array.from({length:14},(_,i)=>pad('C'+i,'1','GND',i));
  for(const x of [20,40]) features.push({type:'group',repeat:true,x,y:0,children:[pad('U1','2','GND',0)]});
  const {selection,find,panel,highlights,name}=fixture(t,features);
  selection.choose('net','GND');
  const search=find(n=>n.type==='search');
  search.value='u1';search.oninput();
  const links=[...panel.walk()].filter(n=>n.title==='Select component U1');
  assert.equal(links.length,2);
  links[1].onclick();
  assert.equal(name(),'U1');assert.deepEqual(highlights.at(-1),[39.5,.5,40.5,1.5]);
});

test('net picks start in Overview, analyse on demand and keep the tab and camera',t=>{
  const jobs=[];
  const {selection,viewer,focused,state,find,name}=fixture(t,[pad('C8','1','DATA_N',5),pad('C9','1','DATA_P',6)],{
    run:(task,{query},done)=>jobs.push({task,query,done})
  });
  state.step={};
  selection.activate('net');
  viewer.hit=x=>({info:{net:x===5?'DATA_N':'DATA_P'},layer:state.layers[0]});
  const tab=page=>find(n=>n.tag==='button'&&n.textContent===page).onclick();
  selection.pick([5,1]);selection.pick([6,1]);
  assert.equal(name(),'DATA_P');assert.equal(jobs.length,0);
  tab('Impedance');
  assert.equal(jobs[0].task,'signal');
  jobs[0].done({names:['DATA_N','DATA_P']});
  assert.equal(jobs[1].query.name,'DATA_P');
  selection.pick([5,1]);
  assert.equal(name(),'DATA_N');assert.equal(jobs[2].query.name,'DATA_N');
  tab('Overview');
  selection.pick([6,1]);
  assert.equal(jobs.length,3);
  assert.equal(focused.length,0);
});
