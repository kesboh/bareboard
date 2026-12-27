import {element,note,row,button,choice,field,result,list} from './controls.js';
import {boardBounds,stroke} from './model.js';
import {nearest,distance} from './measure.js';
import {netDim} from './inspection.js';

const trace='#70e7cd',alert='#ff956f',other='#a9bbff';
const mm=v=>v.toFixed(3)+' mm';
const ps=v=>v==null?'—':v.toFixed(1)+' ps';
const link=(text,fn)=>button(text,fn,'link-button');

export function skewView({target,out,settings,editGroup,clearGroup,toggleGroupNet,inspect,redraw,highlight,focus,viewer}) {
  const valid=out.group.filter(g=>Number.isFinite(g.delay));
  const ref=valid.find(g=>g.name===settings.reference)||valid.find(g=>g.name===settings.name)||valid[0];
  if(ref) settings.reference=ref.name;
  const delays=valid.map(g=>g.delay);
  const spread=valid.length>1?ps(Math.max(...delays)-Math.min(...delays)):'—';
  const group=new Map(valid.map(g=>[g.name,g]));
  const pairs=[];
  for(const g of valid) {
    const mate=group.get(g.mate);
    if(mate&&g.name<mate.name) pairs.push((g.delay+mate.delay)/2);
  }
  const stats=element('div','signal-summary');
  const count=out.group.length;
  const clear=link('Clear group',clearGroup);
  clear.disabled=!count;
  if(count) stats.append(row(element('strong','signal-range',spread),note('Delay spread')));
  stats.append(note(count?valid.length+' of '+count+(count===1?' channel':' channels')+' resolved':'No nets selected.'));
  if(pairs.length>1) stats.append(note('Pair-to-pair spread '+ps(Math.max(...pairs)-Math.min(...pairs))+' by mean delay'));
  if(valid.some(g=>g.nominal)) stats.append(note('Nominal timing assumes solid planes where no reliable reference was found.'));
  stats.append(row(link('Edit group',editGroup),clear));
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
    highlight(groups.concat(front),netDim);
  }
  function fit() {if(lines.length) focus(bounds,2,true);}
  paint();
  const hint=note(count?'Click a trace to add or remove its net. Click a row to inspect impedance.':'Click a trace to start a group.');
  hint.setAttribute('role','status');
  target.append(hint);
  if(ref) {
    const key=row(element('span',null,'← Earlier'),element('span',null,'Reference'),element('span',null,'Later →'));
    key.firstChild.style.color=other;key.lastChild.style.color=trace;
    if(!lines.length) target.append(note('Group too large for board preview. Timing includes all resolved channels.'));
    target.append(key);
  }
  if(count) {
    const rows=element('div','tool-list');
    target.append(rows);
    list(rows,ordered,channelRow);
  }
  function channelRow(g) {
    const go=()=>inspect(g.name);
    if(g.delay==null) return result(g.name,g.error||'Delay unavailable',go,alert);
    const mate=group.get(g.mate),d=delta(g);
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
    if(g.nominal) item.append(element('small',null,'Includes nominal timing'));
    if(g.fallback) item.append(element('span','signal-fallback','Formula fallback'));
    return item;
  }
  // The comparison can show hidden or inner copper over a plane or empty space.
  function channelAt(p) {
    const point=viewer.world(...p);
    let best=5/viewer.view.s,match;
    for(const {g} of lines) for(let i=1;i<g.path.length;i++) {
      const d=distance(point,nearest(point,g.path[i-1],g.path[i]));
      if(d<best) {best=d;match=g;}
    }
    return match?.name;
  }
  function netAt(hit,p) {
    const net=hit?.info?.net;
    const direct=net&&(hit.f.type==='stroke'||hit.f.type==='flash');
    return direct?net:channelAt(p)??net;
  }
  function pick(hit,p) {
    const error=toggleGroupNet(netAt(hit,p));
    if(error) hint.textContent=error;
  }
  function tooltip(hit,p) {
    const name=netAt(hit,p);
    if(!settings.available.has(name)) return;
    const channel=group.get(name);
    const action=settings.group.includes(name)?'Remove from group':'Add to group';
    return {title:name,detail:channel?ps(channel.delay)+' · '+action:action};
  }
  return {fit,pick,tooltip,picking:true,canFit:!!lines.length};
}
