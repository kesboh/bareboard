import {routeView} from './signal-route.js';
import {skewView} from './signal-compare.js';
import {layerMicrons} from './materials.js';
import {element,note,row,button,choice,field,number,result,list,toggle} from './controls.js';
import {signalStack,usedStackInputs,pairName,channelKey} from './signal-stack.js';
const mm=v=>v.toFixed(3)+' mm';
const ps=v=>v==null?'—':v.toFixed(1)+' ps';
const link=(text,fn)=>button(text,fn,'link-button');
const title=text=>element('h3','section-title',text);
const box=()=>element('div','tool-list');

function editStack(panel,settings,defaults,back) {
  const draft=structuredClone(settings.stack);
  const inputs=[];
  function input(layer,key,caption) {
    const dk=key==='dk'||key==='maskDk',scale=dk?1:1000;
    const source=layer.edited?.[key]?'Edited':layer.source[key];
    // Display rounding must not overwrite untouched model values on Apply.
    const initial=dk||layer.edited?.[key]?+(layer[key]*scale).toFixed(6):layerMicrons(layer[key]);
    const control=number(initial,key==='cover'?0:dk?1:.001);
    control.max=dk?100:100000;
    control.required=true;
    const changed=()=>control.valueAsNumber!==initial;
    inputs.push({control,layer,key,scale,changed});
    const status=element('small',null,source);
    control.setAttribute('aria-label',caption+(dk?' Dk':' thickness (µm)'));
    control.oninput=()=>{status.textContent=changed()?'Edited':source;};
    const label=element('label','assignment-field');
    label.append(control,status);
    return label;
  }
  const stack=element('div','signal-stack');
  function band(kind,name,detail,layer,thickness,dk) {
    const line=element('div','stack-band stack-'+kind);
    const material=element('div');
    material.append(element('strong',null,name),element('small',null,detail));
    const caption=name+' · '+detail;
    line.append(material,input(layer,thickness,caption));
    if(dk) line.append(input(layer,dk,caption));
    stack.append(line);
  }
  function save() {
    if(inputs.some(({control})=>!control.reportValidity())) return;
    for(const {control,layer,key,scale,changed} of inputs) {
      if(changed()) {
        layer[key]=control.valueAsNumber/scale;
        (layer.edited??={})[key]=true;
      }
    }
    settings.stack=draft;back();
  }
  const nav=element('div','signal-nav tool-body');
  const columns=element('div','stack-band stack-columns');
  columns.append(element('strong',null,'Layer'),element('span',null,'Thickness (µm)'),element('span',null,'Dk'));
  nav.append(row(button('Apply',save,'primary'),link('Cancel',()=>back(false)),link('Reset',()=>{settings.stack=defaults();back();})),columns);
  band('mask','Solder mask','Top',draft[0],'cover','maskDk');
  for(const [i,l] of draft.entries()) {
    band('copper',l.name,'L'+(i+1)+' · Copper',l,'thickness');
    // Each physical interval has one editable record, stored on the upper foil.
    if(l.gap) band('dielectric','Dielectric','L'+(i+1)+' – L'+(i+2),l,'gap','dk');
  }
  if(draft.length>1) band('mask','Solder mask','Bottom',draft.at(-1),'cover','maskDk');
  panel.replaceChildren(title('STACKUP'),nav,stack,
    note('Set mask thickness to zero for bare copper. Edits last until the board, step or layer assignments change.'));
}

function assumptions(stack,step,out,edit,page) {
  const el=element('div','signal-assumptions');
  const fallback=out.sections?.filter(s=>s.method==='formula')||[];
  if(fallback.length) {
    const reasons=[...new Set(fallback.map(s=>s.fallbackReason))];
    el.append(element('strong','signal-fallback','Formula fallback on '+fallback.length+' route section'+
      (fallback.length===1?'':'s')+' · '+reasons.join(' · ')));
  }
  if(out.stats?.pairReason) el.append(note('Some differential results unavailable · '+out.stats.pairReason));
  const uncertain=new Set();
  const used=page!=='Skew'&&out.sections?usedStackInputs(stack,out.sections):null;
  const fmt=(n,k)=>k==='dk'||k==='maskDk'?+n.toFixed(3):layerMicrons(n)+' µm';
  const fields=[['thickness','Copper'],['gap','Gap'],['dk','Dk'],['cover','Mask'],['maskDk','Mask Dk']];
  for(const [k,label] of fields) {
    const values=stack.filter((l,i)=>(!used||used[i][k])&&l[k]&&!l.imported[k]&&!l.edited?.[k]&&
      (k!=='dk'||l.gap)&&(k!=='maskDk'||l.cover));
    if(values.length) uncertain.add(label+' '+[...new Set(values.map(l=>fmt(l[k],k)))].join(' / '));
  }
  const count=step.stackup?.copperCount;
  if(count&&count!==stack.length) el.append(note('Missing or extra copper layers. Verify the stack before using impedance values.'));
  if(uncertain.size) el.append(element('strong',null,'Assumed or estimated · '+[...uncertain].join(' · ')));
  const details=element('details');
  details.append(element('summary',null,'Model inputs · '+(step.stackup?.source||'No stackup supplied')));
  const total=stack.reduce((n,l)=>n+l.thickness+l.gap,0);
  if(stack.some(l=>l.gap&&!l.imported.gap&&!l.edited?.gap)) details.append(note('Missing gaps share the remaining thickness from '+(step.stackup?.thickness?mm(+step.stackup.thickness)+' reported':'1.6 mm assumed')+'.'));
  if(step.stackup?.thickness&&Math.abs(total-step.stackup.thickness)>.05)
    el.append(note('Copper and gaps total '+mm(total)+'. Board reports '+mm(+step.stackup.thickness)+'.'));
  if(stack.some(l=>l.thickness<.001||l.gap&&l.gap<.001)) el.append(note('Sub-micron layer detected. Check for placeholder values.'));
  for(const l of stack) {
    const info=fields.filter(([k])=>l[k]&&(k!=='dk'||l.gap)&&(k!=='maskDk'||l.cover))
      .map(([k,label])=>label+(k==='gap'||k==='dk'?' below':'')+' '+fmt(l[k],k)+' ('+(l.edited?.[k]?'edited':l.source[k].toLowerCase())+')');
    details.append(element('strong',null,l.name),note(info.join(' · ')));
  }
  if(stack.some(l=>l.cover&&l.maskDk===1&&l.imported.maskDk&&!l.edited?.maskDk))
    details.append(note('The file specifies solder mask Dk 1. Verify this value if the export uses placeholders.'));
  if(step.stackup?.rows?.some(r=>r.kind==='Coverlay'))
    details.append(note('Coverlay and dielectric plies between foils share one equivalent gap and Dk. Local changes between rigid and flex areas are not modelled.'));
  if(stack.some(l=>l.cover===0)) details.append(note('Zero or missing solder mask thickness is modelled as bare copper.'));
  details.append(note('All adjacent foils are treated as solid planes. Delay uses isolated traces. Pads and via impedance are excluded.'));
  details.append(note('The 2D field solver uses air or a uniform mask above outer traces and the specified gaps on inner layers. Only matched parallel pairs include coupling.'));
  if(fallback.length) details.append(note('Sections marked “Formula fallback” assume centred stripline for inner traces and omit solder mask and coupling.'));
  if(out.assumed) el.append(note('Unspecified drill spans assumed through.'));
  if(out.mate) details.append(note('Inferred mate '+out.mate+'. Differential values require equal-width parallel runs within 1 mm.'));
  if(out.net) details.append(note('Entire net · '+mm(out.net.planar)+' planar + '+mm(out.net.vertical)+' vertical.'));
  el.append(row(details,link('Edit stackup',edit)));
  return el;
}

function endpoints(out,settings,analyse) {
  const {ends,pathCount,pathError,ids}=out;
  const names=pathCount>0&&[0,1].map(i=>{
    const end=ids?ends.find(e=>e.id===ids[i]):ends[i];
    const pin=end.label.split(' · ')[0];
    return pin==='Trace end'||pin==='Point'||pin.length>18?(i?'End':'Start'):pin;
  });
  const el=element('details','signal-ends');
  const summary=names?names.join(' → '):'Endpoints';
  el.append(element('summary',null,summary));
  function update(pair) {
    const paths=new Map(settings.paths);
    if(pair) paths.set(settings.name,pair.map(e=>e.id&&!e.picked?e.id:{i:e.i,p:e.p}));
    else paths.delete(settings.name);
    analyse(false,{paths});
  }
  // Large fan-out nets only need the two option lists when measuring a path.
  function populate() {
    if(!el.open||el.childElementCount>1) return;
    if(ends.length<2) return el.append(note('Pick two points on the board to measure a path.'));
    const opts=ends.map(e=>[e.id,e.label]);
    const a=choice(opts,ids?.[0]??opts[0][0]),b=choice(opts,ids?.[1]??opts[1][0]);
    const apply=button('Trace selected path',()=>update([ends[a.selectedIndex],ends[b.selectedIndex]]),'secondary');
    a.onchange=b.onchange=e=>{
      if(opts.length===2&&a.value===b.value) (e.target===a?b:a).selectedIndex=1-e.target.selectedIndex;
      apply.disabled=a.value===b.value;
    };
    el.append(field('From',a),field('To',b),apply);
    if(pathError&&ids) el.append(note(pathError+'. Choose a different pair.'));
  }
  el.ontoggle=populate;
  el.open=!!(ids&&pathError);
  const clear=ids&&(ends.length>2||pathCount<out.sections.length||ends.some(e=>e.picked))?link('Clear path',()=>update()):null;
  const pick=button('Pick on board');
  const hint=element('span','signal-pick-hint');
  hint.setAttribute('role','status');
  const controls=row(el,hint,pick);
  controls.classList.add('signal-endpoints');
  function prompt(text) {
    el.hidden=!!text;
    hint.textContent=text||'';
    pick.textContent=text?'Cancel':'Pick on board';
  }
  return {controls,names,clear,pick,prompt,update};
}

export function signalPanel({body,state,settings,initial,viewer,selection,run,focus,highlight,clearOverlay}) {
  const panel=element('div','tool-body signal-panel');
  body.append(panel);
  const defaults=()=>signalStack(state.layers,state.step.stackup);
  settings.stack??=defaults();
  settings.paths??=new Map();
  settings.page='Route';
  const scroll=()=>{body.closest('.inspector-content').scrollTop=0;};
  if(!settings.stack.length) {panel.append(note('Assign copper layers to inspect signals.'));return;}
  const workspace=panel.closest('.workspace');
  workspace.classList.add('signal-mode');
  let names,available,view,last,back,editing=false,activeNet=initial?.name;
  panel.onkeydown=e=>{
    if(e.key==='Escape'&&back) {e.preventDefault();e.stopPropagation();back();}
  };
  function reset() {
    view?.dispose?.();view=null;back=null;editing=false;clearOverlay();scroll();
  }
  function idle(hit) {
    reset();last=null;activeNet=null;settings.page='Route';
    panel.replaceChildren(title('NET'),note('Click a pad, via or trace to inspect its net.'),
      link('Browse nets',browse),link('Edit stackup',edit));
    if(hit?.layer.kind==='Copper') panel.append(note('This copper has no net name. Signal analysis needs named trace strokes.'),
      link('Trace connected copper',()=>selection.trace(hit)));
  }
  function edit() {
    reset();editing=true;
    back=()=>last?render(last):idle();
    editStack(panel,settings,defaults,save=>save===false||!last?back():analyse());
  }
  function browse() {
    reset();
    back=()=>last?render(last):idle();
    panel.replaceChildren(row(title('NETS'),link('Cancel',back)));
    selection.browser(panel,'nets',name=>select(name,true));
  }
  function select(name,fit=false) {
    if(!names) {
      panel.replaceChildren(button('Index signal routes',()=>select(name,fit)));
      run('signal',{query:{}},out=>{
        names=out.names.sort(new Intl.Collator(undefined,{numeric:true}).compare);
        available=new Set(names);
        select(name,fit);
      });
      return;
    }
    if(!available.has(name)) {
      settings.name=name;settings.page='Route';
      render({error:'No named trace strokes on this net.'},fit);
      return;
    }
    let group=settings.group;
    if(!group?.includes(name)) {
      const key=channelKey(name);
      const matches=names.filter(n=>channelKey(n)===key);
      group=matches.length<=128?matches:[name];
      const mate=pairName(name);
      if(available.has(mate)&&!group.includes(mate)&&group.length<128) group.push(mate);
    }
    analyse(fit,{name,group,page:settings.page==='Skew'?'Route':settings.page});
  }
  function editGroup() {
    reset();
    const preview=selection.groupPreview(),inputs=new Map();
    const search=element('input','tool-search'),rows=box();
    search.type='search';search.placeholder='Find a signal…';search.setAttribute('aria-label','Find a signal');
    const chosen=new Set(settings.group),apply=button('',()=>{
      analyse(true,{group:[...chosen]});
    },'primary');
    const instruction='Click nets on the board to add or remove them.';
    const hint=note(instruction);
    hint.setAttribute('role','status');
    let matches=[],selectedOnly=false;
    const selected=link('Show selected',()=>{
      selectedOnly=!selectedOnly;
      selected.textContent=selectedOnly?'Show all':'Show selected';
      search.hidden=add.hidden=selectedOnly;
      hint.textContent=instruction;
      filter();
    });
    const add=link('Add matches',()=>{
      for(const n of matches) chosen.add(n);
      changed('Selected '+chosen.size+(chosen.size===1?' net.':' nets.'));
    });
    function count() {
      apply.textContent='Compare '+chosen.size;
      apply.disabled=!chosen.size;
      const total=matches.length<=128?new Set([...chosen,...matches]).size:Infinity;
      add.disabled=total>128||total===chosen.size;
      add.title=total>128?'Filter to select up to 128 nets':matches.length+' matches';
    }
    function changed(message,net) {
      hint.textContent=message;
      preview(chosen);
      if(selectedOnly) return filter(false);
      for(const name of net?[net]:inputs.keys()) {
        const input=inputs.get(name);
        if(input) input.checked=chosen.has(name);
      }
      count();
    }
    function toggleNet(name) {
      if(!available.has(name)) {
        hint.textContent=name?'No named trace strokes on '+name+'.':'Click a named pad, via or trace.';
        return;
      }
      if(chosen.delete(name)) return changed('Removed '+name,name);
      if(chosen.size>=128) {
        hint.textContent='128 nets selected. Remove a net to add another.';
        if(inputs.has(name)) inputs.get(name).checked=false;
        return;
      }
      chosen.add(name);
      changed('Added '+name,name);
    }
    view={picking:true,pick:hit=>toggleNet(hit?.info.net)};
    function filter(resetScroll=true) {
      const term=search.value.trim().toLowerCase();
      matches=selectedOnly?[...chosen]:names.filter(n=>n.toLowerCase().includes(term));
      inputs.clear();
      list(rows,matches,n=>{
        const label=toggle(n,chosen.has(n),()=>toggleNet(n));
        inputs.set(n,label.firstChild);
        return label;
      },selectedOnly&&!chosen.size?'No nets selected.':'No matches');
      count();
      if(resetScroll) scroll();
    }
    back=()=>render(last);
    const nav=element('div','signal-nav tool-body');
    nav.append(row(apply,link('Clear',()=>{chosen.clear();changed(instruction);}),link('Cancel',back)),
      hint,search,row(selected,add));
    search.onkeydown=e=>{
      if(e.key==='ArrowDown') {e.preventDefault();rows.querySelector('button,input')?.focus();}
    };
    rows.onkeydown=e=>{
      if(!['ArrowUp','ArrowDown'].includes(e.key)) return;
      e.preventDefault();
      const current=e.target.closest('label,button');
      const next=e.key==='ArrowDown'?current.nextElementSibling:current.previousElementSibling;
      if(next) (next.querySelector('input')||next).focus();
      else if(e.key==='ArrowUp') (selectedOnly?selected:search).focus();
    };
    search.oninput=()=>{
      filter();
      hint.textContent=matches.length+' matches · 128 nets maximum';
    };
    panel.replaceChildren(nav,rows);filter();preview(chosen);search.focus();
  }
  function analyse(fit=false,changes={}) {
    const {name,stack,group,paths}={...settings,...changes};
    if(!available.has(name)) return render(last);
    // Keep the current result visible until the next net is ready.
    if(!view) {
      reset();
      panel.replaceChildren(button('Analyse '+name,()=>analyse(fit,changes)));
    }
    run('signal',{query:{name,stack,group,paths:Object.fromEntries(paths)}},out=>{
      // A cancelled request must leave the current route and its controls in sync.
      Object.assign(settings,changes);
      render(out,fit);
    });
  }
  function render(out,fitOnOpen=false) {
    reset();last=out;
    const {stack,name,page}=settings;
    activeNet=name;
    const redraw=()=>render(out);
    const show=tab=>{settings.page=tab;render(out,true);};
    const target=element('div','tool-body');
    const nav=element('div','signal-nav tool-body');
    const tabs=row(...['Route','Skew'].map(tab=>{
      const b=button(tab,()=>show(tab),'signal-tab');
      b.setAttribute('aria-pressed',String(page===tab));return b;
    }));
    tabs.classList.add('signal-tabs');
    const current=button('‹ Back to net',()=>selection.choose('net',name),'signal-back');
    current.title='Back to net '+name;current.setAttribute('aria-label',current.title);
    const whole=out.pathCount>0&&out.pathCount===out.sections.length;
    const fitButton=link(page==='Skew'?'Fit group':whole?'Fit route':'Fit net',()=>view?.fit());
    nav.append(row(current,fitButton,link('Browse nets',browse)),element('strong','signal-name',name));
    if(out.group) nav.append(tabs);
    panel.replaceChildren(nav,target);
    const model=assumptions(stack,state.step,out,edit,page);
    if(page==='Skew'&&out.group) {
      view=skewView({target,out,settings,highlight,focus,viewer,editGroup,inspect:(n,fit)=>select(n,fit),redraw});
      fitButton.disabled=!view.canFit;
      target.append(model);
    } else if(out.error) {
      view={fit:()=>selection.previewNet(name,true)};
      if(!fitOnOpen) selection.previewNet(name,false);
      target.append(note(out.error));
      target.append(model);
    } else {
      const ends=endpoints(out,settings,analyse);
      const metrics=element('div','signal-metrics');
      const values=out.pathCount?
        [[whole?'Length':'Path length',mm(out.length)],['Delay',ps(out.delay)],['Vias',out.vias]]:
        [['Trace length',mm(out.net.planar)],['Endpoints',out.ends.length],['Vias',out.net.vias]];
      for(const [key,value] of values) {
        const el=element('div',null,key);el.append(element('strong',null,value));metrics.append(el);
      }
      if(ends.clear) target.append(row(element('strong',null,out.pathCount?'Selected path':'Entire net'),ends.clear));
      target.append(ends.controls,metrics);
      const mate=out.group.find(g=>g.name===out.mate&&g.delay!=null);
      if(out.mate) target.append(row(link('↔ '+out.mate,()=>select(out.mate,true)),
        link(mate&&out.delay!=null?'Pair skew '+ps(Math.abs(out.delay-mate.delay)):'Compare skew',()=>show('Skew'))));
      view=routeView({target,settings,out,viewer,highlight,focus,redraw,model,ends,fitOnOpen});
      return;
    }
    viewer.resize();
    if(fitOnOpen) view?.fit();
  }
  if(initial?.edit) edit();
  else if(initial?.name) select(initial.name);
  else idle();
  return {
    get net(){return activeNet;},
    clicked(hit,p) {
      if(editing) return;
      if(view?.picking) return view.pick(hit,p);
      const name=hit?.info.net;
      // A nearby selected route must not intercept a different net pick.
      if((!name||name===settings.name)&&view?.clicked?.(p)) return;
      if(!name) return idle(hit);
      if(settings.page!=='Skew'&&name===settings.name&&view) return;
      select(name);
    },
    escape() {
      if(back) return back();
      if(!view?.escape?.()) idle();
    },
    dispose(){view?.dispose?.();workspace.classList.remove('signal-mode');}
  };
}
