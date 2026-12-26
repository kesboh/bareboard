import {element,note,row,button,field,number} from './controls.js';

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

// Weight by measured distance. Vias, unsupported sections and unpaired
// portions of a differential path have no impedance to compare.
export function impedanceSummary(sections,value,scale) {
  let measured=0,outside=0,min=Infinity,max=-Infinity,worst=-1;
  const [,low,high]=scale.bounds;
  sections.forEach((s,i)=>{
    const z=value(s);
    if(!Number.isFinite(z)) return;
    measured+=s.length;
    if(z<low||z>high) {
      outside+=s.length;
      if(worst<0||Math.abs(z-scale.target)>Math.abs(value(sections[worst])-scale.target)) worst=i;
    }
    min=Math.min(min,z);max=Math.max(max,z);
  });
  const range=!measured?'Unavailable':ohms(min)===ohms(max)?ohms(min):min.toFixed(1)+'–'+ohms(max);
  return {measured,outside,min,max,worst,range};
}

// Changing the impedance display never starts another analysis job.
export function impedanceMap(sections,settings,redraw,locate) {
  const paired=sections.some(s=>s.pair);
  const diff=paired&&!!settings.differential;
  const key=diff?'pairTarget':'target';
  settings[key]??=diff?100:50;
  settings.tolerance??=10;
  const scale=impedanceScale(settings[key],settings.tolerance);
  const value=s=>diff?s.pair?.differential:s.z;
  const color=s=>scale.color(value(s));
  const summary=impedanceSummary(sections,value,scale);
  const el=element('div','signal-scale');
  if(paired) {
    const modes=element('div','segmented signal-modes');
    for(const [mode,text] of [[false,'Single-ended'],[true,'Differential']]) {
      const b=button(text,()=>{if(mode!==diff){settings.differential=mode;redraw();}});
      b.setAttribute('aria-pressed',String(mode===diff));modes.append(b);
    }
    el.append(modes);
  }
  const {measured,outside,worst,range}=summary;
  const limits=element('details','signal-limits');
  const target=number(scale.target,1),tolerance=number(settings.tolerance,1);
  target.max=1000;tolerance.max=49;target.required=tolerance.required=true;
  const form=element('form');
  const apply=button('Set',null,'secondary');apply.type='submit';
  form.append(row(field('Target (Ω)',target),field('± %',tolerance),apply));
  form.onsubmit=e=>{
    e.preventDefault();settings[key]=target.valueAsNumber;settings.tolerance=tolerance.valueAsNumber;redraw();
  };
  limits.append(element('summary',null,'Target '+compact(scale.target)+' Ω ±'+settings.tolerance+'%'),form);
  const head=row(element('strong','signal-range',range),limits);
  head.classList.add('signal-range-row');el.append(head);
  if(!measured) {el.append(note('Impedance needs a trace and an adjacent copper reference.'));return {el,value,color,diff};}
  const bar=element('div','signal-bar'),ticks=element('div','signal-ticks');
  for(const [i,c] of palette.entries()) {
    const band=element('span');
    band.style.background=c;
    band.title=['Very low','Low','Within tolerance','High','Very high'][i];
    bar.append(band);
  }
  for(const b of scale.bounds) ticks.append(element('span',null,compact(b)));
  const lengthLabel=n=>n<.01?'<0.01':compact(n);
  const total=lengthLabel(measured)+' mm'+(diff?' paired':'');
  const reportText=!outside?total+' within tolerance':outside===measured?total+' outside tolerance':
    lengthLabel(outside)+' of '+total+' outside tolerance';
  const status=element('span',null,reportText);
  const report=row(status);report.classList.add('signal-report');
  if(worst>=0) report.append(button('Show worst',()=>locate(worst),'link-button'));
  el.append(bar,ticks,report);
  return {el,value,color,diff};
}
