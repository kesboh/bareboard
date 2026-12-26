import {routeView,ink} from './signal-route.js';
import {skewView,riskView} from './signal-compare.js';
import {boardBounds} from './model.js';
import {element,note,row,button,choice,field,number,result,list,toggle} from './controls.js';
import {signalStack,pairName,channelKey} from './signal-stack.js';
const mm=v=>v.toFixed(3)+' mm';
const ps=v=>v==null?'—':v.toFixed(1)+' ps';
const link=(text,fn)=>button(text,fn,'link-button');
const title=text=>element('h3','section-title',text);
const box=()=>element('div','tool-list');

function editStack(panel,settings,defaults,back) {
  const draft=structuredClone(settings.stack);
  const inputs=[];
  function input(layer,key,caption,scale=1) {
    const control=number(+(layer[key]*scale).toFixed(6),key==='cover'?0:key==='dk'||key==='maskDk'?1:.001);
    control.max=key==='dk'||key==='maskDk'?100:100000;
    control.required=true;
    inputs.push({control,layer,key,scale});
    const source=layer.edited?.[key]?'Edited':layer.source[key];
    return field(caption+' · '+source,control);
  }
  function save() {
    for(const {control,layer,key,scale} of inputs) {
      if(!control.reportValidity()) return;
      const value=control.valueAsNumber/scale;
      if(Math.abs(value-layer[key])>1e-8) {
        layer[key]=value;
        (layer.edited??={})[key]=true;
      }
    }
    settings.stack=draft;back();
  }
  panel.replaceChildren(title('SIGNAL STACKUP'),note('Top to bottom. Each dielectric separates the two adjacent copper layers. Set mask thickness above copper to zero for bare copper. Edits last until the board step or layer assignments change.'));
  for(const l of draft) {
    const card=element('div','tool-detail');
    card.append(element('strong',null,l.name),input(l,'thickness','Copper (µm)',1000));
    if(l.gap) card.append(row(input(l,'gap','Gap (µm)',1000),input(l,'dk','Dk')));
    if(l.cover!==undefined) card.append(row(input(l,'cover','Mask (µm)',1000),input(l,'maskDk','Mask Dk')));
    panel.append(card);
  }
  const actions=row(button('Apply',save,'primary'),link('Cancel',()=>back(false)),link('Reset',()=>{settings.stack=defaults();back();}));
  actions.classList.add('signal-nav');panel.prepend(actions);
}

function assumptions(stack,step,out,edit) {
  const el=element('div','signal-assumptions');
  const fallback=out.sections?.filter(s=>s.method==='formula')||[];
  if(fallback.length) {
    const reasons=[...new Set(fallback.map(s=>s.fallbackReason))];
    el.append(element('strong','signal-fallback','Formula fallback on '+fallback.length+' route section'+
      (fallback.length===1?'':'s')+' · '+reasons.join(' · ')));
  }
  if(out.stats?.pairReason) el.append(note('Some differential results unavailable · '+out.stats.pairReason));
  const uncertain=new Set();
  const fmt=(n,k)=>k==='dk'||k==='maskDk'?+n.toFixed(3):+(n*1000).toFixed(2)+' µm';
  const fields=[['thickness','Copper'],['gap','Gap'],['dk','Dk'],['cover','Mask'],['maskDk','Mask Dk']];
  for(const [k,label] of fields) {
    const values=stack.filter(l=>l[k]&&!l.imported[k]&&!l.edited?.[k]&&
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
      .map(([k,label])=>label+' '+fmt(l[k],k)+' ('+(l.edited?.[k]?'edited':l.source[k].toLowerCase())+')');
    details.append(element('strong',null,l.name),note(info.join(' · ')));
  }
  if(stack.some(l=>l.cover===0)) details.append(note('Zero or missing solder mask thickness is modelled as bare copper.'));
  details.append(note('All adjacent foils are treated as solid planes. Delay uses isolated traces. Pads and via impedance are excluded.'));
  details.append(note('The 2D field solver uses air or a uniform mask above outer traces and the specified gaps on inner layers. Only matched parallel pairs include coupling.'));
  if(fallback.length) details.append(note('Sections marked “Formula fallback” assume centred stripline for inner traces and omit solder mask and coupling.'));
  if(out.assumed) el.append(note('Unspecified drill spans assumed through.'));
  if(out.mate) details.append(note('Inferred mate '+out.mate+'. Differential values require equal-width parallel runs within 1 mm.'));
  if(out.sections) details.append(note(mm(out.planar)+' planar + '+mm(out.vertical)+' vertical. Sampled gaps do not adjust impedance.'));
  el.append(row(details,link('Edit stackup',edit)));
  return el;
}

function endpoints(out,settings,analyse) {
  const opts=out.ends.map(e=>[e.id,e.label]),ids=settings.paths.get(settings.name)||opts.map(e=>e[0]);
  const a=choice(opts,ids[0]),b=choice(opts,ids[1]);
  const names=[a,b].map((e,i)=>{
    const pin=e.selectedOptions[0].textContent.split(' · ')[0];
    return pin==='Trace end'||pin.length>18?(i?'End':'Start'):pin;
  });
  const el=element('details','signal-ends');
  el.open=!!out.error;
  const change=()=>{
    settings.paths.set(settings.name,[a.value,b.value]);analyse(true);
  };
  const apply=button('Trace selected path',change,'secondary');
  a.onchange=b.onchange=e=>{
    if(opts.length===2&&a.value===b.value) (e.target===a?b:a).selectedIndex=1-e.target.selectedIndex;
    apply.disabled=a.value===b.value;
  };
  el.append(element('summary',null,names.join(' → ')+' · Endpoints'),field('From',a),field('To',b),apply);
  return {el,names};
}

export function signalPanel({body,state,settings,initial,viewer,run,focus,highlight,clearOverlay}) {
  const panel=element('div','tool-body signal-panel');
  body.append(panel);
  const defaults=()=>signalStack(state.layers,state.step.stackup);
  settings.stack??=defaults();
  settings.paths??=new Map();
  settings.limit??=.5;
  if(!settings.page||initial?.name) settings.page='Route';
  const scroll=()=>{body.closest('.inspector-content').scrollTop=0;};
  if(!settings.stack.length) {panel.append(note('Assign copper layers to inspect signals.'));return;}
  const workspace=panel.closest('.workspace');
  workspace.classList.add('signal-mode');
  let names,available,requested=initial?.name,view,last,back;
  panel.onkeydown=e=>{
    if(e.key==='Escape'&&back) {e.preventDefault();e.stopPropagation();back();}
  };
  function reset() {
    view?.dispose?.();view=null;back=null;clearOverlay();scroll();
  }
  function edit() {
    reset();
    back=()=>last?render(last):load();
    editStack(panel,settings,defaults,save=>save===false?back():names?analyse():load());
  }
  function load() {
    panel.replaceChildren(button('Index signal routes',load));
    run('signal',{query:{}},out=>{
      const collator=new Intl.Collator(undefined,{numeric:true});
      names=out.names.sort(collator.compare);
      available=new Set(names);
      const chosen=requested||settings.name;
      if(!names.length||chosen&&!available.has(chosen)) return picker(false);
      const suggested=names.find(n=>available.has(pairName(n)))||names.find(n=>/^(?:GPIO|DQ|CLK|TX|RX)/i.test(n));
      select(chosen||suggested||names[0],!!settings.group&&!requested);
    });
  }
  function select(name,keep=false) {
    requested=null;
    if(!keep&&!settings.group?.includes(name)) {
      const key=channelKey(name);
      const matches=names.filter(n=>channelKey(n)===key);
      settings.group=matches.length<=128?matches:[name];
      const mate=pairName(name);
      if(available.has(mate)&&!settings.group.includes(mate)&&settings.group.length<128) settings.group.push(mate);
    }
    settings.name=name;analyse(true);
  }
  function picker(group) {
    reset();
    const search=element('input','tool-search'),rows=box();
    search.type='search';search.placeholder='Find a signal…';search.setAttribute('aria-label','Find a signal');
    const chosen=new Set(settings.group),apply=button('',()=>{
      settings.group=[...chosen];analyse(true);
    },'primary');
    let matches=[];
    const add=link('Add matches',()=>{for(const n of matches) chosen.add(n);filter();});
    const countLabel=element('span');
    function count() {
      apply.textContent='Compare '+chosen.size;
      apply.disabled=chosen.size<1||chosen.size>128;
      add.disabled=!matches.length||matches.length>128||new Set([...chosen,...matches]).size>128;
      countLabel.textContent=matches.length+' matches'+(group?' · 128 max':'');
    }
    function filter() {
      const term=search.value.trim().toLowerCase();
      matches=names.filter(n=>n.toLowerCase().includes(term));
      list(rows,matches,n=>group?
        toggle(n,chosen.has(n),on=>{if(on) chosen.add(n);else chosen.delete(n);count();}):
        result(n,pairName(n)&&available.has(pairName(n))?'Pair with '+pairName(n):'',()=>select(n)));
      count();scroll();
    }
    panel.replaceChildren();
    const nav=element('div','signal-nav tool-body');
    if(requested) panel.append(note('No supported trace strokes for '+requested+'.'));
    if(!names.length) {
      panel.append(note('Signal analysis needs named, positive copper strokes. Try ODB++, IPC-2581 or Gerber with net attributes. Pads and pours alone cannot establish a route.'),link('Edit signal stackup',edit));
      return;
    }
    if(last) back=()=>render(last);
    if(group) nav.append(row(apply,link('Clear',()=>{chosen.clear();filter();}),link('Cancel',back)));
    nav.append(search,row(countLabel,group?add:back?link('Cancel',back):element('span')));
    search.onkeydown=e=>{
      if(e.key==='Enter'&&!group&&matches.length) select(matches.find(n=>n.toLowerCase()===search.value.trim().toLowerCase())||matches[0]);
      if(e.key==='ArrowDown') {e.preventDefault();rows.querySelector('button,input')?.focus();}
    };
    rows.onkeydown=e=>{
      if(!['ArrowUp','ArrowDown'].includes(e.key)) return;
      e.preventDefault();
      const current=e.target.closest('label,button');
      const next=e.key==='ArrowDown'?current.nextElementSibling:current.previousElementSibling;
      if(next) (next.querySelector('input')||next).focus();
      else if(e.key==='ArrowUp') search.focus();
    };
    search.oninput=filter;panel.append(nav,rows);filter();search.focus();
  }
  function analyse(fit=false) {
    if(!available.has(settings.name)) return picker(false);
    const {name,stack,group,limit}=settings;
    reset();
    panel.replaceChildren(button('Analyse '+name,()=>analyse(fit)));
    run('signal',{query:{name,stack,group,limit,paths:Object.fromEntries(settings.paths)}},out=>render(out,fit));
  }
  function render(out,fitOnOpen=false) {
    reset();last=out;
    const {stack,name,page}=settings;
    const redraw=()=>render(out);
    const show=tab=>{settings.page=tab;render(out,true);};
    const target=element('div','tool-body');
    const nav=element('div','signal-nav tool-body');
    const tabs=row(...['Route','Skew','Risks'].map(tab=>{
      const b=button(tab,()=>show(tab),'signal-tab');
      b.setAttribute('aria-pressed',String(page===tab));return b;
    }));
    tabs.classList.add('signal-tabs');
    const current=button(name,()=>picker(false),'signal-change');
    current.setAttribute('aria-label','Find a signal. Current signal '+name);
    current.title='Find a signal · '+name;
    const position=names.indexOf(name);
    function step(dir) {
      const b=button(dir<0?'‹':'›',()=>select(names[position+dir]),'signal-step');
      b.disabled=!names[position+dir];b.title=dir<0?'Previous signal':'Next signal';
      b.setAttribute('aria-label',b.title);
      return b;
    }
    const fitButton=link(page==='Skew'?'Fit group':'Fit route',()=>view?.fit());
    fitButton.disabled=!out.sections;
    nav.append(row(step(-1),current,step(1),fitButton),tabs);
    panel.replaceChildren(nav,target);
    const model=assumptions(stack,state.step,out,edit);
    if(page==='Skew') {
      view=skewView({target,out,settings,highlight,focus,viewer,editGroup:()=>picker(true),inspect:n=>{settings.page='Route';select(n,true);},redraw});
      fitButton.disabled=!view.canFit;
      target.append(model);
    } else if(out.error) {
      target.append(note(out.error+'. Only connected, unambiguous drawn paths can be measured.'));
      if(out.ends?.length>=2) target.append(endpoints(out,settings,analyse).el);
      target.append(model);
    } else if(page==='Risks') {
      const fit=()=>focus(boardBounds([{features:out.sections.map(ink)}]),2,true);
      view=riskView({target,out,settings,highlight,focus,fit,analyse,redraw});
      target.append(model);
    } else {
      const ends=endpoints(out,settings,analyse);
      const metrics=element('div','signal-metrics');
      for(const [key,value] of [['Length',mm(out.length)],['Delay',ps(out.delay)],['Vias',out.vias]]) {
        const el=element('div',null,key);el.append(element('strong',null,value));metrics.append(el);
      }
      target.append(ends.el,metrics);
      const mate=out.group.find(g=>g.name===out.mate&&g.delay!=null);
      if(out.mate) target.append(row(link('↔ '+out.mate,()=>select(out.mate)),
        link(mate&&out.delay!=null?'Pair skew '+ps(Math.abs(out.delay-mate.delay)):'Compare skew',()=>show('Skew'))));
      const jump=risk=>{settings.risk=risk;show('Risks');};
      const risks=row(link(out.unavailable?'Runs unavailable':!settings.limit?'Runs disabled':out.hits.length+' parallel runs',()=>jump('runs')),
        link(out.gaps.length+' reference gaps',()=>jump('gaps')));
      view=routeView({target,settings,out,viewer,highlight,focus,redraw,model,names:ends.names,risks,fitOnOpen});
      return;
    }
    viewer.resize();
    if(fitOnOpen) view?.fit();
  }
  if(initial?.edit) edit();else load();
  return {
    clicked(p) {
      if(back||!available||view?.clicked?.(p)) return;
      const hit=viewer.hit(...p,'net'),name=hit?.info.net||hit?.f.net;
      if(name&&available.has(name)) {
        if(settings.page==='Skew') settings.page='Route';
        else if(name===settings.name) return;
        select(name);
      }
    },
    escape(){if(back) back();else view?.escape?.();},
    dispose(){view?.dispose?.();workspace.classList.remove('signal-mode');}
  };
}
