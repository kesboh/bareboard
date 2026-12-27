import {element,note,button} from './controls.js';

const palette=['#659dff','#5ad7ff','#70e7af','#ffc86a','#ff826c'];
const neutral='#a7a7b6',missingColor='#ed94ff';
export const ohms=z=>Number.isFinite(z)?z.toFixed(1)+' Ω':'—';

// Keep the same colours for the same impedance when switching nets.
export function impedanceScale(diff) {
  const bounds=diff?[80,90,110,120]:[40,45,55,60];
  function color(z) {
    if(!Number.isFinite(z)) return neutral;
    return palette[z<bounds[0]?0:z<bounds[1]?1:z<=bounds[2]?2:z<=bounds[3]?3:4];
  }
  return {color,bounds};
}

// Vias and unmatched sections in differential mode have no impedance.
export function impedanceRange(sections,value) {
  let min=Infinity,max=-Infinity;
  for(const s of sections) {
    const z=value(s);
    if(!Number.isFinite(z)) continue;
    min=Math.min(min,z);max=Math.max(max,z);
  }
  if(!Number.isFinite(min)) return;
  return ohms(min)===ohms(max)?ohms(min):min.toFixed(1)+'–'+ohms(max);
}

// Changing the impedance display never starts another analysis job.
export function impedanceMap(sections,settings,redraw,matePath) {
  const paired=!!matePath;
  const diff=paired&&!!settings.differential;
  const scale=impedanceScale(diff);
  const value=s=>diff?s.pair?.differential:s.z;
  const refs=s=>diff?s.pair&&s.pairRefs:s.refs;
  const missing=s=>refs(s)?.status==='missing';
  const partial=s=>refs(s)?.partial;
  const isolated=s=>diff&&s.pair?.uncoupled;
  const color=s=>missing(s)?missingColor:scale.color(value(s));
  const range=impedanceRange(sections,s=>missing(s)?undefined:value(s));
  const nominal=!range&&impedanceRange(sections,value);

  const el=element('div','signal-scale');
  if(paired) {
    const modes=element('div','segmented signal-modes');
    for(const [mode,text] of [[false,'Single-ended'],[true,'Differential']]) {
      const b=button(text,()=>{if(mode!==diff){settings.differential=mode;redraw();}});
      b.setAttribute('aria-pressed',String(mode===diff));modes.append(b);
    }
    el.append(modes);
  }
  el.append(element('strong','signal-range',range||(nominal?'Nominal '+nominal:'Unavailable')));
  if(range) {
    const bar=element('div','signal-bar'),ticks=element('div','signal-ticks');
    for(const c of palette) {
      const band=element('span');
      band.style.background=c;
      bar.append(band);
    }
    for(const b of scale.bounds) ticks.append(element('span',null,b));
    el.append(bar,ticks);
  }
  // Conditions can overlap. Count the selected conductor once per key.
  function key(label,kind,test,ink,show=false) {
    const mm=sections.reduce((sum,s)=>sum+(s.w&&test(s)?s.length:0),0);
    if(!show&&!mm) return;
    const entry=element('div','signal-reference');
    const sample=element('span',kind?'signal-sample '+kind:'signal-sample');
    if(ink) sample.style.background=ink;
    entry.title='Lengths follow the selected net. Partial reference and uncoupled estimates can overlap.';
    entry.append(sample,element('span',null,label));
    if(mm) entry.append(element('span',null,(mm<.01?'<0.01':mm.toFixed(2))+' mm'));
    el.append(entry);
  }
  key('Partial reference','partial',partial);
  key('Uncoupled estimate','isolated',isolated);
  if(diff) {
    const unmatched=matePath.reduce((sum,s)=>sum+(s.w?Math.hypot(s.b[0]-s.a[0],s.b[1]-s.a[1]):0),0)
      -sections.reduce((sum,s)=>sum+(s.pair?s.length:0),0);
    key('Unsupported geometry','',s=>!s.pair,neutral,unmatched>.001);
  }
  key(range?'No reference · excluded':'No reliable reference','',missing,missingColor);
  if(nominal) el.append(note('Nominal values assume solid adjacent planes.'));
  if(!range&&!nominal) el.append(note(diff?'No supported parallel sections.':'Impedance needs a trace and at least two copper layers.'));
  return {el,value,color,diff,refs,partial,isolated};
}
