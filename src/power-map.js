// Each sample contains x, y, side, layer, Jx and Jy (sheet), magnitude,
// bulk density, voltage drop and loss per unit area. Vias are separate.
const colors=['#416edf','#4c9bfa','#4ccbeb','#51dfbf','#91e595','#e2e477','#ffc35c','#ff914e','#ff634d','#f64058'];
export const maps=[
  ['flow','Current flow','A/mm',6,1],
  ['density','Current density','A/mm²',7,1],
  ['drop','Voltage drop','mV',8,1000],
  ['loss','Power dissipation','mW/mm²',9,1000],
  ['heat','Temperature rise','°C',null,1]
];
export const fmt=n=>Number(n.toPrecision(4)).toString();
export const voltageAt=(reference,drop)=>reference-Math.sign(reference)*drop;

export function powerMap(out,mode,layer) {
  const {field:f,temperatures}=out;
  const [,,unit,column,scale]=maps.find(m=>m[0]===mode);
  const indices=[],bands=colors.map(()=>[]);
  const value=j=>column===null?temperatures[j/10]:f[j+column]*scale;
  // Local potential and temperature often have a large common offset.
  // Use a linear scale over their actual range to preserve the gradient.
  const linear=mode==='drop'||mode==='heat';
  let min=linear?Infinity:0,max=0;
  for(let j=0;j<f.length;j+=10) {
    if(layer>=0&&layer!==f[j+3]) continue;
    indices.push(j);
    min=Math.min(min,value(j));max=Math.max(max,value(j));
  }
  const vias=out.vias.filter(v=>layer<0||v.from<=layer&&layer<=v.to);
  const viaValue=v=>mode==='density'?Math.abs(v.amps)/v.area:
    mode==='loss'?v.loss*1000/(Math.PI*v.diameter**2/4):mode==='heat'?v.rise:
    mode==='flow'?Math.abs(v.amps)/(Math.PI*v.diameter):v.drop*1000;
  // A barrel can span several layer pairs at the same position. Hit-test
  // the strongest visible segment first and paint it last.
  vias.sort((a,b)=>viaValue(b)-viaValue(a));
  for(const v of vias) {
    min=Math.min(min,viaValue(v));max=Math.max(max,viaValue(v));
  }
  if(min>=max) min=0;
  // Square-root bands keep low-current branches legible alongside necks.
  function band(v) {
    const t=Math.max(0,v-min)/(max-min||1);
    return Math.min(colors.length-1,Math.floor(colors.length*(linear?t:Math.sqrt(t))));
  }
  const mid=linear?(max+min)/2:max/4;
  for(const j of indices) bands[band(value(j))].push(j);
  function paint(v) {
    const {ctx,view,dpr,width,height}=v;
    const s=view.s,dir=view.flip?-1:1;
    ctx.save();ctx.setTransform(dpr,0,0,dpr,0,0);
    const ox=width/2-view.x*s*dir,oy=height/2+view.y*s;
    const arrows=new Map();
    for(const [k,ids] of bands.entries()) {
      ctx.fillStyle=colors[k];
      for(const j of ids) {
        const x=ox+f[j]*s*dir,y=oy-f[j+1]*s,w=f[j+2]*s;
        if(x+w<0||x-w>width||y+w<0||y-w>height) continue;
        const r=Math.max(.6,w/2+.3/dpr);
        ctx.fillRect(x-r,y-r,2*r,2*r);
        if(mode==='flow'&&f[j+6]>max*.002) arrows.set(Math.floor(x/32)+65536*Math.floor(y/32),j);
      }
    }
    ctx.strokeStyle='#172331';ctx.lineWidth=1.8;ctx.lineCap='round';
    for(const j of arrows.values()) {
      const x=ox+f[j]*s*dir,y=oy-f[j+1]*s,dx=f[j+4]/f[j+6]*dir,dy=-f[j+5]/f[j+6];
      ctx.beginPath();ctx.moveTo(x-6*dx,y-6*dy);ctx.lineTo(x+6*dx,y+6*dy);
      ctx.lineTo(x+dx-4*dy,y+dy+4*dx);ctx.moveTo(x+6*dx,y+6*dy);ctx.lineTo(x+dx+4*dy,y+dy-4*dx);
      ctx.stroke();
    }
    for(let i=vias.length-1;i>=0;i--) {
      const via=vias[i];
      const [x,y]=v.screen(via.x,via.y);
      ctx.fillStyle=colors[band(viaValue(via))];
      ctx.beginPath();ctx.arc(x,y,Math.max(3,via.diameter*s/2),0,2*Math.PI);ctx.fill();ctx.stroke();
    }
    ctx.restore();
  }
  function tooltip(x,y,s) {
    for(const v of vias) if(Math.hypot(x-v.x,y-v.y)<=Math.max(3/s,v.diameter/2)) {
      const a=v.amps>=0?v.from:v.to,b=v.amps>=0?v.to:v.from;
      return {title:'L'+(a+1)+' → L'+(b+1)+' · '+voltageAt(out.reference,v.drop).toFixed(5)+' V',detail:fmt(Math.abs(v.amps)*1000)+' mA · '+fmt(v.loss*1000)+' mW · '+fmt(Math.abs(v.amps)/v.area)+' A/mm²'};
    }
    let hit;
    for(const j of indices) if(Math.max(Math.abs(f[j]-x),Math.abs(f[j+1]-y))<=f[j+2]/2&&
      (hit==null||value(j)>value(hit))) hit=j;
    if(hit==null) return;
    const d=f[hit+8];
    return {title:out.layers[f[hit+3]].name+' · '+voltageAt(out.reference,d).toFixed(5)+' V',
      detail:fmt(value(hit))+' '+unit+(mode==='drop'?' drop':' · '+fmt(d*1000)+' mV drop')};
  }
  return {paint,tooltip,colors,unit,min,mid,max,empty:!indices.length&&!vias.length};
}
