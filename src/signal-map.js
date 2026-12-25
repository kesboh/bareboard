import {element,note,row,button,choice,field,number} from './controls.js';

const palette=['#659dff','#5ad7ff','#70e7af','#ffc86a','#ff826c'];
const neutral='#a7a7b6';
const compact=n=>String(+n.toFixed(2));
export const ohms=z=>Number.isFinite(z)?z.toFixed(1)+' Ω':'—';

export function impedanceScale(target,tolerance) {
  const delta=target*tolerance/100;
  const bounds=[-2,-1,1,2].map(x=>target+x*delta);
  function color(z) {
    if(!Number.isFinite(z)) return neutral;
    return palette[z<bounds[0]?0:z<bounds[1]?1:z<=bounds[2]?2:z<=bounds[3]?3:4];
  }
  return {color,bounds,target};
}

// A single scale drives the board overlay, graph and list. Changing
// display settings never starts a new analysis job.
export function impedanceMap(sections,settings,redraw) {
  const paired=sections.some(s=>s.pair);
  const diff=paired&&settings.differential;
  const key=diff?'pairTarget':'target';
  settings[key]??=diff?100:50;
  settings.tolerance??=10;
  const scale=impedanceScale(settings[key],settings.tolerance);
  const value=s=>diff?s.pair?.differential:s.z;
  const color=s=>scale.color(value(s));
  const el=element('div','signal-scale');
  if(paired) el.append(field('Impedance map',choice([['single','Single-ended Z₀'],['pair','Differential Zdiff']],
    diff?'pair':'single',v=>{settings.differential=v==='pair';redraw();})));
  const bar=element('div','signal-bar'),ticks=element('div','signal-ticks');
  for(const c of palette) {
    const band=element('span');
    band.style.background=c;bar.append(band);
  }
  for(const b of scale.bounds) ticks.append(element('span',null,compact(b)));
  const details=element('details','signal-limits');
  details.append(element('summary',null,'Target '+compact(scale.target)+' Ω ±'+settings.tolerance+'%'));
  const target=number(scale.target,1),tolerance=number(settings.tolerance,1);
  target.max=1000;tolerance.max=49;target.required=tolerance.required=true;
  details.append(row(field('Target (Ω)',target),field('± %',tolerance),button('Set',()=>{
    if(!target.reportValidity()||!tolerance.reportValidity()) return;
    settings[key]=target.valueAsNumber;settings.tolerance=tolerance.valueAsNumber;redraw();
  })));
  el.append(details,bar,ticks,note('Low → high (Ω) · Grey '+(diff?'outside paired runs':'for vias or missing data')));
  return {el,value,color,diff,scale};
}

export function profile(sections,stack,map,show,restore) {
  const el=element('div','signal-profile'),canvas=element('canvas'),hint=note('');
  const values=sections.map(map.value).filter(Number.isFinite);
  if(!values.length) return note('Impedance unavailable for this geometry.');
  const min=values.reduce((a,b)=>Math.min(a,b)),max=values.reduce((a,b)=>Math.max(a,b));
  const low=Math.max(0,Math.floor(min/5)*5-5);
  const high=Math.ceil(max/5)*5+5;
  const length=sections.reduce((n,s)=>n+s.length,0);
  const y=z=>9+61*(high-z)/(high-low);
  canvas.width=480;canvas.height=186;
  const c=canvas.getContext('2d');
  c.scale(2,2);c.font='10px monospace';
  let x=0;
  const spans=sections.map(s=>{
    const left=x;
    x+=s.length/length*200;
    return {left,right:x,s,fallback:!map.diff&&s.method==='formula'};
  });
  function draw(active) {
    c.clearRect(0,0,240,93);
    for(const z of [low,high]) {
      c.fillStyle='#bbb';c.fillText(z+'Ω',0,y(z)+3);
      c.fillStyle='#4d4b48';c.fillRect(35,y(z),200,1);
    }
    if(map.scale.target>low&&map.scale.target<high) {
      c.fillStyle='#70e7af88';
      for(let p=35;p<235;p+=6) c.fillRect(p,y(map.scale.target),3,1);
    }
    c.fillStyle='#bbb';c.fillText('0',35,86);c.textAlign='right';c.fillText(length.toFixed(3)+' mm',235,86);c.textAlign='left';
    let prev;
    for(const {s,left,right,fallback} of spans) {
      const z=map.value(s);
      if(fallback) {
        c.fillStyle='#f4cc83';
        c.fillRect(left+35,2,Math.max(1,right-left),3);
      }
      if(s===active||!z) {
        c.fillStyle=s===active?'#ffffff30':'#a7a7b644';
        c.fillRect(left+35,9,Math.max(1,right-left),61);
      }
      if(z) {
        c.beginPath();
        c.moveTo(left+35,y(prev||z));c.lineTo(left+35,y(z));c.lineTo(right+35,y(z));
        c.strokeStyle=map.color(s);c.lineWidth=2;c.stroke();
      }
      prev=z;
    }
    hint.textContent=active?stack[active.i].name+' · '+active.length.toFixed(3)+' mm · '+ohms(map.value(active))+
      (!map.diff&&active.method==='formula'?' · Formula fallback':''):
      (map.diff?'Differential':'Single-ended')+' · '+ohms(min)+(ohms(min)===ohms(max)?'':' to '+ohms(max));
  }
  const at=e=>spans.find(r=>r.right>=e.offsetX*240/canvas.clientWidth-35)?.s;
  canvas.onpointermove=e=>{const s=at(e);draw(s);if(s) show(s,false);else restore();};
  canvas.onpointerleave=()=>{draw();restore();};
  canvas.onclick=e=>{const s=at(e);if(s) show(s,true);};
  draw();el.append(canvas,hint);
  if(spans.some(r=>r.fallback)) el.append(element('span','signal-fallback','Amber line above plot · Formula fallback'));
  return el;
}
