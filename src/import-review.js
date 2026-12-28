import {button,choice,element,field,note,result,row} from './controls.js';
import {items} from './inspection.js';
import {drillReachesCopper} from './board-details.js';

// Compare centres, not pad extents. Allow for coordinate rounding between
// Gerber and drill exports. Non-plated mechanical holes often have no pad.
export function registration(layers) {
  const copper=layers.filter(l=>l.kind==='Copper'&&l.context!=='MISC');
  const drills=layers.filter(l=>l.kind==='Drill'&&l.context!=='MISC');
  const matches=new Map();
  if(!copper.length||!drills.length) return matches;
  const cell=x=>Math.floor(x/.005);
  const grid=new Map();
  for(const layer of drills) {
    const count={matched:0,total:0};
    const span=new Set(copper.filter(l=>drillReachesCopper(layer,l,copper)));
    for(const r of items(layer)) {
      if(r.clear||r.f.type!=='flash'||r.info.plating==='Non-plated') continue;
      const [x,y]=r.centre,k=cell(x)+','+cell(y);
      if(!grid.has(k)) grid.set(k,[]);
      grid.get(k).push({x,y,span,count});
      count.total++;
    }
    if(count.total) matches.set(layer,count);
  }
  if(grid.size) for(const layer of copper) for(const r of items(layer)) {
    if(r.clear||r.f.type!=='flash') continue;
    const [x,y]=r.centre,i=cell(x),j=cell(y);
    for(let a=i-1;a<=i+1;a++) for(let b=j-1;b<=j+1;b++) {
      for(const h of grid.get(a+','+b)||[]) {
        if(!h.matched&&h.span.has(layer)&&Math.hypot(h.x-x,h.y-y)<=.005) {
          h.matched=true;h.count.matched++;
        }
      }
    }
  }
  return matches;
}

export function importReview({state,profile,classification,hasAssignmentIssue,editLayerAssignment,openDialog,reload}) {
  const {layers,board,step}=state;
  const content=[],warnings=board.warnings||[];
  const copper=layers.filter(l=>l.kind==='Copper'&&l.context!=='MISC').length;
  const expected=step.stackup?.copperCount;
  content.push(element('h3',null,'Analysis coverage'));
  if(!copper||expected>copper) content.push(note(copper+' copper layers assigned'+(expected?' of '+expected:'')+'. Connectivity and electrical models need the copper stack.'));
  if(!profile) content.push(note('No closed outline. Edge distances and some negative planes are unavailable.'));
  if(!layers.some(l=>l.kind==='Drill'&&l.context!=='MISC')) content.push(note('No drill layer. Hole measurements and plated connections are unavailable.'));
  if(content.length===1) content.push(note('Closed outline, '+copper+' copper layers and drill artwork present.'));
  if(warnings.length) {
    const messages=element('ul');
    messages.append(...warnings.map(w=>element('li',null,w)));
    const disclosure=element('details','inspection-disclosure');
    disclosure.append(element('summary',null,'Import messages ('+warnings.length+')'),messages);
    disclosure.open=warnings.length<=5;
    content.push(disclosure);
  }
  const formats=layers.filter(l=>l.drillFormat);
  if(formats.length) {
    content.push(element('h3',null,'Excellon coordinates'));
    const aligned=registration(layers);
    const editors=[];
    for(const l of formats) {
      const {units,format,zero,override}=l.drillFormat;
      const counts=aligned.get(l);
      const details=element('details','inspection-disclosure');
      const summary=element('summary',null,l.name+' · '+units+' · '+format+' · '+(zero==='L'?'leading':'trailing')+' zeros omitted');
      details.append(summary);
      const unit=choice([['','Automatic'],['in','Inches'],['mm','Millimetres']],override.units);
      const digits=element('input');
      digits.placeholder='Auto ('+format+')';digits.value=override.format||'';
      digits.pattern='[1-9]:[0-9]';digits.title='Integer and fractional digits, e.g. 2:4';
      const zeros=choice([['','Automatic'],['L','Leading (TZ)'],['T','Trailing (LZ)']],override.zero);
      details.append(row(field('Units',unit),field('Digits',digits),field('Zeros omitted',zeros)));
      editors.push({unit,digits,zeros,entryIndex:l.entryIndex,details});
      content.push(details);
      if(counts) content.push(note(counts.matched+' / '+counts.total+' hole centres match pad centres within 0.005 mm. Excludes known non-plated holes.'));
    }
    content.push(note('Changing coordinates reopens this file set and clears measurements and analysis settings.'));
    content.push(button('Reimport drills',()=>{
      const overrides=new Map();
      for(const {unit,digits,zeros,entryIndex,details} of editors) {
        if(!digits.validity.valid) {details.open=true;digits.reportValidity();return;}
        overrides.set(entryIndex,{units:unit.value,format:digits.value,zero:zeros.value});
      }
      reload(overrides);
    },'primary'));
  }
  content.push(element('h3',null,'Layer assignments'));
  const list=element('div','tool-list');
  for(const l of [...layers].sort((a,b)=>Number(hasAssignmentIssue(b))-Number(hasAssignmentIssue(a)))) {
    if(l.kind==='Netlist') continue;
    list.append(result(l.name,[hasAssignmentIssue(l)?'Review':'',classification(l),l.manualAssignment?'Manual':l.assignmentSource].filter(Boolean).join(' · '),
      ()=>editLayerAssignment({dataset:{layer:l.index}})));
  }
  content.push(list);
  openDialog('Review import','layers',content);
}
