import {element,note,row,button,choice,field,number,list,result,toggle} from './controls.js';
import {signalLayers,signalStack} from './signal-stack.js';
import {boundsOf,netDim} from './inspection.js';
import {powerPicker} from './power-picker.js';
import {powerPads,partLoads,railVoltage,pickedLoads,pinGroups,pinNames} from './power-pads.js';
import {powerMap,maps,fmt,voltageAt} from './power-map.js';

const link=(label,fn)=>button(label,fn,'link-button');
const title=t=>element('h3','section-title',t);
const box=()=>element('div','tool-body');
const warning=text=>element('strong','signal-fallback',text);
const mv=d=>fmt(d*1000)+' mV',mw=p=>fmt(p*1000)+' mW',volts=v=>v.toFixed(5)+' V';
const amps=a=>fmt(a*1000)+' mA';

export function powerPanel({panel,name,members,state,settings,viewer,data,componentAt,run,focus,highlight,clearOverlay,netGroups,fitButton}) {
  const copper=signalLayers(state.layers);
  settings.stack??=signalStack(state.layers,state.step.stackup);
  settings.power??=new Map();
  const pads=powerPads(members,data().parts,copper),parts=partLoads(pads);
  const suggestions=pads.filter(p=>p.reason).sort((a,b)=>rank(a)-rank(b));
  function rank(p) {return ['Output pin','Regulator / converter','Connector','IC on another rail'].indexOf(p.reason);}
  const source=(pin,voltage=railVoltage(name))=>({pins:[pin],voltage,resistance:0});
  if(!settings.power.has(name)) {
    const auto=suggestions.filter(p=>p.reason==='Output pin');
    settings.power.set(name,{sources:auto.length===1?[source(auto[0])]:[],loads:[],
      ambient:25,plating:.025,cooling:200,thermal:false,mode:'drop',layer:-1});
  }
  const model=settings.power.get(name),{sources,loads}=model;
  const output=box(),readouts=new Map();
  let pick,map,out,preview,padPreview;
  const assigned=p=>[...sources,...loads].some(row=>row.pins.some(pin=>pin.id===p.id));
  function draw() {
    if(!pick&&model.mode==='none') return clearOverlay();
    // Keep planes, including hidden layers in an all-layer map, out of
    // the way while picking. Only highlight pads on visible artwork.
    const groups=pick?(padPreview??=netGroups(members.filter(r=>r.f.type==='flash'))):
      map?[]:(preview??=netGroups(members));
    highlight(groups,pick ? .22 : netDim,null,null,v=>{
      if(!pick) map?.paint(v);
      const {ctx,dpr}=v;
      ctx.save();ctx.setTransform(dpr,0,0,dpr,0,0);
      ctx.font='bold 10px sans-serif';ctx.textAlign='center';ctx.textBaseline='middle';
      for(const rows of [sources,loads]) rows.forEach((entry,j)=>{
        if(entry===pick?.editing) return;
        for(const p of entry.pins) {
          if(!pick&&map&&model.layer>=0&&model.layer!==p.i) continue;
          const [x,y]=v.screen(p.x,p.y);
          ctx.fillStyle=rows===sources?'#80efc4':'#ffcb78';
          ctx.strokeStyle='#182327';ctx.lineWidth=1.5;
          ctx.beginPath();ctx.arc(x,y,10,0,Math.PI*2);ctx.fill();ctx.stroke();
          ctx.fillStyle='#182327';ctx.fillText((rows===sources?'S':'L')+(j+1),x,y);
        }
      });
      if(pick) for(const p of pick.chosen.values()) {
        const [x,y]=v.screen(p.x,p.y);
        const radius=Math.max(5,Math.min(14,p.radius*v.view.s));
        ctx.beginPath();ctx.arc(x,y,radius,0,2*Math.PI);
        ctx.strokeStyle='#182327';ctx.lineWidth=4;ctx.stroke();
        ctx.strokeStyle='#ffcb78';ctx.lineWidth=2;ctx.stroke();
      }
      ctx.restore();
    });
  }
  function locate(pins) {
    focus(boundsOf(pins.map(p=>({bounds:[p.x,p.y,p.x,p.y]}))),3,true);
  }
  function addSource(pin) {
    sources.push(source(pin,sources[0]?.voltage));
    render();calculate();
  }
  function begin(mode,editing) {
    const used=new Set([...sources,...loads].filter(r=>r!==editing).flatMap(r=>r.pins.map(p=>p.id)));
    pick=powerPicker({panel,mode,editing,name,pads,parts,copper,viewer,componentAt,draw,
      assigned:p=>used.has(p.id),cancel:escape,
      commit(pins,current=.1,unit='mA',separate=false) {
        pick=null;
        if(mode==='Source') return addSource(pins[0]);
        const next=pickedLoads(pins,current,unit,separate);
        if(editing) loads.splice(loads.indexOf(editing),1,...next);
        else loads.push(...next);
        render();calculate();
      }
    });
    panel.onkeydown=e=>{
      if(e.key==='Escape') {e.preventDefault();e.stopPropagation();escape();}
    };
    draw();
  }
  function escape() {
    if(!pick) return false;
    pick=null;render();show();return true;
  }
  function input(label,obj,key,scale=1,min=0,max=1e6) {
    const control=number(+(obj[key]*scale).toPrecision(10),min);
    control.required=true;control.max=max;
    control.onchange=()=>{
      if(key==='voltage'&&control.valueAsNumber===0) {
        control.setCustomValidity('Enter a positive or negative supply voltage.');
        control.reportValidity();control.setCustomValidity('');
        control.value=obj[key]*scale;return;
      }
      if(!control.reportValidity()) {control.value=obj[key]*scale;return;}
      obj[key]=control.valueAsNumber/scale;calculate();
    };
    return field(label,control);
  }
  function entry(rows,r,j) {
    const src=rows===sources,p=r.pins[0],multi=r.pins.length>1;
    const groups=pinGroups(r.pins);
    const ref=groups.length===1&&groups[0].component;
    const marker=(src?'S':'L')+(j+1);
    const label=multi&&ref?ref+' · '+marker:marker+' · '+(multi?r.pins.length+' pins':p.label);
    const card=element('div','power-entry');
    const remove=link('Remove',()=>{rows.splice(j,1);render();calculate();});
    const detail=element('div','power-detail');
    readouts.set(r,detail);
    const heading=row(link(label,()=>locate(r.pins)));
    if(!src) heading.append(link('Edit pins',()=>begin('Pads',r)));
    heading.append(remove);card.append(heading);
    if(src) {
      card.append(row(input('Supply (V)',r,'voltage',1,-1e6),input('Source (mΩ)',r,'resistance',1000)));
      if(p.reason) card.append(note(p.reason+' · Verify source and voltage'));
    } else {
      const unit=choice(['mA','A'],r.unit,value=>{r.unit=value;render();show();});
      card.append(row(input('Current',r,'current',r.unit==='A'?1:1000,.000001),field('Unit',unit)));
      if(multi) card.append(note('Shared equally across '+(ref?'pins '+pinNames(r.pins):r.pins.map(p=>p.label).join(', '))));
    }
    card.append(detail);
    return card;
  }
  function render() {
    panel.onkeydown=null;readouts.clear();
    panel.replaceChildren(output);
    if(!pads.length) {
      panel.append(note('No pads or test points on this net. Use copper with named pads or an aligned netlist.'));return;
    }
    panel.append(row(title('SOURCES'),button('Pick source',()=>begin('Source'))));
    sources.forEach((r,j)=>panel.append(entry(sources,r,j)));
    const likely=suggestions.filter(p=>!assigned(p));
    if(likely.length) {
      const details=element('details'),rows=element('div','tool-list');
      details.open=!sources.length;
      details.append(element('summary',null,'Suggested sources · '+likely.length),rows);
      list(rows,likely,p=>result(p.label,p.reason+' · L'+(p.i+1),()=>addSource(p)));
      panel.append(details);
    } else if(!sources.length) panel.append(note('Pick a supply pad and verify its voltage.'));
    panel.append(row(title('LOADS'),button('Pick pads',()=>begin('Pads')),button('Component',()=>begin('Component'))));
    if(!loads.length) panel.append(note('Share one load across selected pads or all supply pins of a component.'));
    loads.forEach((r,j)=>panel.append(entry(loads,r,j)));
    const modelInputs=element('details'),inputs=box();
    modelInputs.append(element('summary',null,'Copper & cooling'),inputs);
    inputs.append(row(input('Ambient (°C)',model,'ambient',1,-100,200),input('Via wall (µm)',model,'plating',1000,1,500)),
      input('Effective cooling (W/m²K)',model,'cooling',1,.1),
      note('Copper at 20 °C · 17.24 nΩ m · +0.393%/°C. Cooling approximates heat transfer to the board and air. No component heat or return path.'),
      note('Edit foil and gap thicknesses in Stackup. Mesh estimates can miss narrow features.'));
    for(const [i,l] of settings.stack.entries()) inputs.append(note('L'+(i+1)+' · '+l.name+' · '+fmt(l.thickness*1000)+' µm'+(l.gap?' · '+fmt(l.gap*1000)+' µm gap':'')));
    panel.append(toggle('Estimate temperature rise',model.thermal,checked=>{
      model.thermal=checked;
      if(!checked&&model.mode==='heat') model.mode='drop';
      calculate();
    }),modelInputs);
  }
  function show() {
    output.replaceChildren();
    if(!out||out.error) {
      if(out?.error) output.append(warning(out.error));
      draw();return;
    }
    const scale=element('div','signal-scale');
    const modes=[['none','None'],...maps.filter(m=>model.thermal||m[0]!=='heat')];
    const mode=choice(modes,model.mode,value=>{model.mode=value;show();});
    const layer=choice([[-1,'All layers'],...out.layers.map((l,i)=>[i,'L'+(i+1)+' · '+l.name])],model.layer,value=>{model.layer=+value;show();});
    map=model.mode==='none'?null:powerMap(out,model.mode,model.layer);
    layer.disabled=!map;
    scale.append(row(field('Overlay',mode),field('Copper',layer)));
    if(map?.empty) scale.append(note('No connected copper on this layer.'));
    else if(map) {
      const bar=element('div','power-bar');
      for(const c of map.colors) {
        const swatch=element('span');swatch.style.background=c;bar.append(swatch);
      }
      const ticks=[fmt(map.min),fmt(map.mid),fmt(map.max)+' '+map.unit];
      scale.append(bar,row(...ticks.map(t=>element('span',null,t))));
      if(model.mode==='drop') scale.append(note('Supply · '+volts(voltageAt(out.reference,map.min/1000))+' to '+volts(voltageAt(out.reference,map.max/1000))));
    }
    const summary=element('div','power-summary');
    summary.append(row('Worst drop',element('strong',null,mv(out.worst))),row('Copper losses',element('strong',null,mw(out.loss))));
    if(model.thermal) summary.append(row('Est. peak · +'+fmt(out.rise)+' °C',element('strong',null,fmt(model.ambient+out.rise)+' °C')));
    output.append(scale,summary);
    if(out.reference<0) output.append(note('Negative rail · Enter positive load currents. Arrows show conventional current toward the source. Negative source current flows into the pad.'));
    for(const w of out.warnings) output.append(warning(w));
    const details=element('details');
    details.append(element('summary',null,'Layer & via currents · '+amps(out.current)),note('Current entering each layer from pads and vias. Layer losses exclude barrels.'));
    for(const l of out.layers) details.append(row(element('span',null,l.name),element('span',null,amps(l.incoming)+' · '+mw(l.loss))));
    if(out.section&&out.layers.length>1) {
      const {axis,at,sign}=out.section;
      details.append(note('Net current across '+axis+' = '+at.toFixed(3)+' mm · '+(sign>0?'+':'−')+axis+' toward L1'));
      for(const l of out.layers) details.append(row(l.name,element('strong',null,amps(l.crossing))));
    }
    details.append(note('Via losses · '+mw(out.viaLoss)));
    const rows=element('div','tool-list');
    if(out.vias.length) list(rows,[...out.vias].sort((a,b)=>Math.abs(b.amps)-Math.abs(a.amps)),v=>{
      const [a,b]=v.amps>=0?[v.from,v.to]:[v.to,v.from];
      return result('L'+(a+1)+' → L'+(b+1)+' · '+amps(Math.abs(v.amps)),v.x.toFixed(2)+', '+v.y.toFixed(2)+' mm · '+mw(v.loss),()=>locate([v]));
    });
    details.append(rows,note('Drop from '+out.reference+' V. Resistance includes sources, with other loads removed. '+out.field.length/10+' cells · '+Math.round(out.h*1000)+' µm finest.'));
    output.append(details);
    if(settings.stack.some(l=>!l.imported.thickness&&!l.edited?.thickness||l.gap&&!l.imported.gap&&!l.edited?.gap)) output.append(note('Assumed stack dimensions · Check Copper & cooling.'));
    sources.forEach((s,j)=>{
      const r=out.supply[j];
      readouts.get(s).textContent=volts(r.voltage)+' · '+amps(r.amps);
    });
    loads.forEach((l,j)=>{
      const r=out.loads[j],line=readouts.get(l);
      line.replaceChildren(row(element('span',null,(r.volts.length>1?'Worst ':'')+volts(r.voltage)),element('strong',null,fmt(r.resistance*1000)+' mΩ')));
      if(r.volts.length>1) r.volts.forEach((v,k)=>line.append(row(element('span',null,l.pins[k].label),element('span',null,volts(v)+' · '+amps(l.current/r.volts.length)))));
    });
    draw();
  }
  function calculate() {
    map=out=null;
    for(const el of readouts.values()) el.replaceChildren();
    show();
    if(!sources.length||!loads.length) return;
    output.append(button('Retry analysis',calculate));
    run('power',{query:{...model,stack:settings.stack}},res=>{out=res;show();});
  }
  return {
    load() {
      panel.closest('.inspector-content').scrollTop=0;
      fitButton.onclick=()=>focus(boundsOf(members),2);
      render();calculate();
    },
    reset() {panel.onkeydown=null;pick=map=out=null;},
    clicked(hit,p) {
      if(pick) {pick.accept(hit,p);return true;}
      return hit?.info?.net===name||!hit?.info?.net&&!!map?.tooltip(...viewer.world(...p),viewer.view.s);
    },
    tooltip(hit,p) {
      if(pick) return pick.tooltip(hit,p);
      return map?.tooltip(...viewer.world(...p),viewer.view.s);
    },escape
  };
}
