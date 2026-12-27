import {compareCopperLayers} from './model.js';

export const signalLayers=layers=>layers.filter(l=>l.kind==='Copper'&&l.context!=='MISC').sort(compareCopperLayers);

// Limit the route's warning to inputs used by its traces and via spans.
// The full stack and the provenance of every value remain in Model inputs.
export function usedStackInputs(stack,sections) {
  const used=stack.map(()=>({}));
  function gap(i) {
    if(i>=0&&i+1<stack.length) used[i].gap=used[i].dk=true;
  }
  for(const {i,to,w,method,refs,pairRefs} of sections) {
    if(w) {
      used[i].thickness=true;
      for(const r of [refs,pairRefs,pairRefs?.mate].filter(Boolean)) {
        if(r.status==='missing') {gap(i-1);gap(i);continue;}
        const above=r.above??0,below=r.below??stack.length-1;
        for(let j=above;j<below;j++) gap(j);
        for(let j=above+1;j<below;j++) used[j].thickness=true;
        if(r.status==='one-sided'&&method==='field') {
          const face=r.above==null?above:below;
          used[face].thickness=true;
          if(stack[face].cover) used[face].cover=used[face].maskDk=true;
        }
      }
      if(!refs) {gap(i-1);gap(i);}
      if(stack[i].cover&&method==='field') used[i].cover=used[i].maskDk=true;
    } else {
      const first=Math.min(i,to),last=Math.max(i,to);
      for(let j=first;j<last;j++) {
        used[j].thickness=used[j+1].thickness=true;
        gap(j);
      }
    }
  }
  return used;
}

// Each gap belongs to the foil above it. Preserve known dimensions when
// estimating missing gaps. Never shift rows across a missing copper layer.
export function signalStack(layers,stackup) {
  const copper=signalLayers(layers),rows=stackup?.rows||[];
  const foils=rows.filter(r=>/^copper$/i.test(r.kind));
  const aligned=foils.length===copper.length&&copper.every((l,i)=>!l.manualAssignment&&!foils[i].group&&
    (l.format==='Gerber'||foils[i].name.toLowerCase()===l.name.toLowerCase()));
  const dielectric=r=>/^(diel|core|prepreg|coverlay)/i.test(r.kind);
  const legacy=aligned&&!rows.some(dielectric);
  const count=copper.length;
  const positive=v=>Number.isFinite(+v)&&+v>0?+v:0;
  const stack=copper.map((l,i)=>{
    const foil=aligned?foils[i]:null;
    const between=foil&&i+1<count?rows.slice(rows.indexOf(foil)+1,rows.indexOf(foils[i+1])):[];
    const plies=between.length&&between.every(dielectric);
    const complete=plies&&between.every(r=>positive(r.thickness));
    const below=legacy&&i+1<count?positive(foil.gapBelow):0;
    const gap=complete?between.reduce((s,r)=>s+Number(r.thickness),0):below;
    const dk=complete&&between.every(r=>positive(r.dk)>=1)?gap/between.reduce((s,r)=>s+r.thickness/r.dk,0):
      plies&&between.length===1?positive(between[0].dk):legacy?positive(foil.dk):0;
    const thickness=positive(foil?.thickness);
    const outer=i===0||i===count-1;
    const face=outer&&aligned?(i===0?rows.slice(0,rows.indexOf(foil)).reverse():rows.slice(rows.indexOf(foil)+1)):[];
    const mask=face.find(r=>/^solder[ _-]?mask$/i.test(r.kind));
    const cover=positive(mask?.thickness),maskDk=positive(mask?.dk);
    const origin=between.length>1?'Combined':'Imported';
    const source={thickness:thickness?'Imported':'Assumed',
      gap:below?'Below foil':complete?origin:'Estimated',dk:dk>=1?origin:'Assumed'};
    if(outer) {
      source.cover=cover?'Imported':'Omitted';
      source.maskDk=maskDk>=1?'Imported':'Assumed';
    }
    return {name:l.name,...(outer?{cover,maskDk:maskDk>=1?maskDk:3.5}:{}),thickness:thickness||.035,gap,dk:dk>=1?dk:4.2,
      reference:count===1?-1:i===count-1?i-1:i+1,source,
      imported:{cover:!!cover,maskDk:maskDk>=1,gap:!!gap,dk:dk>=1,thickness:!!thickness}};
  });
  const missing=stack.slice(0,-1).filter(l=>!l.gap);
  const remaining=(positive(stackup?.thickness)||1.6)-stack.reduce((v,l)=>v+l.thickness+l.gap,0);
  for(const l of missing) l.gap=remaining>0?remaining/missing.length:.1;
  return stack;
}

// First-order, single-ended Z0 and ps/mm. The inner-layer model assumes
// centred stripline between adjacent reference foils. Outer layers use a
// quasi-static microstrip expression with an effective-width correction.
export function transmission(stack,i,w) {
  const {thickness:t,reference}=stack[i];
  if(reference<0) return {};
  const inner=i>0&&i<stack.length-1;
  const gap=stack[Math.min(i,reference)];
  let er=gap.dk,z;
  if(inner) {
    const a=stack[i-1],b=stack[i],spacing=a.gap+b.gap+t;
    er=(a.gap+b.gap)/(a.gap/a.dk+b.gap/b.dk);
    z=60/Math.sqrt(er)*Math.log(1.9*spacing/(.8*w+t));
  } else {
    const h=gap.gap;
    const u=(w+t/Math.PI*Math.log(1+4*Math.E*h/t))/h;
    er=(er+1)/2+(er-1)/2*(1/Math.sqrt(1+12/u)+(u<1?.04*(1-u)**2:0));
    z=u<=1?60/Math.sqrt(er)*Math.log(8/u+u/4):
      120*Math.PI/(Math.sqrt(er)*(u+1.393+.667*Math.log(u+1.444)));
  }
  return {z:z>0?z:undefined,ps:Math.sqrt(er)/.299792458};
}

export function viaDelay(stack,from,to) {
  let length=0,delay=0;
  for(let i=Math.min(from,to);i<Math.max(from,to);i++) {
    const d=stack[i].gap+(stack[i].thickness+stack[i+1].thickness)/2;
    length+=d;delay+=d*Math.sqrt(stack[i].dk)/.299792458;
  }
  return {length,delay};
}

// Restrict suggestions to an unambiguous polarity token or trailing +/-.
export function pairName(name) {
  const match=/([_./-]|D|TX|RX|CLK)([PN])(?=\d*$)|([+-])$/i.exec(name);
  if(!match) return;
  const other={P:'N',N:'P',n:'p',p:'n','+':'-','-':'+'};
  const i=match.index+(match[1]?.length||0);
  return name.slice(0,i)+other[name[i]]+name.slice(i+1);
}

export function channelKey(name) {
  return name.replace(/([_./-]|D|TX|RX|CLK)[PN](?=\d*$)|[+-]$/i,'$1±').replace(/\d+(?=\]?(_?±)?$)/,'#');
}

// A manual choice replaces both ends of any previous override. Keep the old
// map intact until the worker finishes, so Cancel leaves the inspector intact.
export function setPartner(previous,name,mate) {
  const next=new Map(previous);
  for(const n of [name,mate]) {
    next.delete(next.get(n));
    next.delete(n);
  }
  if(mate&&mate!==name) {
    next.set(name,mate);
    next.set(mate,name);
  }
  return next;
}
