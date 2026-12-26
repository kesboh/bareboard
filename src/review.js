import {pickFolder,element,note,row,button,choice,field,number,list,result} from './controls.js';
import {align,matchLayers} from './revisions.js';
import {layerThickness,profileRegion} from './materials.js';
import {compareCopperLayers} from './model.js';

export function revisionPanel({body,state,viewer,run,revision,highlight,clearOverlay,focus,showToast}) {
  const controls=element('div','revision-controls');
  let timer;
  const stop=()=>{clearInterval(timer);timer=null;};
  function load(files) {
    if(!files.length) return;
    stop();clearOverlay();
    run('import',{files},board=>{
      revision.board=board;revision.step=board.initial;setup();
    },'worker-source');
  }
  // Keep both inputs attached for the lifetime of the comparison panel.
  const files=element('input'),folder=element('input');
  for(const input of [files,folder]) {
    input.type='file';input.multiple=true;input.hidden=true;
  }
  files.onchange=()=>{load([...files.files]);files.value='';};
  body.append(note('A · '+state.board.name+' / '+state.step.name),
    row(button('Open revision B',()=>files.click(),'primary'),button('Folder',()=>pickFolder(folder,load,showToast,'revision'))),
    files,folder,controls);

  function setup() {
    stop();clearOverlay();
    const board=revision.board,step=board.boards.find(s=>s.name===revision.step);
    const visible=l=>l.context!=='MISC'&&!['Netlist','Components'].includes(l.kind);
    const left=state.layers.filter(visible),right=step.layers.filter(visible);
    const pairs=matchLayers(left,right);
    if(!pairs.length) {controls.replaceChildren(note('No matching artwork.'));return;}
    const profileA=viewer.profile,profileB=board.backdrop||profileRegion(step.layers);
    const {shift,source}=align(left,right,profileA,profileB);
    const dx=number(+shift[0].toFixed(6),null),dy=number(+shift[1].toFixed(6),null);
    const pair=choice(pairs.map(([a,b],i)=>[i,(a?.name||'Missing A')+' ↔ '+(b?.name||'Missing B')]));
    const target=choice([['','Missing B'],...right.map((l,i)=>[i,l.name])]);
    const method=choice([['geometry','Geometric'],['raster','Quick raster']]);
    const output=element('div','revision-output');
    function invalidate() {stop();clearOverlay();output.replaceChildren();}
    function sync() {
      invalidate();
      const b=pairs[+pair.value][1];
      target.value=b?String(right.indexOf(b)):'';
    }
    pair.onchange=sync;sync();
    dx.oninput=dy.oninput=method.onchange=target.onchange=invalidate;
    controls.replaceChildren(element('strong',null,'B · '+board.name),
      field('Board step',choice(board.boards.map(s=>s.name),step.name,name=>{revision.step=name;setup();})),
      field('Layer match',pair),field('Revision B layer',target),note(source+' · B offset in mm'),
      row(field('X',dx),field('Y',dy)),field('Comparison',method),button('Compare',compare,'primary'),output);
    if(board.warnings.length) controls.prepend(note(board.warnings.length+' import warnings · '+board.warnings[0]));
    const blank={kind:'Other',features:[],name:'Missing'};
    function compare() {
      invalidate();
      const a=pairs[+pair.value][0]||blank,b=right[target.value]||blank;
      const shift=[dx.valueAsNumber,dy.valueAsNumber];
      if(!shift.every(Number.isFinite)||a===blank&&b===blank) return showToast('Check inputs','Choose artwork and enter numeric offsets.','warning');
      run(method.value,{a,b,profileA,profileB,shift},show);
    }
    function show(out) {
      revision.output?.bitmaps?.forEach(b=>b.close());revision.output=out;
      const {changes,drills=[],resolution,bitmaps}=out;
      const items=[...drills,...changes];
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
      const rows=element('div','tool-list');
      output.replaceChildren(label,row(...['Diff','A','B'].map((name,n)=>button(name,()=>{stop();flash.textContent='Flicker';paint(n);})),flash),
        field('Overlay opacity',alpha),row(element('span','added','+ Added'),element('span','removed','− Removed'),element('span',null,'Same')),
        note((resolution?'Raster cells · '+resolution.toFixed(4)+' mm/px':'Vector regions · curves approximated to 0.002 mm')+
          '. Translation only. Verify alignment. Text excluded from vector results.'));
      if(items.length) {
        output.append(row(button('Prev',()=>navigate(i<0?items.length-1:i-1)),counter,button('Next',()=>navigate(i+1))),rows);
        list(rows,items,(r,index)=>result(r.type,'X '+r.bounds[0].toFixed(3)+' · Y '+r.bounds[1].toFixed(3),()=>navigate(index)));
      } else output.append(note('No differences detected at this precision.'));
      paint();
    }
  }
  if(revision.board) setup();
  return ()=>{stop();revision.output?.bitmaps?.forEach(b=>b.close());revision.output=null;};
}

export function sectionView(cut,state) {
  const {rows,body,length,holes}=cut;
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
  c.fillText('A',start,25);c.fillText(length.toFixed(3)+' mm',start+span/2-40,25);c.fillText('B',w-34,25);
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
  holder.append(canvas,note('A '+cut.a.map(v=>v.toFixed(3)).join(', ')+' → B '+cut.b.map(v=>v.toFixed(3)).join(', ')+' mm'+
    (state.step.stackup?.thickness?' · Board '+(+state.step.stackup.thickness).toFixed(3)+' mm':'')));
  for(const hole of holes.slice(0,50)) {
    const [left,right]=hole.ranges[0],mid=(left+right)/2;
    holder.append(element('strong',null,hole.diameter.toFixed(3)+' mm · '+(hole.plating||'Unknown plating')+' · '+copper[hole.first].name+' → '+copper[hole.last].name));
    for(let i=hole.first;i<=hole.last;i++) {
      const {name,intervals}=rows[i];
      const touching=intervals.filter(([a,b])=>b>=left-.003&&a<=right+.003);
      const before=intervals.filter(p=>p[1]<mid).at(-1),after=intervals.find(p=>p[0]>mid);
      const desc=touching.length?'Copper span '+(touching.at(-1)[1]-touching[0][0]).toFixed(3)+' mm':
        before&&after?'Clearance opening '+(after[0]-before[1]).toFixed(3)+' mm':'No copper at hole';
      holder.append(note(name+' · '+desc));
    }
  }
  return holder;
}
