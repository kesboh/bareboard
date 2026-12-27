import {element} from './controls.js';
import {holeDimensions,holeType,placedFlash} from './board-details.js';

// Use the picked feature's own dimensions, including repeated or scaled placements.
export function featureTooltip({f,layer,parents,info},length,apertureSize) {
  if(!f) return {title:'Copper plane',detail:layer.name};
  const {component,pin,net}=info;
  const ref=component&&pin!=null?component+'.'+pin:component;
  const heading=[net,ref].filter(Boolean).join(' · ')||f.text;
  const flash=f.type==='flash'&&placedFlash(f,parents);
  const ap=flash?.aperture;
  const scale=flash?flash.scale:parents.reduce((s,g)=>s*Math.abs(g.scale??1),1);
  let type,size;
  if(layer.kind==='Drill') {
    type=holeType(f,layer);
    const {finished,nominal,tool}=holeDimensions(f,layer,scale);
    if(finished||nominal||tool) size=length(finished||nominal||tool);
  } else if(flash) {
    type=f.microvia?'Microvia':f.via?'Via':layer.kind==='Copper'?'Pad':'Flash';
    if(ap?.w>0&&(ap.shape==='circle'||ap.h>0)) size=apertureSize(ap,scale);
  } else if(f.type==='stroke') {
    type=layer.kind==='Copper'?'Trace':'Stroke';
    if(f.w) size=length(f.w*scale)+' wide';
  } else type=f.type==='text'?'Text':'Filled region';
  return {title:heading||type,detail:[heading&&type,layer.name,size].filter(Boolean).join(' · ')};
}

export function boardTooltip(canvas,lookup) {
  const tip=element('div','board-tooltip'),title=element('strong'),detail=element('span');
  tip.setAttribute('role','tooltip');
  tip.hidden=true;
  tip.append(title,detail);
  canvas.after(tip);
  let timer,anchor;
  function hide() {
    clearTimeout(timer);
    anchor=null;
    tip.hidden=true;
  }
  function show([x,y]) {
    const text=lookup([x,y]);
    if(!text) return;
    title.textContent=text.title;
    detail.textContent=text.detail;
    tip.hidden=false;
    // Flip near an edge, but keep long labels inside narrow viewports.
    function place(at,size,limit) {
      const start=at+16+size<=limit-5?at+16:at-12-size;
      return Math.max(5,Math.min(start,limit-size-5));
    }
    tip.style.left=place(x,tip.offsetWidth,canvas.clientWidth)+'px';
    tip.style.top=place(y,tip.offsetHeight,canvas.clientHeight)+'px';
  }
  // Defer all hit testing until the pointer rests. Ignore small hand movements.
  function move(p) {
    if(anchor&&Math.hypot(p[0]-anchor[0],p[1]-anchor[1])<2) return;
    hide();
    anchor=p;
    timer=setTimeout(()=>show(p),320);
  }
  for(const event of ['pointerleave','pointerdown','pointercancel','wheel']) canvas.addEventListener(event,hide);
  for(const event of ['keydown','blur','resize','dragenter']) window.addEventListener(event,hide);
  return {move,hide};
}
