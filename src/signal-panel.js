import {element,note,row,button,choice,field,number,result,list,toggle} from './controls.js';
import {signalStack,pairName,channelKey} from './signal-stack.js';
import {stroke,flash,circle,boardBounds} from './model.js';

const trace='#70e7cd',alert='#ff956f',other='#a9bbff';
const mm=v=>v.toFixed(3)+' mm';
const ps=v=>v==null?'—':v.toFixed(1)+' ps';
const link=(text,fn)=>button(text,fn,'link-button');
const title=text=>element('h3','section-title',text);
const box=()=>element('div','tool-list');
const ink=s=>s.w?stroke([s.a,s.b],s.w):flash(...s.a,circle(.4));
const label=(stack,s)=>stack[s.i].name+(s.w?'':' → '+stack[s.to].name);
const impedance=s=>s.z?s.z.toFixed(1)+' Ω':'—';

function editStack(panel,settings,defaults,back) {
  const draft=structuredClone(settings.stack);
  const inputs=[];
  function input(layer,key,caption,scale=1) {
    const control=number(+(layer[key]*scale).toFixed(6),key==='dk'?1:.001);
    control.max=key==='dk'?100:100000;
    control.required=true;
    inputs.push({control,layer,key,scale});
    const source=layer.edited?.[key]?'Edited':layer.imported[key]?'Imported':'Assumed';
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
  panel.replaceChildren(title('SIGNAL STACKUP'),note('Top to bottom. Each dielectric separates the two adjacent copper layers. Edits apply to this board step until it changes.'));
  for(const [i,l] of draft.entries()) {
    const card=element('div','tool-detail');
    card.append(element('strong',null,l.name),input(l,'thickness','Copper (µm)',1000));
    if(l.gap) card.append(row(input(l,'gap','Gap (µm)',1000),input(l,'dk','Dk')));
    panel.append(card);
  }
  panel.append(row(button('Apply',save,'primary'),link('Cancel',back),link('Reset',()=>{settings.stack=defaults();back();})));
}

function profile(sections,stack,show,restore) {
  const el=element('div','signal-profile'),canvas=element('canvas'),hint=note('');
  const values=sections.filter(s=>s.z).map(s=>s.z);
  if(!values.length) return note('Impedance unavailable for this geometry.');
  const low=Math.floor(values.reduce((a,b)=>Math.min(a,b))/10)*10-5;
  const high=Math.ceil(values.reduce((a,b)=>Math.max(a,b))/10)*10+5;
  const length=sections.reduce((n,s)=>n+s.length,0);
  const y=z=>9+61*(high-z)/(high-low);
  canvas.width=480;canvas.height=186;
  const c=canvas.getContext('2d');
  c.scale(2,2);c.font='10px monospace';
  let x=0;
  const spans=sections.map(s=>{
    const left=x;
    x+=s.length/length*200;
    return {left,right:x,s};
  });
  function draw(active) {
    c.clearRect(0,0,240,93);
    c.lineWidth=1;
    for(const z of [low,high]) {
      c.fillStyle='#bbb';c.fillText(z+'Ω',0,y(z)+3);
      c.fillStyle='#4d4b48';c.fillRect(35,y(z),200,1);
    }
    c.fillStyle='#bbb';c.fillText('0',35,86);c.textAlign='right';c.fillText(mm(length),235,86);c.textAlign='left';
    let prev;
    c.beginPath();
    for(const {s,left,right} of spans) {
      if(s===active||!s.w) {
        c.fillStyle=s===active?'#ffffff25':'#e2a46788';
        c.fillRect(left+35,9,Math.max(1,right-left),61);
      }
      if(s.z) {
        if(prev) c.lineTo(left+35,y(s.z));else c.moveTo(left+35,y(s.z));
        c.lineTo(right+35,y(s.z));
      }
      prev=s.z;
    }
    c.strokeStyle=trace;c.lineWidth=1.8;c.stroke();
    hint.textContent=active?label(stack,active)+' · '+mm(active.length)+' · '+impedance(active):'Estimated single-ended Z₀ along the route';
  }
  const at=e=>spans.find(r=>r.right>=e.offsetX*240/canvas.clientWidth-35)?.s;
  canvas.onpointermove=e=>{const s=at(e);draw(s);if(s) show(s,false);else restore();};
  canvas.onpointerleave=()=>{draw();restore();};
  canvas.onclick=e=>{const s=at(e);if(s) show(s,true);};
  draw();el.append(canvas,hint);return el;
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
    const assumed=stack.some(l=>['thickness',...(l.gap?['gap','dk']:[])].some(k=>!l.imported[k]&&!l.edited?.[k]));
    const target=element('div','tool-body');
    const tabs=row(...['Route','Skew','Risks'].map(tab=>{
      const b=button(tab,()=>{settings.page=tab;render(out);},'secondary');
      b.setAttribute('aria-pressed',String(page===tab));return b;
    }));
    tabs.classList.add('signal-tabs');
    panel.replaceChildren(result(name,'Change signal ›',()=>picker(false),trace),
      row(element('span',null,assumed?'Assumed stack values':'Signal model'),link('Edit stackup',edit)),tabs,target);
    const sections=out.sections||[],features=sections.map(ink);
    if(out.assumed&&page!=='Route') target.append(note('Unspecified drill spans assumed through.'));
    function paint(extra=[]) {
      if(features.length) highlight([[trace,features,extra.length?.5:1],...extra],.74);
      else clearOverlay();
    }
    function zoom(s,fit=true) {
      const marks=[ink(s)],groups=[[alert,marks]];
      if(s.neighbor) groups.push([other,[ink(s.neighbor)]]);
      paint(groups);
      if(fit) focus(boardBounds([{features:marks}]),2);
    }
    paint();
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
        return result(g.name+(mate?' ↔ '+mate.name:''),g.error||mm(g.length)+' · '+ps(g.delay)+delta+pair,()=>{
          settings.page='Route';select(g.name,true);
        },g.error?alert:g.name===name?trace:null);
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
      profile(sections,stack,zoom,()=>paint()),
      row(link('Fit route',()=>{paint();focus(boardBounds([{features}]));}),link(out.gaps.length+' reference gaps',()=>{settings.page='Risks';render(out);})),
      note('Nominal estimates assume solid adjacent reference planes. Gaps, pads and coupling are excluded from the electrical model.'),
      title('ROUTE SECTIONS'),rows);
    list(rows,sections,s=>result(label(stack,s),mm(s.length)+(s.w?' · '+mm(s.w)+' wide · '+impedance(s):' · Via'),()=>zoom(s),s.w?trace:alert));
  }
  if(initial?.edit) edit();else load();
}
