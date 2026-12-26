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
  if(!measured) {el.append(note('Impedance needs a trace and an adjacent copper reference.'));return {el,value,color,diff,scale,summary};}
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
  return {el,value,color,diff,scale,summary};
}

// Use the same distance axis for the trace, layer transitions and pointer.
export function sectionAt(ends,x) {
  if(!Number.isFinite(x)||x<0||x>ends.at(-1)||!ends.length) return -1;
  let lo=0,hi=ends.length-1;
  while(lo<hi) {
    const mid=(lo+hi)>>1;
    if(ends[mid]<x) lo=mid+1;else hi=mid;
  }
  return lo;
}

export function profile(sections,stack,map,preview,pin) {
  const el=element('section','signal-profile'),canvas=element('canvas');
  const hint=note(''),heading=element('strong',null,map.diff?'Differential Zdiff':'Single-ended Z₀');
  // Keep the profile controls in view when stepping through a long route.
  const previous=button('‹',()=>pin(active-1,true,false),'signal-step');
  const next=button('›',()=>pin(active+1,true,false),'signal-step');
  previous.title='Previous section';next.title='Next section';
  previous.setAttribute('aria-label',previous.title);next.setAttribute('aria-label',next.title);
  const position=element('span',null,sections.length+' sections');
  const header=row(heading,row(previous,position,next));
  el.append(header,canvas,hint);
  const {min,max,range}=map.summary,{target,bounds}=map.scale;
  const low=Math.max(0,Math.floor(Math.min(min-4,bounds[1]-2)/5)*5);
  const high=Math.ceil(Math.max(max+4,bounds[2]+2)/5)*5;
  let length=0;
  const ends=sections.map(s=>length+=s.length);
  const fallback=s=>!map.diff&&s.method==='formula';
  if(sections.some(fallback)) el.append(element('span','signal-fallback','Amber line above plot · Formula fallback'));
  const c=canvas.getContext('2d');
  let active=-1,width,height;
  const left=40,right=4,top=11;
  const x=d=>left+(width-left-right)*d/length;
  const y=z=>top+(height-43)*(high-z)/(high-low);
  function draw() {
    previous.disabled=active<=0;next.disabled=active>=sections.length-1;
    position.textContent=active<0?sections.length+' sections':(active+1)+' / '+sections.length;
    if(!width||!height) return;
    c.clearRect(0,0,width,height);
    c.font='11px monospace';c.textAlign='right';c.textBaseline='middle';
    c.fillStyle='#70e7af15';c.fillRect(left,y(bounds[2]),x(length)-left,y(bounds[1])-y(bounds[2]));
    for(const z of [low,high,target]) {
      const goal=z===target;
      if(!goal&&Math.abs(y(z)-y(target))<13) continue;
      c.fillStyle=goal?'#70e7af':'#bcbab5';
      c.fillText(compact(z)+'Ω',left-7,y(z),left-8);
      c.fillStyle=goal?'#70e7af99':'#494844';
      const step=goal?7:width;
      for(let p=left;p<x(length);p+=step) c.fillRect(p,y(z),goal?4:x(length)-left,1);
    }
    const n=Math.max(1,Math.floor((width-left-right)/95));
    for(let j=0;j<=n;j++) {
      const d=j*length/n;
      c.fillStyle='#bcbab5';c.textAlign=j===n?'right':j?'center':'left';
      c.fillText(compact(d)+(j===n?' mm':''),x(d),height-8);
      if(j&&j<n){c.fillStyle='#ffffff0e';c.fillRect(x(d),top,1,height-43);}
    }
    let prev,layerStart=left;
    for(const [i,s] of sections.entries()) {
      const a=x(ends[i]-s.length),b=x(ends[i]),w=Math.max(1,b-a),z=map.value(s);
      if(i===active||!z) {
        c.fillStyle=i===active?'#ffffff30':'#a7a7b621';c.fillRect(a,top,w,height-43);
      }
      if(fallback(s)) {c.fillStyle='#f4cc83';c.fillRect(a,2,w,3);}
      if(z) {
        c.strokeStyle=map.color(s);c.lineWidth=2.5;c.beginPath();
        c.moveTo(a,y(prev||z));c.lineTo(a,y(z));c.lineTo(b,y(z));c.stroke();
      }
      if(!s.w||s.i!==sections[i+1]?.i||!sections[i+1]?.w) {
        c.fillStyle=s.w?'#383734':'#707076';c.fillRect(layerStart,height-29,Math.max(1,b-layerStart-1),12);
        if(s.w&&b-layerStart>23) {
          c.fillStyle='#dedcd8';c.textAlign='center';
          const name=stack[s.i].name;
          c.fillText(c.measureText(name).width+8<b-layerStart?name:'L'+(s.i+1),(layerStart+b)/2,height-23);
        }
        layerStart=b;
      }
      prev=z;
    }
    const s=sections[active];
    if(s) {
      const mid=x(ends[active]-s.length/2);
      c.fillStyle='#fff';c.fillRect(mid,top,1,height-29);
      if(map.value(s)){c.beginPath();c.arc(mid,y(map.value(s)),4,0,2*Math.PI);c.fill();}
    }
    hint.textContent=s?'#'+(active+1)+' · '+stack[s.i].name+' · '+(s.w?ohms(map.value(s)):'Via')+
      ' · '+s.length.toFixed(3)+' mm'+(s.w?' · '+compact(s.w*1000)+' µm wide':'')+(fallback(s)?' · Formula fallback':''):
      'Hover to preview, click to inspect.'+(map.diff?' Grey outside paired runs.':' Grey for vias or missing data.');
  }
  const resize=new ResizeObserver(()=>{
    width=canvas.clientWidth;height=canvas.clientHeight;
    const ratio=Math.min(devicePixelRatio||1,2);
    canvas.width=Math.round(width*ratio);canvas.height=Math.round(height*ratio);
    c.setTransform(ratio,0,0,ratio,0,0);draw();
  });
  resize.observe(canvas);
  const at=e=>sectionAt(ends,(e.offsetX-left)*length/(width-left-right));
  canvas.onpointermove=e=>preview(at(e));
  canvas.onpointerleave=()=>preview(-1);
  canvas.onclick=e=>{const i=at(e);if(i>=0) pin(i);};
  canvas.setAttribute('aria-label',heading.textContent+' '+range+'. Select sections from the route list.');
  return {el,show(i){if(active!==i){active=i;draw();}},dispose:()=>resize.disconnect()};
}
