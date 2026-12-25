import {impedanceMap,profile,ohms} from './signal-map.js';
import {element,note,row,button,choice,field,number,result,list,toggle} from './controls.js';
import {signalStack,pairName,channelKey} from './signal-stack.js';
import {stroke,flash,circle,boardBounds} from './model.js';

const trace='#70e7cd',alert='#ff956f',other='#a9bbff';
const mm=v=>v.toFixed(3)+' mm';
const ps=v=>v==null?'—':v.toFixed(1)+' ps';
const link=(text,fn)=>button(text,fn,'link-button');
const title=text=>element('h3','section-title',text);
const box=()=>element('div','tool-list');
const ink=s=>s.w?stroke([s.a,s.b],s.w,{minPixels:3}):flash(...s.a,circle(.4));
const label=(stack,s)=>stack[s.i].name+(s.w?'':' → '+stack[s.to].name);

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
  panel.append(row(button('Apply',save,'primary'),link('Cancel',back),link('Reset',()=>{settings.stack=defaults();back();})));
}

function assumptions(stack,step,out) {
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
  details.append(note('All adjacent foils are treated as solid planes. Delay uses isolated traces. Pads and via impedance are excluded.'));
  details.append(note('The 2D field solver uses air or a uniform mask above outer traces and the specified gaps on inner layers. Only matched parallel pairs include coupling.'));
  if(fallback.length) details.append(note('Sections marked “Formula fallback” assume centred stripline for inner traces and omit solder mask and coupling.'));
  el.append(details);
  return el;
}

function sectionInfo(s) {
  const parts=[mm(s.length)];
  if(!s.w) return parts.concat('Via').join(' · ');
  parts.push(mm(s.w)+' wide',ohms(s.z)+' single');
  if(s.er) parts.push('Effective Dk '+s.er.toFixed(2),s.ps.toFixed(2)+' ps/mm',s.pfPerM.toFixed(1)+' pF/m');
  if(s.pair) {
    const {gap,differential,even,odd,coupling}=s.pair;
    parts.push(mm(gap)+' pair gap',ohms(differential)+' differential',ohms(odd.z)+' odd',ohms(even.z)+' even',
      'Capacitive coupling '+(100*coupling).toFixed(1)+'%');
  }
  return parts.join(' · ');
}

export function signalPanel({body,state,settings,initial,run,focus,highlight,clearOverlay}) {
  const panel=element('div','tool-body signal-panel');
  body.append(panel);
  const defaults=()=>signalStack(state.layers,state.step.stackup);
  settings.stack??=defaults();
  settings.paths??=new Map();
  settings.limit??=.5;
  settings.page??='Route';
  const scroll=()=>{body.closest('.inspector-content').scrollTop=0;};
  if(!settings.stack.length) {panel.append(note('Assign copper layers to inspect signals.'));return;}
  let names,available,requested=initial?.name;
  function edit() {
    clearOverlay();scroll();editStack(panel,settings,defaults,()=>names?analyse():load());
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
      select(chosen||suggested||names[0]);
    });
  }
  function select(name,keep=false) {
    requested=null;
    if(!keep&&(!settings.group||!settings.group.includes(name))) {
      const key=channelKey(name);
      const matches=names.filter(n=>channelKey(n)===key);
      settings.group=matches.length<=128?matches:[name];
      const mate=pairName(name);
      if(available.has(mate)&&!settings.group.includes(mate)) settings.group.push(mate);
    }
    settings.name=name;analyse();
  }
  function picker(group) {
    const search=element('input','tool-search'),rows=box();
    search.type='search';search.placeholder='Filter signal names…';
    const chosen=new Set(settings.group),apply=button('',()=>{
      settings.group=[...chosen];analyse();
    },'primary');
    function count() {
      apply.textContent='Compare '+chosen.size;
      apply.disabled=chosen.size<1||chosen.size>128;
    }
    function render() {
      const term=search.value.toLowerCase();
      list(rows,names.filter(n=>n.toLowerCase().includes(term)),n=>group?
        toggle(n,chosen.has(n),on=>{if(on) chosen.add(n);else chosen.delete(n);count();}):
        result(n,pairName(n)&&available.has(pairName(n))?'Pair with '+pairName(n):'',()=>select(n)));
      count();
    }
    panel.replaceChildren();
    if(requested) panel.append(note('No supported trace strokes for '+requested+'.'));
    if(!names.length) {
      panel.append(note('Signal analysis needs named, positive copper strokes. Try ODB++, IPC-2581 or Gerber with net attributes. Pads and pours alone cannot establish a route.'),link('Edit signal stackup',edit));
      return;
    }
    if(group) panel.append(row(apply,link('Clear',()=>{chosen.clear();render();}),link('Cancel',analyse)),note('Select up to 128 routes. Choose a timing reference after comparing.'));
    else if(available.has(settings.name)) panel.append(link('‹ Back to route',analyse));
    search.oninput=render;panel.append(search,rows);render();scroll();search.focus();
  }
  function analyse() {
    if(!available.has(settings.name)) return picker(false);
    const {name,stack,group,limit}=settings;
    clearOverlay();scroll();
    panel.replaceChildren(button('Analyse '+name,analyse));
    run('signal',{query:{name,stack,group,limit,paths:Object.fromEntries(settings.paths)}},render);
  }
  function render(out) {
    const {stack,name,page}=settings;
    const target=element('div','tool-body');
    const tabs=row(...['Route','Skew','Risks'].map(tab=>{
      const b=button(tab,()=>{settings.page=tab;render(out);},'secondary');
      b.setAttribute('aria-pressed',String(page===tab));return b;
    }));
    tabs.classList.add('signal-tabs');
    panel.replaceChildren(row(result(name,'Change signal ›',()=>picker(false),trace),link('Edit stackup',edit)),
      assumptions(stack,state.step,out),tabs,target);
    const sections=out.sections||[],features=sections.map(ink);
    const map=impedanceMap(sections,settings,()=>render(out));
    const colours=new Map();
    const mateFeatures=map.diff&&out.matePath?.map(ink);
    if(mateFeatures) colours.set(map.color({}),mateFeatures.slice());
    sections.forEach((s,i)=>{
      const c=map.color(s);
      if(!colours.has(c)) colours.set(c,[]);
      colours.get(c).push(features[i]);
      if(map.diff&&s.mateRun) colours.get(c).push(ink(s.mateRun));
    });
    if(out.assumed&&page!=='Route') target.append(note('Unspecified drill spans assumed through.'));
    function paint(extra=[]) {
      if(!features.length) return clearOverlay();
      const groups=Array.from(colours,([c,fs])=>[c,fs,extra.length?.38:1]);
      highlight(groups.concat(extra),.74);
    }
    function zoom(s,fit=true) {
      const marks=[ink(s)],groups=[[s.i!==undefined&&s.z?'#fff':alert,marks]];
      if(map.diff&&s.mateRun) marks.push(ink(s.mateRun));
      if(s.neighbor) groups.push([other,[ink(s.neighbor)]]);
      paint(groups);
      if(fit) focus(boardBounds([{features:marks}]),2);
    }
    paint();
    if(features.length&&page!=='Route') target.append(map.el);
    if(page==='Skew') {
      const valid=out.group.filter(g=>!g.error),delays=valid.map(g=>g.delay).filter(Number.isFinite);
      const ref=valid.find(g=>g.name===settings.reference)||valid[0];
      const reference=choice(valid.map(g=>g.name),ref?.name,n=>{settings.reference=n;render(out);});
      const spread=delays.length>1?ps(Math.max(...delays)-Math.min(...delays)):'—';
      target.append(row(element('strong',null,'Spread '+spread),link('Edit group',()=>picker(true))),
        note(valid.length+' of '+out.group.length+' resolved. Select a route to inspect it. Check inferred pairs and stackup.'));
      if(ref) target.append(field('Timing reference',reference));
      const pairs=valid.flatMap(g=>{
        const mate=valid.find(m=>m.name===pairName(g.name));
        return mate&&g.name<mate.name&&g.delay!=null&&mate.delay!=null?[(g.delay+mate.delay)/2]:[];
      });
      if(pairs.length>1) target.append(note('Pair-to-pair spread '+ps(Math.max(...pairs)-Math.min(...pairs))+' · mean delay of each inferred pair.'));
      const rows=box();target.append(rows);
      list(rows,out.group,g=>{
        const mate=out.group.find(m=>m.name===pairName(g.name)&&!m.error);
        const delta=g.delay!=null&&ref?.delay!=null?' · Δ '+ps(g.delay-ref.delay):'';
        const pair=mate&&mate.delay!=null&&g.delay!=null?' · Pair '+ps(Math.abs(mate.delay-g.delay)):'';
        const item=result(g.name+(mate?' ↔ '+mate.name:''),g.error||mm(g.length)+' · '+ps(g.delay)+delta+pair,()=>{
          settings.page='Route';select(g.name,true);
        },g.error?alert:g.name===name?trace:null);
        if(g.fallback) item.append(element('span','signal-fallback','Formula fallback'));
        return item;
      });
      return;
    }
    if(out.ends?.length>=2&&(!out.sections||page==='Route')) {
      const opts=out.ends.map(e=>[e.id,e.label]);
      const ids=settings.paths.get(name)||opts.map(e=>e[0]);
      const a=choice(opts,ids[0]),b=choice(opts,ids[1]);
      const change=()=>{settings.paths.set(name,[a.value,b.value]);analyse();};
      a.onchange=b.onchange=change;
      target.append(field('From',a),field('To',b));
      if(out.error) target.append(button('Trace selected path',change));
    }
    if(out.error) {target.append(note(out.error+'. Only connected, unambiguous drawn paths can be measured.'));return;}
    if(page==='Risks') {
      const gap=number(settings.limit);gap.max=10;gap.required=true;
      target.append(row(field('Max clearance (mm)',gap),button('Check',()=>{
        if(gap.reportValidity()) {settings.limit=gap.valueAsNumber;analyse();}
      })));
      const rows=box(),gaps=box();
      target.append(title('PARALLEL RUNS · '+out.hits.length),
        note('Crosstalk screening · longest same-layer overlap per named neighbour within 5°. Smaller gaps and longer runs increase concern.'),rows,
        title('REFERENCE GAPS · '+out.gaps.length),note('Sampled adjacent copper coverage only. Does not establish ground connectivity.'),gaps);
      list(rows,out.hits,h=>result(h.name+(h.name===pairName(name)?' · likely mate':''),mm(h.length)+' overlap · '+mm(h.gap)+' gap',()=>zoom(h),other),
        out.unavailable?'WebAssembly unavailable. Parallel screening skipped.':settings.limit?'No matching parallel runs.':'Screening disabled.');
      list(gaps,out.gaps,g=>result(stack[g.ref].name,mm(g.length)+' missing under '+stack[g.i].name,()=>zoom(g),alert),
        stack.length>1?'No sampled gaps.':'No adjacent copper layer.');
      return;
    }
    const metrics=element('div','signal-metrics');
    for(const [key,value] of [['Length',mm(out.length)],['Delay',ps(out.delay)],['Vias',out.vias]]) {
      const el=element('div',null,key);el.append(element('strong',null,value));metrics.append(el);
    }
    const rows=box();
    const mate=out.group.find(g=>g.name===pairName(name)&&g.delay!=null);
    if(mate&&out.delay!=null) target.append(link('Pair skew '+ps(Math.abs(out.delay-mate.delay))+' · '+mate.name,()=>{settings.page='Skew';render(out);}));
    target.append(metrics,note(mm(out.planar)+' planar + '+mm(out.vertical)+' vertical'+(out.assumed?' · Assumed drill span':'')),
      map.el,profile(sections,stack,map,zoom,()=>paint()),
      row(link('Fit route',()=>{paint();focus(boardBounds([{features},{features:mateFeatures||[]}]));}),link(out.gaps.length+' reference gaps',()=>{settings.page='Risks';render(out);})),
      note('Assumes solid references. Sampled gaps do not adjust Z₀.'),
      title('ROUTE SECTIONS'),rows);
    if(out.mate) target.insertBefore(note('Inferred mate '+out.mate+'. Differential values require equal-width parallel runs within 1 mm.'),map.el);
    list(rows,sections,s=>{
      const item=result(label(stack,s),sectionInfo(s),()=>zoom(s),map.color(s));
      if(s.method==='formula') item.append(element('span','signal-fallback','Formula fallback · '+s.fallbackReason));
      return item;
    });
  }
  if(initial?.edit) edit();else load();
}
