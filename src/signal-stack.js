import {compareCopperLayers} from './model.js';

export const signalLayers=layers=>layers.filter(l=>l.kind==='Copper'&&l.context!=='MISC').sort(compareCopperLayers);

// Each gap belongs to the foil above it. Only trust exported distances if
// the physical sequence agrees with the viewer's assigned copper order.
export function signalStack(layers,stackup) {
  const copper=signalLayers(layers),rows=stackup?.rows||[];
  const foils=rows.filter(r=>/^copper$/i.test(r.kind));
  const aligned=foils.length===copper.length&&copper.every((l,i)=>!l.manualAssignment&&!foils[i].group&&
    (l.format==='Gerber'||foils[i].name.toLowerCase()===l.name.toLowerCase()));
  const count=copper.length;
  const assumedGap=Math.max(.05,((stackup?.thickness||1.6)-count*.035)/Math.max(1,count-1));
  return copper.map((l,i)=>{
    const foil=aligned?foils[i]:null;
    const between=foil&&i+1<count?rows.slice(rows.indexOf(foil)+1,rows.indexOf(foils[i+1])):[];
    const known=between.length&&between.every(r=>/^diel/i.test(r.kind)&&r.thickness>0);
    const gap=known?between.reduce((s,r)=>s+Number(r.thickness),0):assumedGap;
    const dk=known&&between.every(r=>r.dk>=1)?gap/between.reduce((s,r)=>s+r.thickness/r.dk,0):null;
    const thickness=foil?.thickness>0?+foil.thickness:foil?.copperWeight>0?foil.copperWeight*.0348:.035;
    return {name:l.name,thickness,
      gap:i+1<count?gap:0,dk:dk||4.2,reference:count===1?-1:i===count-1?i-1:i+1,
      imported:{gap:!!known,dk:!!dk,thickness:foil?.thickness>0}};
  });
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
