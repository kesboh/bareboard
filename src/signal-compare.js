import {element,note,row,button,choice,field,number,result,list} from './controls.js';
import {pairName} from './signal-stack.js';
import {boardBounds,stroke} from './model.js';
import {ink} from './signal-route.js';
import {nearest,distance} from './measure.js';

const trace='#70e7cd',alert='#ff956f',other='#a9bbff';
const mm=v=>v.toFixed(3)+' mm';
const ps=v=>v==null?'—':v.toFixed(1)+' ps';
const link=(text,fn)=>button(text,fn,'link-button');

export function skewView({target,out,settings,editGroup,inspect,redraw,highlight,focus,viewer}) {
  const valid=out.group.filter(g=>Number.isFinite(g.delay));
  const ref=valid.find(g=>g.name===settings.reference)||valid.find(g=>g.name===settings.name)||valid[0];
  if(ref) settings.reference=ref.name;
  const delays=valid.map(g=>g.delay);
  const spread=valid.length>1?ps(Math.max(...delays)-Math.min(...delays)):'—';
  const group=new Map(valid.map(g=>[g.name,g]));
  const pairs=[];
  for(const g of valid) {
    const mate=group.get(pairName(g.name));
    if(mate&&g.name<mate.name) pairs.push((g.delay+mate.delay)/2);
  }
  const stats=element('div','signal-summary');
  stats.append(row(element('strong','signal-range',spread),link('Edit group',editGroup)),
    note('Delay spread · '+valid.length+' of '+out.group.length+' channels resolved'));
  if(pairs.length>1) stats.append(note('Pair-to-pair spread '+ps(Math.max(...pairs)-Math.min(...pairs))+' by mean delay'));
  target.append(stats);
  if(ref) {
    const reference=choice(valid.map(g=>g.name),ref.name,n=>{settings.reference=n;redraw();});
    const order=choice([['delay','Delay'],['net','Net name'],['delta','Largest |Δ|']],settings.order||'delay',n=>{settings.order=n;redraw();});
    target.append(row(field('Timing reference',reference),field('Sort by',order)));
  }
  const ordered=out.group.slice();
  const delta=g=>g.delay-ref.delay;
  if(settings.order==='net') ordered.sort((a,b)=>a.name.localeCompare(b.name,undefined,{numeric:true}));
  else ordered.sort((a,b)=>{
    if(a.delay==null||b.delay==null) return Number(a.delay==null)-Number(b.delay==null);
    return settings.order==='delta'?Math.abs(delta(b))-Math.abs(delta(a)):a.delay-b.delay;
  });
  const extent=Math.max(.001,...valid.map(g=>Math.abs(delta(g))));
  const rows=element('div','tool-list');
  const lines=valid.filter(g=>g.path).map(g=>({
    g,color:g===ref?'#fff':delta(g)<0?other:delta(g)>0?trace:'#bcbab5',
    feature:stroke(g.path,.00001,{minPixels:3})
  }));
  const bounds=boardBounds([{features:lines.map(l=>l.feature)}]);
  function paint(active) {
    if(!lines.length) return;
    const groups=[],front=[];
    for(const {g,color,feature} of lines) {
      if(g===ref||g===active) front.push([color,[feature]]);
      else groups.push([color,[feature],active ? .12 : 1]);
    }
    highlight(groups.concat(front),.74);
  }
  function fit() {if(lines.length) focus(bounds,2,true);}
  paint();
  if(ref) {
    const key=row(element('span',null,'← Earlier'),element('span',null,'Δ from reference'),element('span',null,'Later →'));
    key.firstChild.style.color=other;key.lastChild.style.color=trace;
    if(!lines.length) target.append(note('Group too large for board preview. Timing includes all resolved channels.'));
    else target.append(note('White marks the reference. Hover to isolate a channel or click to inspect its route.'));
    target.append(key);
  }
  target.append(rows);
  list(rows,ordered,g=>{
    const go=()=>inspect(g.name,true);
    if(g.delay==null) return result(g.name,g.error||'Delay unavailable',go,alert);
    const mate=group.get(pairName(g.name)),d=delta(g);
    const item=button('',go,'tool-result signal-channel');
    item.onpointerenter=item.onfocus=()=>paint(g);
    item.onpointerleave=item.onblur=()=>paint();
    const value=g===ref?'Reference':(d>0?'+':'')+ps(d);
    const bar=element('span','signal-delta'),fill=element('span');
    fill.style.width=Math.abs(d)*50/extent+'%';
    fill.style.left=50+Math.min(0,d)*50/extent+'%';
    fill.style.background=d<0?other:trace;bar.append(fill);
    item.classList.toggle('is-current',settings.name===g.name);
    item.append(row(element('strong',null,g.name),element('b',null,value)),bar,
      element('small',null,ps(g.delay)+' · '+mm(g.length)));
    if(mate) item.append(element('small',null,'↔ '+mate.name+' · '+ps(Math.abs(g.delay-mate.delay))+' pair skew'));
    if(g.fallback) item.append(element('span','signal-fallback','Formula fallback'));
    return item;
  });
  // The comparison can show hidden or inner copper. Pick the displayed
  // centrelines first, independently of physical layer visibility.
  function clicked(p) {
    const point=viewer.world(...p);
    let best=5/viewer.view.s,match;
    for(const {g} of lines) for(let i=1;i<g.path.length;i++) {
      const d=distance(point,nearest(point,g.path[i-1],g.path[i]));
      if(d<best) {best=d;match=g;}
    }
    if(match) inspect(match.name);
    return !!match;
  }
  return {fit,escape:fit,clicked,canFit:!!lines.length};
}

export function riskView({target,out,settings,highlight,focus,fit,analyse,redraw}) {
  const {gaps}=out;
  const hits=out.hits.map(h=>{
    const {a,b,w}=h.neighbor;
    return {...h,neighbor:{w,a:nearest(h.a,a,b),b:nearest(h.b,a,b)}};
  });
  const parallel=settings.risk!=='gaps';
  const modes=element('div','segmented signal-modes');
  for(const [key,label] of [['runs','Parallel runs · '+(out.unavailable||!settings.limit?'—':hits.length)],['gaps','Ref. gaps · '+gaps.length]]) {
    const b=button(label,()=>{settings.risk=key;redraw();fit();});
    b.setAttribute('aria-pressed',String(parallel===(key==='runs')));modes.append(b);
  }
  target.append(modes);
  const rows=element('div','tool-list');
  const findings=parallel?hits:gaps;
  const base=out.sections.map(ink);
  let selected,pinned;
  const overview=[[trace,base]];
  if(findings.length) {
    overview.push([alert,findings.map(ink)]);
    if(parallel) overview.push([other,hits.map(h=>ink(h.neighbor))]);
  }
  function paint(item) {
    if(!item) return highlight(overview,.74);
    const groups=[[trace,base,.45],[alert,[ink(item)]]];
    if(item.neighbor) groups.push([other,[ink(item.neighbor)]]);
    highlight(groups,.74);
  }
  function reset() {
    selected?.setAttribute('aria-pressed','false');selected=pinned=null;paint();fit();
  }
  paint();
  if(parallel) {
    const gap=number(settings.limit);gap.max=10;gap.required=true;
    const form=element('form'),check=button('Check',null,'secondary');check.type='submit';
    form.append(row(field('Max clearance (mm)',gap),check));
    form.onsubmit=e=>{e.preventDefault();settings.limit=gap.valueAsNumber;analyse();};
    target.append(form,note('Longest overlap per neighbour within 5°. Longer runs and smaller gaps increase coupling. Inferred mates may be intentional.'));
  } else target.append(note('Orange marks missing copper samples on adjacent layers. Coverage cannot confirm a ground return. Gaps do not adjust impedance.'));
  if(parallel&&hits.length) {
    const key=row(element('span',null,'● Overlap'),element('span',null,'● Neighbour'));
    key.firstChild.style.color=alert;key.lastChild.style.color=other;target.append(key);
  }
  target.append(rows);
  list(rows,findings,h=>{
    const name=parallel?h.name+(h.name===out.mate?' · likely mate':''):settings.stack[h.ref].name;
    const text=parallel?mm(h.length)+' overlap · '+mm(h.gap)+' gap':mm(h.length)+' missing under '+settings.stack[h.i].name;
    const item=result(name,text,()=>{
      if(selected===item) return reset();
      selected?.setAttribute('aria-pressed','false');
      selected=item;pinned=h;item.setAttribute('aria-pressed','true');paint(h);
      const features=[ink(h)];
      if(h.neighbor) features.push(ink(h.neighbor));
      focus(boardBounds([{features}]),2);
    },parallel?other:alert);
    item.onpointerenter=()=>paint(h);
    item.onpointerleave=()=>paint(pinned);
    return item;
  },parallel?(out.unavailable?'WebAssembly unavailable. Parallel screening skipped.':settings.limit?'No matching parallel runs.':'Screening disabled.'):
    settings.stack.length>1?'No sampled gaps.':'No adjacent copper layer.');
  return {fit:reset,escape:reset};
}
