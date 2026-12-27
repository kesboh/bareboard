import {routeView} from './signal-route.js';
import {skewView} from './signal-compare.js';
import {layerMicrons} from './materials.js';
import {element,note,row,button,choice,field,number,list,toggle} from './controls.js';
import {signalStack,usedStackInputs,setPartner,channelKey} from './signal-stack.js';
const mm=v=>v.toFixed(3)+' mm';
const ps=v=>v==null?'—':v.toFixed(1)+' ps';
const link=(text,fn)=>button(text,fn,'link-button');
const title=text=>element('h3','section-title',text);
const box=()=>element('div','tool-list');

export function editStack(pane,state,settings,back) {
  const defaults=()=>signalStack(state.layers,state.step.stackup);
  settings.stack??=defaults();
  const panel=element('div','tool-body signal-panel');
  pane.replaceChildren(panel);
  pane.closest('.inspector-content').scrollTop=0;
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
  nav.append(row(button('Apply',save,'primary'),link('Cancel',back),link('Reset',()=>{settings.stack=defaults();back();})),columns);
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

function assumptions(stack,step,out,page) {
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
  details.append(note('References use the nearest broad copper covering the trace or pair. Dashes indicate a clearance within one dielectric gap of the edge. Partial references are modelled as solid and included in the range. Ground connectivity is unverified. Where none qualifies, timing and nominal values assume solid adjacent planes.'));
  details.append(note('The 2D field solver treats local references as solid. One-sided inner traces retain dielectric on the open side. Delay uses isolated traces. Pads and via impedance are excluded.'));
  if(fallback.length) details.append(note('Sections marked “Formula fallback” use centred stripline for two references and bare microstrip for one. They omit coupling.'));
  if(out.assumed) el.append(note('Unspecified drill spans assumed through.'));
  if(out.mate) details.append(note('Parallel runs on the same layer use odd and even modes for equal widths or a two-conductor field solve for unequal widths. At gaps of at least five times the reference distance on both legs, dots mark the sum of isolated impedances. Grey marks unsupported geometry and vias.'));
  if(out.net) details.append(note('Entire net · '+mm(out.net.planar)+' planar + '+mm(out.net.vertical)+' vertical.'));
  el.append(details);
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

// Mounted only when analysis is requested for a named net. Both views
// share the same result, including when returning from Overview.
export function signalPanel({panel,name,state,settings,viewer,groupPreview,preview,run,focus,highlight,clearOverlay,fitButton,inspect,show}) {
  settings.stack??=signalStack(state.layers,state.step.stackup);
  settings.paths??=new Map();
  const scroll=()=>{panel.closest('.inspector-content').scrollTop=0;};
  let view,last,back;
  function reset() {
    view?.dispose?.();view=null;back=null;clearOverlay();
    panel.onkeydown=null;
  }
  function load() {
    if(last) return render(last);
    if(!settings.stack.length) return render({error:'Assign copper layers to inspect signals.'});
    // Keep the net highlighted until its impedance colours are ready.
    if(settings.page==='Impedance') preview(false);
    panel.replaceChildren(button('Retry analysis',load));
    if(!settings.names) {
      run('signal',{query:{}},out=>{
        settings.names=out.names.sort(new Intl.Collator(undefined,{numeric:true}).compare);
        settings.available=new Set(settings.names);
        load();
      });
      return;
    }
    if(!settings.available.has(name)) return render({error:'No named trace strokes on this net.'});
    if(!settings.group?.includes(name)&&settings.name!==name) {
      return analyse(false,{name,group:suggestGroup(),suggested:true});
    }
    analyse(false,{name});
  }
  function suggestGroup() {
    const key=channelKey(name);
    const matches=settings.names.filter(n=>channelKey(n)===key);
    return matches.length<=128?matches:[name];
  }
  function toggleChannel(chosen,n) {
    if(!settings.available.has(n)) return n?'No named trace strokes on '+n+'.':'Click a named pad, via or trace.';
    if(chosen.delete(n)) return;
    if(chosen.size>=128) return '128 nets selected. Remove a net to add another.';
    chosen.add(n);
  }
  function toggleGroupNet(n) {
    const chosen=new Set(settings.group);
    const error=toggleChannel(chosen,n);
    if(error) return error;
    if(!chosen.size) return clearGroup();
    analyse(false,{group:[...chosen],suggested:false});
  }
  function clearGroup() {
    // The selected route is independent of the comparison. Keep its solved sections.
    settings.group=[];
    settings.suggested=false;
    settings.reference=null;
    render({...last,group:[]});
  }
  function editGroup() {
    reset();
    scroll();fitButton.disabled=true;
    const {names}=settings;
    const preview=groupPreview(),inputs=new Map();
    panel.onkeydown=e=>{
      if(e.key==='Escape') {e.preventDefault();e.stopPropagation();back();}
    };
    const search=element('input','tool-search'),rows=box();
    search.type='search';search.placeholder='Find a signal…';search.setAttribute('aria-label','Find a signal');
    const chosen=new Set(settings.group),apply=button('',()=>{
      analyse(true,{group:[...chosen],suggested:false});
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
      const error=toggleChannel(chosen,name);
      if(error) {
        hint.textContent=error;
        if(inputs.has(name)) inputs.get(name).checked=chosen.has(name);
        return;
      }
      changed((chosen.has(name)?'Added ':'Removed ')+name,name);
    }
    view={picking:true,pick:hit=>toggleNet(hit?.info?.net),tooltip(hit) {
      const name=hit?.info?.net;
      if(settings.available.has(name)) return {title:name,detail:chosen.has(name)?'Remove from group':'Add to group'};
    }};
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
  function analyse(fit=false,changes={},onDone) {
    const {stack,group,paths,partners,suggested}={...settings,...changes};
    run('signal',{query:{name,stack,group,partners,includeMates:suggested,paths:Object.fromEntries(paths)}},out=>{
      // A cancelled request must leave the current route and its controls in sync.
      Object.assign(settings,changes);
      if(out.group) settings.group=out.group.map(g=>g.name);
      if(onDone) {last=out;return onDone();}
      render(out,fit);
    });
  }
  function changePartner(mate) {
    const partners=setPartner(settings.partners,name,mate);
    const changes={partners};
    if(settings.suggested) changes.group=suggestGroup();
    if(mate) changes.differential=true;
    analyse(false,changes);
  }
  function pickPartner() {
    reset();scroll();preview(false);
    back=()=>render(last);
    fitButton.disabled=true;
    const hint=note('Click a pad, via or trace on the other net.');
    hint.setAttribute('role','status');
    panel.replaceChildren(row(element('strong',null,'Pick partner'),link('Cancel',back)),hint);
    function problem(n) {
      if(n===name) return 'Choose a different net.';
      if(!settings.available.has(n)) return 'Choose a net with named trace strokes.';
    }
    view={picking:true,
      pick(hit) {
        const n=hit?.info?.net,error=problem(n);
        if(error) hint.textContent=error;
        else changePartner(n);
      },
      tooltip(hit) {
        const n=hit?.info?.net;
        if(n) return {title:n,detail:problem(n)||'Pair with '+name};
      }
    };
  }
  function partnerControls(out) {
    const {mate,pairSource}=out;
    if(!mate) return row(note('Differential pair'),link('Pick partner',pickPartner));
    const source={declared:'Board data',name:'Net names',geometry:'Names + routing',manual:'Manual'};
    const box=element('div','signal-partner');
    const actions=row(note(source[pairSource]),link('Change partner',pickPartner));
    if(pairSource==='manual') {
      const reset=link('Reset',()=>changePartner());
      reset.title='Restore automatic partner detection';
      actions.append(reset);
    }
    const channel=out.group.find(g=>g.name===mate);
    const group=[...new Set([...settings.group,name,mate])];
    function compare() {
      if(channel&&settings.group.includes(name)) return show('Skew');
      analyse(false,{group,suggested:false},()=>show('Skew'));
    }
    const skew=link(channel?.delay!=null&&out.delay!=null?'Pair skew '+ps(Math.abs(out.delay-channel.delay)):'Compare skew',compare);
    if(group.length>128) {
      skew.disabled=true;skew.title='Remove a net from the skew group first';
    }
    box.append(actions,row(link('↔ '+mate,()=>inspect(mate)),skew));
    if(!out.sections.some(s=>s.pair)) box.append(note('No differential estimate for this pair.'));
    return box;
  }
  function render(out,fitOnOpen=false) {
    reset();scroll();last=out;
    const {stack,page}=settings;
    const redraw=()=>render(out);
    const target=element('div','tool-body');
    const whole=out.pathCount>0&&out.pathCount===out.sections.length;
    fitButton.disabled=false;
    fitButton.textContent=page==='Skew'&&out.group?'Fit group':whole?'Fit route':'Fit net';
    fitButton.onclick=()=>view?.fit();
    panel.replaceChildren(target);
    const model=assumptions(stack,state.step,out,page);
    if(page==='Skew'&&out.group) {
      view=skewView({target,out,settings,highlight,focus,viewer,editGroup,clearGroup,toggleGroupNet,inspect,redraw});
      fitButton.disabled=!view.canFit;
      if(out.group.length) target.append(model);
    } else if(out.error) {
      view={fit:()=>preview(true)};
      preview(false);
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
      target.append(ends.controls,metrics,partnerControls(out));
      view=routeView({target,settings,out,viewer,highlight,focus,redraw,model,ends});
      return;
    }
    viewer.resize();
    if(fitOnOpen) view?.fit();
  }
  return {
    load,reset,
    tooltip:(hit,p)=>view?.tooltip?.(hit,p),
    get loading(){return panel.inert&&!last;},
    clicked(hit,p) {
      if(view?.picking) {view.pick(hit,p);return true;}
      const net=hit?.info?.net;
      if((!net||net===name)&&view?.clicked?.(p)) return true;
      return net===name;
    },
    escape() {
      if(back) {back();return true;}
      return !!view?.escape?.();
    }
  };
}
