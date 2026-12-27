import {element,note,row,button,choice,field,number,list,result,toggle} from './controls.js';
import {powerPadAt,pinGroups,pinNames} from './power-pads.js';
import {fmt} from './power-map.js';

const link=(label,fn)=>button(label,fn,'link-button');

// Keep the draft separate from the model and its last solved field. Only
// committing a load changes the contacts sent to the worker.
export function powerPicker({panel,mode,editing,name,pads,parts,copper,viewer,componentAt,assigned,commit,cancel,draw}) {
  const multi=mode==='Pads',component=mode==='Component';
  const chosen=new Map(editing?.pins.map(p=>[p.id,p]));
  const choices=component?parts.map(p=>p.pins):pads.map(p=>[p]);
  const available=choices.filter(pins=>!pins.some(assigned));
  const instruction=multi?'Click pads to add or remove them.':'Click a '+(component?'component':'pad')+' on '+name+' or choose below.';
  const hint=note(instruction),rows=element('div','tool-list'),nav=element('div','signal-nav tool-body');
  const search=element('input','tool-search');
  search.type='search';search.placeholder=component?'Filter components…':'Filter pads…';
  search.setAttribute('aria-label',search.placeholder);
  const buttons=new Map();
  let selectedOnly=false;
  const label=pins=>component?pins[0].component+' · '+pins.length+' supply pin'+(pins.length===1?'':'s'):pins[0].label;
  function filter() {
    buttons.clear();
    const term=search.value.trim().toLowerCase();
    const matches=selectedOnly?pinGroups(chosen.values()).flatMap(g=>g.pins.map(p=>[p])):
      available.filter(p=>label(p).toLowerCase().includes(term));
    list(rows,matches,pins=>{
      const p=pins[0];
      const position='L'+(p.i+1)+' · '+p.x.toFixed(2)+', '+p.y.toFixed(2)+' mm';
      const b=result(label(pins),p.component?position:copper[p.i].name,()=>select(pins));
      if(multi) {
        b.classList.add('power-pad');
        b.setAttribute('aria-pressed',String(chosen.has(p.id)));
        buttons.set(p.id,b);
      }
      return b;
    },selectedOnly?'No pins selected.':'No matching unused contacts.');
  }
  function select(pins) {
    if(!pins) {hint.textContent='Choose a '+(component?'component':'pad')+' connected to '+name+'.';return;}
    if(pins.some(assigned)) {hint.textContent='A selected pin is already assigned. Remove it first.';return;}
    if(!multi) return commit(pins);
    const p=pins[0];
    if(!chosen.delete(p.id)) chosen.set(p.id,p);
    hint.textContent=instruction;
    buttons.get(p.id)?.setAttribute('aria-pressed',String(chosen.has(p.id)));
    if(selectedOnly) filter();
    update();draw();
  }
  function pinsAt(hit,p) {
    if(component) {
      const part=componentAt(p,hit?.info?hit:null);
      return part&&parts.find(c=>c.component===part.name&&c.key===part.key)?.pins;
    }
    const pin=powerPadAt(pads,copper,name,hit,viewer.world(...p));
    if(pin) return [pin];
  }

  let update;
  if(multi) {
    let unit=editing?.unit||'mA';
    const scale=()=>unit==='A'?1:1000;
    const current=number(+((editing?.current??.1)*scale()).toPrecision(10),.000001);
    current.required=true;current.max=1e6;
    const units=choice(['mA','A'],unit,value=>{
      const amps=current.valueAsNumber/scale();
      unit=value;
      if(Number.isFinite(amps)) current.value=+(amps*scale()).toPrecision(10);
      update();
    });
    const breakdown=element('div','power-groups');
    let separate=!editing||pinGroups(editing.pins).length===1;
    const split=toggle('Separate loads by component',separate,value=>{separate=value;update();});
    const apply=button('',()=>{
      if(chosen.size&&current.reportValidity()) commit([...chosen.values()],current.valueAsNumber/scale(),unit,separate);
    },'primary');
    const summary=element('strong','power-detail');
    summary.setAttribute('role','status');
    const review=link('Show selected',()=>{
      selectedOnly=!selectedOnly;
      review.textContent=selectedOnly?'Show all':'Show selected';
      search.hidden=selectedOnly;
      filter();panel.closest('.inspector-content').scrollTop=0;
    });
    const clear=link('Clear',()=>{
      chosen.clear();hint.textContent=instruction;
      filter();update();draw();
    });
    update=()=>{
      apply.disabled=!chosen.size||!current.validity.valid;
      clear.disabled=!chosen.size;
      const groups=pinGroups(chosen.values());
      split.hidden=groups.length<2;
      apply.textContent=separate&&groups.length>1?(editing?'Apply':'Add')+' '+groups.length+' loads':editing?'Apply':'Add load';
      breakdown.replaceChildren();
      for(const {component,pins} of groups) {
        if(!component&&groups.length===1) continue;
        const group=element('div','power-group');
        const heading=row(element('strong',null,component||'Other pads'));
        if(groups.length>1&&!apply.disabled) heading.append(element('span',null,
          fmt(current.valueAsNumber*pins.length/chosen.size)+' '+unit));
        group.append(heading,element('span',null,(pins.length===1?'Pin ':'Pins ')+pinNames(pins)));
        breakdown.append(group);
      }
      summary.textContent=chosen.size+(chosen.size===1?' pin':' pins')+
        (apply.disabled?'':' · '+fmt(current.valueAsNumber/chosen.size)+' '+unit+(chosen.size===1?'':' each'));
    };
    current.oninput=update;
    nav.append(row(apply,clear,link('Cancel',cancel)),row(field('Total current',current),field('Unit',units)),
      summary,breakdown,split,hint,row(review,search));
    update();
  } else nav.append(row(element('h3','section-title',mode==='Source'?'SOURCE':'LOAD'),link('Cancel',cancel)),hint,search);
  search.oninput=filter;
  panel.replaceChildren(nav,rows);filter();
  panel.closest('.inspector-content').scrollTop=0;
  return {
    editing,chosen,
    accept(hit,p) {select(pinsAt(hit,p));},
    tooltip(hit,p) {
      const pins=pinsAt(hit,p);
      if(!pins) return;
      const detail=pins.some(assigned)?'Already assigned':multi?
        (chosen.has(pins[0].id)?'Remove from load':'Add to load'):component?label(pins):'Use as source';
      return {title:pins[0].label,detail};
    }
  };
}
