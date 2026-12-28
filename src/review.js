import {pickFolder,element,note,row,button,choice,field,number,list,result} from './controls.js';
import {align,matchLayers,pairLayer,revisionLayers,layerNotes,changeLabel} from './revisions.js';
import {layerThickness,profileRegion} from './materials.js';
import {compareCopperLayers} from './model.js';
import {coordinate,dimension,unitScale} from './units.js';

const blank={kind:'Other',features:[],name:'Missing'};
const pairName=([a,b])=>(a?.name||'Missing A')+' ↔ '+(b?.name||'Missing B');

export function revisionPanel({body,state,viewer,run,revision,highlight,clearOverlay,focus,showToast}) {
  const controls=element('div','revision-controls');
  let timer,updateOffsets,updateResults;
  const stop=()=>{clearInterval(timer);timer=null;};
  function release() {
    stop();clearOverlay();updateResults=null;
    revision.output?.bitmaps?.forEach(b=>b.close());revision.output=null;
  }
  function load(files) {
    if(!files.length) return;
    stop();clearOverlay();
    run('import',{files},board=>{
      revision.board=board;revision.step=board.initial;setup();
    },'worker-source');
  }
  const files=element('input'),folder=element('input');
  for(const input of [files,folder]) {
    input.type='file';input.multiple=true;input.hidden=true;
  }
  files.onchange=()=>{load([...files.files]);files.value='';};
  body.append(note('A · '+state.board.name+' / '+state.step.name),
    row(button('Open revision B',()=>files.click(),'primary'),button('Folder',()=>pickFolder(folder,load,showToast,'revision'))),
    files,folder,controls);

  function setup() {
    release();
    const board=revision.board,step=board.boards.find(s=>s.name===revision.step);
    const left=revisionLayers(state.layers),right=revisionLayers(step.layers);
    let pairs=matchLayers(left,right);
    const profileA=viewer.profile,profileB=board.backdrop||profileRegion(step.layers);
    const angle=choice([['auto','Auto'],[0,'0°'],[90,'90°'],[180,'180°'],[270,'270°']]);
    let {shift,source,rotation}=align(left,right,profileA,profileB,'auto');
    const output=element('div','revision-output');
    const method=choice([['geometry','Geometric'],['raster','Quick raster']]);
    const offset=note(''),axes=[number(0,null),number(0,null)];
    function invalidate() {release();output.replaceChildren();}
    // Store the translation in mm. Switching units never rounds it back
    // through the input field or invalidates an existing comparison.
    updateOffsets=()=>{
      offset.textContent=source+' · '+rotation+'° · B offset in '+state.units;
      axes.forEach((e,i)=>{if(Number.isFinite(shift[i])) e.value=+coordinate(shift[i],state.units,6);});
    };
    axes.forEach((e,i)=>e.oninput=()=>{shift[i]=e.valueAsNumber*unitScale(state.units);invalidate();});
    updateOffsets();
    angle.onchange=()=>{
      const request=angle.value==='auto'?'auto':+angle.value;
      ({shift,source,rotation}=align(left,right,profileA,profileB,request));
      invalidate();updateOffsets();
    };
    method.onchange=invalidate;
    const options=element('details','revision-pairs'),header=element('summary');
    const pair=choice([]),target=choice([['','Missing B'],...right.map((l,i)=>[i,l.name])]);
    function sync() {
      const [a,b]=pairs[+pair.value]||[];
      target.value=b?String(right.indexOf(b)):'';
      target.disabled=!a;
    }
    function populate(selected=0) {
      const matched=pairs.filter(([a,b])=>a&&b).length;
      header.textContent='Layer matches · '+matched+' paired · '+(pairs.length-matched)+' unmatched';
      pair.replaceChildren(...pairs.map((p,i)=>new Option(pairName(p),i)));
      pair.value=String(selected);sync();
    }
    pair.onchange=()=>{if(revision.output) invalidate();sync();};
    target.onchange=()=>{
      const i=+pair.value;
      pairs=pairLayer(pairs,pairs[i][0],right[target.value]);
      invalidate();populate(i);
    };
    populate();
    options.append(header,field('Layer pair',pair),field('Revision B layer',target),
      row(button('Reset matches',()=>{invalidate();pairs=matchLayers(left,right);populate();}),
        button('Compare layer',()=>inspect(+pair.value))));
    options.hidden=!pairs.length;
    controls.replaceChildren(element('strong',null,'B · '+board.name),
      field('Board step',choice(board.boards.map(s=>s.name),step.name,name=>{revision.step=name;setup();})),
      row(field('B rotation',angle),field('Comparison',method)),offset,row(field('X',axes[0]),field('Y',axes[1])),options,
      button('Compare board',compare,'primary'),output);
    if(board.warnings?.length) controls.prepend(note(board.warnings.length+' import warnings · '+board.warnings[0]));

    function valid() {
      if(shift.every(Number.isFinite)) return true;
      showToast('Check inputs','Enter numeric offsets for both axes.','warning');
      return false;
    }
    const params=()=>({profileA,profileB,shift,rotation,method:method.value});
    function compare() {
      if(!valid()) return;
      invalidate();
      const data=(step,layers)=>({layers,stackup:step.stackup,eda:step.eda});
      run('revisionBoard',{...params(),pairs,first:data(state.step,state.layers),second:data(step,step.layers)},summary);
    }
    function summary(report) {
      release();
      const {layers,components,nets,stack,notes}=report;
      const count=status=>layers.filter(l=>l.status===status).length;
      const same=count('Unchanged'),failed=count('Unavailable');
      const changed=layers.length-same-failed;
      const totals=element('div','revision-totals');
      for(const status of ['Changed','Added','Removed','Unchanged','Unavailable']) {
        if(status==='Unavailable'&&!failed) continue;
        totals.append(element('span',status.toLowerCase(),count(status)+' '+status.toLowerCase()));
      }
      const filter=choice([['changes','Changes and unavailable'],['all','All layers'],['same','Unchanged layers']],changed+failed?'changes':'all');
      const rows=element('div','tool-list revision-list');
      function renderLayers() {
        list(rows,layers.filter(l=>filter.value==='all'||(l.status==='Unchanged')===(filter.value==='same')),l=>{
          const pair=pairs[l.index];
          const description=[pairName(pair)];
          if(l.added||l.removed) description.push('+'+l.added+' / −'+l.removed+' '+(method.value==='raster'?'cells':'regions'));
          if(l.drills) description.push(l.drills+' drill changes');
          description.push(...l.notes||[]);
          const item=result(l.status+' · '+(pair[0]||pair[1]).name,description.join(' · '),()=>inspect(l.index,back));
          item.firstChild.className=l.status.toLowerCase();
          return item;
        },'No layers in this view.');
      }
      filter.onchange=renderLayers;
      renderLayers();
      function back() {
        release();
        output.replaceChildren(element('strong',null,'Board comparison'),totals,
          note((method.value==='raster'?'Raster cells':'Vector regions · text excluded')+' · Verify alignment and layer matches.'),
          filter,rows);
        for(const [title,changes] of [['Components',components],['Pin net assignments',nets],['Stackup',stack]]) {
          const section=element('details','revision-pairs');
          const items=element('div','tool-list revision-list');
          section.append(element('summary',null,title+' · '+changes.length),items);
          if(changes.length) output.append(section);
          const render=()=>{
            if(!section.open) return;
            const value=(v,dim)=>v==null?'—':dim?dimension(+v,state.units,5,true):String(v);
            list(items,changes,c=>{
              if(!c.bounds) return note(c.title+' · '+value(c.from,c.dim)+' → '+value(c.to,c.dim));
              return result(c.title,c.description,()=>{highlight([],.25,c.bounds);focus(c.bounds,4);});
            });
          };
          section.ontoggle=render;
          if(changes===stack) updateResults=render;
        }
        if(!changed&&!failed&&!components.length&&!nets.length&&!stack.length) output.prepend(note('No changes detected in the compared data.'));
        if(nets.length) output.append(note('Pin assignments use imported net names. Physical connectivity is not verified.'));
        for(const text of notes) output.append(note(text));
      }
      back();
    }
    function inspect(index,back) {
      if(!valid()) return;
      const [a,b]=pairs[index];
      pair.value=String(index);sync();
      stop();
      run('revisionLayer',{...params(),a:a||blank,b:b||blank},out=>{
        release();revision.output=out;
        const {changes,drills=[],resolution,bitmaps}=out;
        const items=[...drills,...changes],notes=layerNotes(a,b);
        let mode=0,i=-1;
        const alpha=element('input');alpha.type='range';alpha.min=0;alpha.max=100;alpha.value=100;
        const label=element('span','revision-label');
        function paint(n=mode) {
          mode=n;label.textContent=['Difference','Original A','Revision B'][mode];
          const frame=items[i]?.bounds,opacity=alpha.value/100;
          if(bitmaps) highlight([],opacity,frame,{image:bitmaps[mode],rect:out.rect,opacity});
          else {
            const groups=mode===0?[['#969696',[out.before]],['#ff6969',[out.removed]],['#55e69a',[out.added]]]:
              [['#d5d5d5',[mode===1?out.before:out.after]]];
            highlight(groups.map(([c,f])=>[c,f,opacity]),opacity,frame);
          }
        }
        alpha.oninput=()=>paint();
        const flash=button('Flicker',()=>{
          if(timer) {stop();flash.textContent='Flicker';paint(0);}
          else {flash.textContent='Stop';paint(1);timer=setInterval(()=>paint(mode===1?2:1),550);}
        });
        const counter=element('span',null,items.length+' changes');
        function navigate(index) {
          stop();flash.textContent='Flicker';i=(index+items.length)%items.length;
          counter.textContent=(i+1)+' / '+items.length;
          paint(0);focus(items[i].bounds,3);
        }
        const rows=element('div','tool-list'),precision=note('');
        output.replaceChildren(...(back?[button('‹ Board summary',back,'link-button')]:[]),
          element('strong',null,pairName(pairs[index])),label,
          row(...['Diff','A','B'].map((name,n)=>button(name,()=>{stop();flash.textContent='Flicker';paint(n);})),flash),
          field('Overlay opacity',alpha),row(element('span','added','+ Added'),element('span','removed','− Removed'),element('span',null,'Same')),
          precision,...notes.map(note));
        if(items.length) output.append(row(button('Prev',()=>navigate(i<0?items.length-1:i-1)),counter,button('Next',()=>navigate(i+1))),rows);
        else if(!notes.length) output.append(note('No differences detected at this precision.'));
        updateResults=()=>{
          precision.textContent=(resolution?'Raster cells · '+dimension(resolution,state.units,5,true)+'/px':
            'Vector regions · curves approximated to '+dimension(.002,state.units,5,true)+'. Text excluded')+'. Verify alignment.';
          if(items.length) list(rows,items,(r,index)=>result(changeLabel(r,state.units),
            'X '+coordinate(r.bounds[0],state.units)+' · Y '+coordinate(r.bounds[1],state.units)+' '+state.units,()=>navigate(index)));
        };
        updateResults();paint();
      });
    }
  }
  if(revision.board) setup();
  return {dispose:release,updateUnits(){updateOffsets?.();updateResults?.();}};
}

export function sectionView(cut,state) {
  const {rows,body,length,holes}=cut;
  const size=v=>dimension(v,state.units);
  const point=p=>p.map(v=>coordinate(v,state.units)).join(', ');
  const holder=element('div','cut-view');
  const copper=state.layers.filter(l=>l.kind==='Copper'&&l.context!=='MISC').sort(compareCopperLayers);
  const stack=state.step.stackup?.rows||[];
  const canvas=element('canvas'),w=880,dy=54,h=86+dy*rows.length;
  canvas.width=2*w;canvas.height=2*h;
  const c=canvas.getContext('2d');c.scale(2,2);
  const start=162,span=w-start-26,x=v=>start+v/length*span;
  const y=i=>48+dy*i;
  const rect=([l,r],top,height,color)=>{
    c.fillStyle=color;c.fillRect(x(l),top,Math.max(.7,x(r)-x(l)),height);
  };
  c.fillStyle='#191919';c.fillRect(0,0,w,h);
  c.font='16px Consolas, monospace';c.fillStyle='#d5d4cf';
  c.fillText('A',start,25);c.fillText(size(length),start+span/2-40,25);c.fillText('B',w-34,25);
  for(const p of body) rect(p,y(0)-8,dy*(rows.length-1)+29,'#674b37');
  rows.forEach(({name,intervals},i)=>{
    c.fillStyle='#e8dfd6';c.fillText(name,12,y(i)+13,140);
    for(const range of intervals) rect(range,y(i),12,'#f0b572');
    const spec=stack.find(s=>s.name===name);
    if(spec?.thickness) {c.fillStyle='#b6b4af';c.fillText(layerThickness(spec.thickness,spec.fromWeight),12,y(i)+31);}
  });
  for(const hole of holes) for(const [l,r] of hole.ranges) {
    const top=y(hole.first)-8,height=dy*(hole.last-hole.first)+29;
    rect([l,r],top,height,'#191919');
    if(hole.plating!=='Non-plated') {
      c.fillStyle=hole.plating==='Plated'?'#6de3bd':'#a8a6a2';
      for(const v of [l,r]) c.fillRect(x(v)-1.5,top,3,height);
    }
  }
  c.fillStyle='#e2a467';c.fillText('Copper',12,h-20);
  c.fillStyle='#bc9675';c.fillText('Dielectric',start,h-20);
  c.fillStyle='#7ae0bb';c.fillText('Plated wall',start+170,h-20);
  holder.append(canvas,note('A '+point(cut.a)+' → B '+point(cut.b)+' '+state.units+
    (state.step.stackup?.thickness?' · Board '+size(+state.step.stackup.thickness):'')));
  for(const hole of holes.slice(0,50)) {
    const [left,right]=hole.ranges[0],mid=(left+right)/2;
    holder.append(element('strong',null,size(hole.diameter)+' · '+(hole.plating||'Unknown plating')+' · '+copper[hole.first].name+' → '+copper[hole.last].name));
    for(let i=hole.first;i<=hole.last;i++) {
      const {name,intervals}=rows[i];
      const touching=intervals.filter(([a,b])=>b>=left-.003&&a<=right+.003);
      const before=intervals.filter(p=>p[1]<mid).at(-1),after=intervals.find(p=>p[0]>mid);
      const desc=touching.length?'Copper span '+size(touching.at(-1)[1]-touching[0][0]):
        before&&after?'Clearance opening '+size(after[0]-before[1]):'No copper at hole';
      holder.append(note(name+' · '+desc));
    }
  }
  return holder;
}
