import {circle, flash, label, rectangle, region, sheet, stroke} from './model.js';

const W=74, H=49;
const rounded=(left,bottom,right,top,r)=>[
  [left+r,bottom],[right-r,bottom],[right,bottom+r,right-r,bottom+r,false],
  [right,top-r],[right-r,top,right-r,top-r,false],[left+r,top],
  [left,top-r,left+r,top-r,false],[left,bottom+r],[left+r,bottom,left+r,bottom+r,false]
];
const ring=(x,y,r)=>[[x+r,y],[x+r,y,x,y,false]];
const box=(x,y,w,h)=>[[x,y],[x+w,y],[x+w,y+h],[x,y+h],[x,y]];
const pad=(x,y,w,h,net,component,pin)=>flash(x,y,h?rectangle(w,h,0,.14):circle(w),{net,component,pin});
const line=(points,w=.15,extra={})=>stroke(points,w,extra);
const tracks=[], back=[], silk=[], holes=[], parts=[], mask=[], bottomMask=[], paste=[];
const edge=rounded(0,0,W,H,3);
const mounts=[[4.5,4.5],[69.5,4.5],[4.5,44.5],[69.5,44.5]];

function via(x,y,net,large=false) {
  const w=large?1.1:.59, d=large?.53:.28;
  tracks.push(flash(x,y,circle(w,d),{net}));
  back.push(flash(x,y,circle(w,d),{net}));
  holes.push(flash(x,y,circle(d),{net,tool:large?'T02':'T01',plating:'Plated'}));
}
for(const [x,y] of mounts) {
  tracks.push(flash(x,y,circle(5.15,3.2),{net:'GND'}));
  back.push(flash(x,y,circle(5.15,3.2),{net:'GND'}));
  holes.push(flash(x,y,circle(3.2),{tool:'T03',plating:'Non-plated'}));
  silk.push(line(ring(x,y,2.8),.12));
}
function text(x,y,s,h=.79,options={}) { silk.push(label(x,y,s,h,options)); }
function outline(x,y,w,h,ref,tx=x,ty=y+h+.6) {
  silk.push(line(box(x,y,w,h),.15,{component:ref}));
  text(tx,ty,ref,.74,{component:ref});
}
function route(points,net,w=.22,target=tracks) {
  target.push(line(points,w,{net}));
}
function passive(x,y,ref,vertical=false,net='GND') {
  const a=vertical?90:0, dx=vertical?0:.71, dy=vertical?.71:0;
  tracks.push(...[-1,1].map((v,i)=>flash(x+v*dx,y+v*dy,rectangle(.72,.91,0,.09),{angle:a,net:i?net:'3V3',component:ref,pin:String(i+1)})));
  if(vertical) outline(x-.66,y-1.32,1.32,2.64,ref,x+.89,y-.29);
  else outline(x-1.32,y-.68,2.64,1.36,ref,x-1.01,y+.94);
}
function header(x,y,cols,rows,ref,dir=1) {
  const pitch=2.54;
  const left=dir===1?x-1.32:x-(cols-1)*pitch-1.32;
  outline(left,y-(rows-1)*pitch-1.28,(cols-1)*pitch+2.64,(rows-1)*pitch+2.56,ref,left,y+1.8);
  for(let j=0;j<rows;j++) for(let i=0;i<cols;i++) {
    const px=x+dir*i*pitch, py=y-j*pitch, n=j*cols+i+1, net=n%7===0?'GND':n%7===1?'3V3':'GPIO_'+String(n).padStart(2,'0');
    const ap=n===1?rectangle(1.78,1.78,1,.1):circle(1.82,1);
    tracks.push(flash(px,py,ap,{net,component:ref,pin:String(n)}));
    back.push(flash(px,py,ap,{net,component:ref,pin:String(n)}));
    holes.push(flash(px,py,circle(1),{net,tool:'T04',component:ref,pin:String(n),plating:'Plated'}));
    if(rows===2 && cols>=8 && j===0 && i%2===0 && (py<40||px<27||px>53)) text(px-.55,y+3.05,String(n).padStart(2,'0'),.59);
  }
}
header(13.5,43.1,19,2,'J1');
header(13.5,8.5,19,2,'J2');
header(5.15,33.8,1,8,'J3');
header(68.85,33.5,1,8,'J4');
outline(31,18,12,12,'U1',32,30.75);
silk.push(line(rounded(33,20,41,28,.55),.16),flash(32.13,28.9,circle(.42)));
text(34.2,25.15,'ATLAS',.94);text(33.6,23.15,'MCU / 01',.66);
parts.push(flash(37,24,rectangle(8.4,8.4),{component:'U1'}));
for(let i=0;i<12;i++) {
  const offset=(i-5.5)*.8;
  const x=37+offset,y=24+offset;
  const n=i+1;
  for(const [px,py,angle,pin] of [[x,30.85,90,n],[43.87,y,0,12+n],[x,17.15,90,24+n],[30.13,y,0,36+n]]) {
    const net=pin%9===0?'GND':pin%11===0?'3V3':'GPIO_'+String(pin).padStart(2,'0');
    tracks.push(flash(px,py,rectangle(1.28,.43,0,.1),{angle,net,component:'U1',pin:String(pin)}));
  }
  const topX=13.5+(i+3)*2.54, botX=13.5+(i+3)*2.54;
  const lift=32.5+(i<6?i:11-i)*.67, drop=15.4-(i<6?i:11-i)*.64;
  const dx=(topX-x), swing=Math.sign(dx)*Math.min(Math.abs(dx),2.6);
  route([[x,31.33],[x,lift],[x+swing,lift+Math.abs(swing)],[topX,lift+Math.abs(swing)],[topX,40.56]],'GPIO_'+String(n).padStart(2,'0'),.18);
  const botSwing=Math.sign(botX-x)*Math.min(Math.abs(botX-x),2.1);
  route([[x,16.65],[x,drop],[x+botSwing,drop-Math.abs(botSwing)],[botX,drop-Math.abs(botSwing)],[botX,8.5]],'GPIO_'+String(n+24).padStart(2,'0'),.18);
  const lx=27.4-i*.62, rx=46.3+i*.67;
  route([[29.5,y],[lx,y],[lx-.65,y-.65],[lx-.65,y-1.6]],'GPIO_'+String(n+36).padStart(2,'0'),.17);
  route([[44.5,y],[rx,y],[rx+.68,y+.68],[rx+.68,y+1.55]],'GPIO_'+String(n+12).padStart(2,'0'),.17);
  via(lx-.65,y-1.6,'GPIO_'+String(n+36).padStart(2,'0'));
  via(rx+.68,y+1.55,'GPIO_'+String(n+12).padStart(2,'0'));
  route([[lx-.65,y-1.6],[lx-2,y-3.2],[12.2+i*.36,y-3.2],[9.8+i*.23,20+i*.84]],'GPIO_'+String(n+36).padStart(2,'0'),.21,back);
  route([[rx+.68,y+1.55],[rx+2,y+3.2],[62.7-i*.31,y+3.2],[65,20+i*.84]],'GPIO_'+String(n+12).padStart(2,'0'),.21,back);
}
for(let i=0;i<7;i++) {
  const x=10.1+(i%3)*3.16, y=15+Math.floor(i/3)*4.35;
  passive(x,y,'R'+(i+1),i%2===0,'GPIO_'+(i+1));
  const xf=54.8+(i%3)*3.4;
  passive(xf,15+Math.floor(i/3)*4.27,'C'+(i+1),i%2!==0,'GND');
  via(x+1.42,y-1.56,'GND'); via(xf+1.62,y-1.55,'GND');
}
for(let i=0;i<8;i++) {
  const x=13.8+i*2.18;
  via(x,37.05,'GND'); via(43.2+i*2.43,11.65,'GND');
  route([[x,37.05],[x,38.1],[x+.7,38.8],[x+.7,40.56]],'GND',.17);
}
outline(11.2,26.45,12.2,7.4,'U2',11.2,34.55);
silk.push(line(rounded(13,28.2,21.6,32.25,.55),.14));
text(14.07,29.85,'POWER',.79);
for(let i=0;i<6;i++) {
  const x=12.3+i*2.02;
  tracks.push(pad(x,26.5,1.04,1.48,'VCC','U2',String(i+1)),pad(x,33.77,1.04,1.48,'3V3','U2',String(i+7)));
  route([[x,25.72],[x,24.3],[x+.9,23.4],[x+.9,22.8]],'VCC',.27);
  via(x+.9,22.8,'VCC');
}
outline(54,26.5,9.8,6.2,'U3',54,33.45);
text(56,28.8,'FLASH',.77);
for(let i=0;i<5;i++) {
  const x=55+i*1.95;
  tracks.push(pad(x,26.55,.97,1.32,'SPI','U3',String(i+1)),pad(x,32.66,.97,1.32,'SPI','U3',String(i+6)));
  route([[x,33.2],[x,34.7],[x-.64,35.34],[x-.64,36.4]],'SPI',.22);
  via(x-.64,36.4,'SPI');
}
for(let i=0;i<4;i++) {
  const y=22.2+i*2.52;
  route([[5.15,y],[7.8,y],[8.8,y+1],[11.8,y+1],[12.95,y+2.15]],i%2?'VCC':'GND',.33);
  route([[68.85,y],[66.1,y],[64.5,y-1.6],[62.1,y-1.6]],'GPIO_'+(22+i),.27);
}
for(let i=0;i<7;i++) {
  const x=19.5+i*5.8;
  via(x,3.15,'GND');
  route([[x,3.15],[x+.8,3.95],[x+.8,5.96]],'GND',.2,back);
}
for(const [x,y,ref] of [[27,34.6,'TP1'],[46.1,36.5,'TP2'],[26,13.15,'TP3'],[49.3,14.2,'TP4']]) {
  tracks.push(pad(x,y,1.56,0,'GND',ref,'1'));
  silk.push(line(ring(x,y,1.08),.11));
  text(x+.95,y+.8,ref,.62);
}
text(7.5,46.35,'ATLAS / REV C',1.26);
text(55.72,46.47,'DEV MODULE',.77);
text(27,1.97,'BAREBOARD  /  ATLAS CONTROLLER',.7);
text(63.7,12.85,'01',.86);
silk.push(line([[7.8,44.52],[9.2,44.52],[9.2,45.77]],.16),line([[65.6,45.45],[65.6,44.46],[64.7,44.46]],.15));
for(let i=0;i<5;i++) {
  const y=12+i*1.38;
  back.push(line([[7.8,y],[14.1,y],[18+i*.68,y+3.3],[48-i*.9,y+3.3],[56.9,y+1],[65.5,y+1]],.19,{net:'GND'}));
}
// A small DC example with two supply pins and parallel copper on both faces.
const supply='+5V';
tracks.push({...pad(32,46.3,1.3,1.6,supply,'VR1','3'),part:'5V LDO',pinName:'VOUT'},
  pad(48,46.3,1,1.4,supply,'U4','1'),pad(49.8,46.3,1,1.4,supply,'U4','2'));
route([[32,46.3],[49.8,46.3]],supply,.32);
for(const x of [34,46]) via(x,46.3,supply);
back.push(region([box(33.5,45.65,13,1.3)],{net:supply}));
text(28.3,46,'VR1',.72);text(51,46,'U4',.72);
for(const f of tracks) {
  if(f.type!=='flash'||!f.component&&!mounts.some(([x,y])=>x===f.x&&y===f.y)) continue;
  const {x,y,angle,ap,net,component,pin}=f;
  const opening={...ap,w:ap.w+.17,h:ap.h+.17,hole:0};
  mask.push(flash(x,y,opening,{angle,net,component,pin}));
  if(ap.hole) bottomMask.push(flash(x,y,opening,{angle,net,component,pin}));
  else if(ap.shape==='rect') paste.push(flash(x,y,{...ap,w:ap.w*.86,h:ap.h*.86},{angle,net,component,pin}));
}

export const demo={
  name:'Atlas Controller',format:'Gerber',demo:true,initial:'PCB',warnings:[],
  backdrop:region([edge]),
  boards:[{name:'PCB',layers:[
    sheet('Top Copper','Copper','Top',tracks,'Gerber',{source:'atlas-F_Cu.gbr'}),
    sheet('Bottom Copper','Copper','Bottom',back,'Gerber',{source:'atlas-B_Cu.gbr'}),
    sheet('Top Solder Mask','Solder mask','Top',mask,'Gerber',{source:'atlas-F_Mask.gbr'}),
    sheet('Bottom Solder Mask','Solder mask','Bottom',bottomMask,'Gerber',{source:'atlas-B_Mask.gbr'}),
    sheet('Top Solder Paste','Paste','Top',paste,'Gerber',{source:'atlas-F_Paste.gbr'}),
    sheet('Top Silkscreen','Silkscreen','Top',silk,'Gerber',{source:'atlas-F_Silkscreen.gbr'}),
    sheet('Drill Holes','Drill','',holes,'Excellon',{source:'atlas-PTH.drl',span:'Through'}),
    sheet('Board Outline','Outline','',[line(edge,.095)],'Gerber',{source:'atlas-Edge_Cuts.gbr'}),
  ]}]
};
