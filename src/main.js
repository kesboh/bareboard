import {coordinate,dimension} from './units.js';
import {pickFolder} from './controls.js';
import {importReview} from './import-review.js';
import {demo} from './demo.js';
import {svg} from './icons.js';
import {Viewer} from './viewer.js';
import {boardWheel} from './board-wheel.js';
import {layerThickness, materialInverted, materialSwatches} from './materials.js';
import {drillReachesCopper, holeDimensions, holeType, placedFlash, summarizeBoard} from './board-details.js';
import {compareCopperLayers, copperLayerNumber} from './model.js';
import {inspectionTools} from './tools.js';
import {selectionModes} from './selection.js';
import {boardTooltip,featureTooltip} from './board-tooltip.js';

const $=id=>document.getElementById(id);
const actions=name=>[...document.querySelectorAll('[data-action="'+name+'"]')];
const press=(name,on)=>actions(name).forEach(b=>b.setAttribute('aria-pressed',String(on)));
const node=(tag,cls,text)=>{const el=document.createElement(tag);if(cls) el.className=cls;if(text!==undefined)el.textContent=text;return el;};
const countFormat=new Intl.NumberFormat();
const state={board:demo,layers:[],active:null,viewSide:'Top',realistic:true,tab:'board',tool:'select',selectionMode:'feature',grid:true,units:'mm',solo:false,selection:null,measure:[],cursor:null};
const canvas=$('board'), viewport=$('viewport'), workspace=document.querySelector('.workspace');
const makeRenderWorker=typeof Worker==='function'&&typeof OffscreenCanvas==='function'?()=>{
  const source=$('render-worker-source')?.textContent;
  if(!source) return new Worker(new URL('./render-worker.js',document.baseURI),{type:'module'});
  const url=URL.createObjectURL(new Blob([source],{type:'text/javascript'}));
  try {return new Worker(url);} finally {URL.revokeObjectURL(url);}
}:null;
const wheel=boardWheel();
const viewer=new Viewer(canvas,$('minimap'),()=>state,makeRenderWorker);
const tools=inspectionTools({state,viewer,refresh,refreshStatus,refreshSelection,changeSide,openDialog,showToast});
let worker=null,workerURL=null,toastTimer,sceneName='',importing=false;

for(const el of document.querySelectorAll('[data-icon]')) el.innerHTML=svg(el.dataset.icon);
const modeButton=$('select-current'),options=$('select-options'),modeMenu=$('select-menu');
function toggleModes(show) {
  modeMenu.hidden=!show;options.setAttribute('aria-expanded',String(show));
  if(show) modeMenu.querySelector('[aria-pressed="true"]').focus();
}
function selectMode(mode) {
  toggleModes(false);
  tools.selection.activate(mode);
  canvas.focus({preventScroll:true});
}
for(const {id,name,icon,key} of selectionModes) {
  const item=node('button');item.type='button';item.dataset.mode=id;
  item.innerHTML=svg(icon);item.append(name,node('kbd',null,key));
  item.setAttribute('aria-keyshortcuts',key);
  item.onclick=()=>selectMode(id);
  modeMenu.append(item);
}
options.onclick=()=>toggleModes(modeMenu.hidden);
options.onkeydown=e=>{
  if(e.key==='ArrowDown'||e.key==='ArrowUp') {e.preventDefault();toggleModes(true);}
};
modeMenu.onkeydown=e=>{
  if(e.key!=='ArrowDown'&&e.key!=='ArrowUp') return;
  e.preventDefault();
  const buttons=[...modeMenu.children],delta=e.key==='ArrowDown'?1:-1;
  buttons[(buttons.indexOf(e.target)+delta+buttons.length)%buttons.length].focus();
};
$('select-split').addEventListener('focusout',e=>{
  if(!e.currentTarget.contains(e.relatedTarget)) toggleModes(false);
});
document.addEventListener('pointerdown',e=>{
  if(!modeMenu.hidden&&!$('select-split').contains(e.target)) toggleModes(false);
});
const count=l=>l.features.length;
const n=(v,precision=0)=>Number.isFinite(v)?v.toFixed(precision):'—';
const length=(v,precision=3)=>dimension(v,state.units,precision);
const dimensionPair=(w,h)=>length(w).split(' ')[0]+' × '+length(h);
const position=(p,d=3)=>p.map(v=>coordinate(v,state.units,d));
const plural=(number,singular,more=singular+'s')=>countFormat.format(number)+' '+(number===1?singular:more);
const layerRoles=new Map([['Copper','Copper'],['Solder mask','Solder mask'],['Paste','Paste'],['Silkscreen','Silkscreen'],
  ['Drill','Drill & Route'],['Outline','Outline'],['Components','Components'],['Netlist','Netlist'],['Other','Other']]);
const boardFaces=new Map([['Top','Top'],['Bottom','Bottom']]);
const optionalBoardFaces=new Map([['','Unspecified'],...boardFaces]);
const requiredBoardFaces=new Map([['','Choose a side'],...boardFaces]);
const copperSides=new Map([...optionalBoardFaces,['Inner','Inner']]);
const requiresBoardFace=kind=>['Solder mask','Paste','Silkscreen'].includes(kind);
const sidedRoles=['Copper','Solder mask','Paste','Silkscreen','Components'];
const layerGroup=l=>l.assignmentUnassigned?'Unassigned':l.toolpath?'Drill':l.kind;
const copperLabel=l=>{const n=copperLayerNumber(l);return n===undefined?'':'L'+n;};
const unnumberedInner=l=>l.kind==='Copper'&&l.side==='Inner'&&copperLayerNumber(l)===undefined;
const classification=l=>l.assignmentUnassigned?'Unassigned':[copperLabel(l),l.side,l.toolpath?'Routed outline':layerRoles.get(l.kind)].filter(Boolean).join(' · ');
const hasAssignmentIssue=l=>!l.manualAssignment&&(l.assignmentUnassigned||l.assignmentIssues?.length||unnumberedInner(l)||
  requiresBoardFace(l.kind)&&!boardFaces.has(l.side)||!l.side&&sidedRoles.includes(l.kind));
const assignmentSource=l=>l.manualAssignment?'Manual':l.assignmentSource||(state.board.demo?'Demo':'');
function startsVisible(l) {
  if(l.kind==='Components'||l.kind==='Netlist'||l.kind==='Other'||l.context==='MISC'||l.toolpath) return false;
  if(state.viewSide==='All') return true;
  return l.side!==(state.viewSide==='Bottom'?'Top':'Bottom')&&l.side!=='Inner';
}
const colors={Top:'#4aca96',Bottom:'#6b91d4',Inner:'#c37ebc','Solder mask':'#ad86eb',Silkscreen:'#d5e6cc',Drill:'#e6af69',Outline:'#66d4be',Paste:'#d7bd84',Components:'#83b4e7',Netlist:'#f69ac2',Other:'#9eabc4'};
const innerColors=['#bd91ed','#e2a764','#76bfc5','#da84aa','#8f9ee8'];
function interpretLayer(original,override,index,inner) {
  const l={...original,index,opacity:1};
  if(override) {
    Object.assign(l,override,{manualAssignment:true,assignmentUnassigned:false});
    if(l.kind!=='Drill') {delete l.span;delete l.from;delete l.to;}
    if(l.kind!=='Outline') l.toolpath=false;
    if(l.kind!==original.kind&&l.context==='MISC') l.context=undefined;
  }
  l.visible=startsVisible(l);
  l.color=l.kind==='Copper'?(l.side==='Inner'?innerColors[inner%innerColors.length]:colors[l.side]||'#51cca5'):colors[l.kind]||colors.Other;
  return l;
}
function setStatus(text) { $('status').textContent=text; }

function installBoard(board,importWorker=null,files=null,retained=null) {
  state.files=files;
  state.board=board;
  state.assignments=new WeakMap();
  if(retained) for(const step of board.boards) for(const layer of step.layers) {
    const assignment=retained.get(layer.entryIndex);
    if(assignment) state.assignments.set(layer,assignment);
  }
  state.viewSide='Top'; state.solo=false; state.tab='board';state.selectionMode='feature';
  viewer.view.flip=false;
  $('project-name').textContent=board.name;
  $('project-name').title=board.name;
  $('board-title').textContent=board.name;
  $('layer-search').value='';
  $('step-picker').hidden=board.boards.length<2;
  $('step-label').textContent=board.boards.some(b=>b.format&&b.format!==board.format)?'Board data':'Board step';
  $('steps').replaceChildren(...board.boards.map(b=>{const o=node('option',null,b.name);o.value=b.name;return o;}));
  $('steps').value=board.initial;
  installStep(board.initial,importWorker);
  setStatus(board.demo?'Demo board ready':'');
}

function installStep(name,importWorker) {
  wheel.reset();
  tools.reset();
  state.tab='board';
  sceneName=name;
  state.solo=false;
  const board=state.board.boards.find(b=>b.name===name) || state.board.boards[0];
  state.step=board;
  board.summary??=summarizeBoard(board.layers);
  const format=board.format||state.board.format;
  $('project-format').textContent=state.board.demo?'DEMO':format.toUpperCase();
  $('board-subtitle').textContent=state.board.demo?'Gerber demo project':format+' manufacturing data';
  let inner=0;
  state.layers=board.layers.map((original,index)=>{
    const l=interpretLayer(original,state.assignments.get(original),index,inner);
    if(l.kind==='Copper'&&l.side==='Inner') inner++;
    return l;
  });
  state.summary=state.layers.some(l=>l.manualAssignment)?null:board.summary;
  if(!state.layers.some(l=>l.visible)) state.layers[0].visible=true;
  state.active=state.layers.find(l=>l.visible&&l.kind==='Copper')||state.layers.find(l=>l.visible)||state.layers[0];
  state.selection=null;state.measure=[];state.cursor=null;
  viewer.reset(state.layers,state.board.backdrop,{stepIndex:state.board.boards.indexOf(board),importWorker});
  refresh();
}
function swatch(layer) {
  const el=node('span','swatch');el.style.setProperty('--swatch',state.realistic?(materialSwatches[layer.kind]||layer.color):layer.color);el.setAttribute('aria-hidden','true');return el;
}

const layerIsVisible=layer=>state.solo?layer===state.active:layer.visible;

function renderLayers() {
  const term=$('layer-search').value.trim().toLowerCase(), list=$('layers');
  const focused=document.activeElement;
  const previous=focused?.dataset.layer, kind=focused?.dataset.action;
  const groups=new Map([['Unassigned',[]],...[...layerRoles.keys()].map(kind=>[kind,[]])]);
  for(const l of state.layers) {
    const group=layerGroup(l);
    const searchable=[l.name,classification(l),l.format,assignmentSource(l),layerRoles.get(group),hasAssignmentIssue(l)?'Review':''].join(' ');
    if(!term||searchable.toLowerCase().includes(term)) groups.get(group).push(l);
  }
  $('layer-count').textContent=state.layers.length;
  const visibleCount=state.layers.filter(layerIsVisible).length;
  $('visible-count').textContent=visibleCount+' visible';
  const visibility=$('layer-visibility');
  visibility.textContent=visibleCount?'Hide all':'Show all';
  visibility.setAttribute('aria-label',visibility.textContent+' layers');
  visibility.disabled=!state.layers.length;
  const sections=[];
  for(const [group,layers] of groups) {
    if(!layers.length) continue;
    if(group==='Copper') layers.sort(compareCopperLayers);
    const section=node('section','layer-group');
    const heading=node('h2','layer-group-heading',layerRoles.get(group)||group);
    heading.append(node('span',null,String(layers.length)));
    section.append(heading,...layers.map(renderLayerRow));
    sections.push(section);
  }
  list.replaceChildren(...sections);
  if(!sections.length) list.append(node('p','empty-layer','No matching layers.'));
  if(previous!==undefined) list.querySelector('[data-layer="'+previous+'"][data-action="'+kind+'"]')?.focus({preventScroll:true});
}

function renderLayerRow(l) {
  const isolated=state.solo&&l===state.active;
  const visible=layerIsVisible(l);
  const row=node('div','layer-row'+(l===state.active?' active':'')+(visible?'':' off'));
  const name=node('button','layer-name');name.type='button';name.dataset.action='active-layer';name.dataset.layer=l.index;
  name.setAttribute('aria-pressed',String(l===state.active));
  name.append(swatch(l));
  const caption=[copperLabel(l),l.side,l.toolpath?'Routed outline':'',assignmentSource(l)].filter(Boolean).join(' · ');
  const labels=node('span');labels.append(node('strong',null,l.name),node('small',null,caption||l.format));
  name.append(labels);name.title=l.source||l.name;
  const buttons=node('div','layer-row-actions');
  const solo=node('button','icon layer-solo');solo.type='button';solo.dataset.action='solo';solo.dataset.layer=l.index;
  solo.setAttribute('aria-pressed',String(isolated));
  solo.setAttribute('aria-label','Isolate '+l.name);
  solo.title=isolated?'Exit isolation':'Isolate '+l.name;
  solo.innerHTML=svg('solo');
  const eye=node('button','icon layer-eye');eye.type='button';eye.dataset.action='toggle-layer';eye.dataset.layer=l.index;
  eye.setAttribute('aria-pressed',String(visible));
  eye.setAttribute('aria-label',(visible?'Hide ':'Show ')+l.name);eye.title=eye.getAttribute('aria-label');
  eye.innerHTML=svg(visible?'eye':'eye-off');
  const review=hasAssignmentIssue(l);
  const assign=node('button','icon layer-assign'+(review?' needs-review':''));
  assign.type='button';assign.dataset.action='assign-layer';assign.dataset.layer=l.index;
  assign.setAttribute('aria-label',(review?'Review assignment for ':'Change assignment for ')+l.name);
  assign.title=review?'Review assignment':'Change assignment';assign.innerHTML=svg('sliders');
  buttons.append(assign,solo,eye);row.append(name,buttons);return row;
}
function details(container,rows) {
  container.replaceChildren(...rows.flatMap(([key,value])=>[node('dt',null,key),node('dd',null,value)]));
}
function inspectionList(rows,ordered=false) {
  const list=node(ordered?'ol':'ul','inspection-list');
  for(const {name,description,value,color} of rows) {
    const item=node('li',color?'stack-row':null), text=node('div');
    text.append(node('strong',null,name));
    if(description) text.append(node('small',null,description));
    item.append(text,node('span','inspection-value',value));
    if(color) item.style.setProperty('--stack-color',color);
    list.append(item);
  }
  return list;
}
let closeStackEditor;
function renderStackup(pane) {
  const {stackup}=state.step;
  const summary=state.summary??=summarizeBoard(state.layers);
  const {widths,drills}=summary;
  const copper=state.layers.filter(l=>l.kind==='Copper'&&l.context!=='MISC').sort(compareCopperLayers);
  const rows=stackup?.rows||[];
  const b=viewer.bounds;
  const properties=node('dl','property-list');
  const params=[['Board size',dimensionPair(b[2]-b[0],b[3]-b[1])],['Copper layers',String(copper.length)]];
  params.push(['Board thickness',stackup?.thickness>0?length(+stackup.thickness):'Unavailable']);
  if(typeof stackup?.finish==='string'&&stackup.finish) params.push(['Finish',stackup.finish]);
  if(widths.length) params.push(['Narrowest drawn trace',length(Math.min(...widths.map(l=>l.width)))]);
  details(properties,params);
  pane.replaceChildren(node('h3','section-title','BOARD PARAMETERS'),properties);
  if(copper.length) {
    const edit=node('button','button secondary','Edit stackup');
    edit.onclick=()=>{
      closeStackEditor=()=>{
        closeStackEditor=null;
        const name=tools.selection.net;
        if(name) {
          pane.replaceChildren();
          tools.selection.choose('net',name);
        } else renderStackup(pane);
      };
      tools.selection.editStackup(pane,closeStackEditor);
    };
    pane.append(edit);
  }
  if(widths.length) {
    pane.append(node('p','inspection-note','Drawn widths come from positive copper strokes. Copper drawn as filled shapes is not measured.'));
    const byLayer=node('details','inspection-disclosure');
    byLayer.append(node('summary',null,'Drawn widths by layer'),
      inspectionList(widths.map(l=>({name:l.layer,value:length(l.width)}))));
    pane.append(byLayer);
  }
  if(stackup?.rules?.length) {
    pane.append(node('div','section-rule'),node('h3','section-title','EXPORTED MINIMUM TRACE WIDTHS'),
      inspectionList(stackup.rules.map(rule=>({name:rule.name,value:length(+rule.width)}))));
  }
  if(rows.length) pane.append(node('div','section-rule'),node('h3','section-title','STACKUP'),
    node('p','inspection-note',stackup.source+' · Exported order'),inspectionList(rows.map(l=>{
      const kind=l.kind?.toLowerCase();
      const color=kind==='copper'?materialSwatches.Copper:kind==='dielectric'?materialSwatches.Laminate:
        /mask|coverlay/.test(kind)?materialSwatches['Solder mask']:'#8495b0';
      return {name:l.name,description:[l.side,l.kind,l.material,l.group,l.dk&&'Dk '+l.dk,l.gapBelow&&'Gap below '+layerThickness(l.gapBelow)].filter(Boolean).join(' · '),color,
        value:layerThickness(l.thickness,l.fromWeight)};
    }),true));
  if(!rows.length||state.layers.some((l,i)=>l.manualAssignment&&(l.kind==='Copper'||state.step.layers[i].kind==='Copper'))) {
    pane.append(node('div','section-rule'),node('h3','section-title','COPPER ARTWORK'));
    if(!rows.length) pane.append(node('p','inspection-note','No material stackup in this export.'));
    if(copper.length) pane.append(inspectionList(copper.map(l=>({name:l.name,description:classification(l),
      color:materialSwatches.Copper,value:l.manualAssignment?'Manual':''})),true));
  }
  pane.append(node('div','section-rule'),node('h3','section-title','DRILLS & VIAS'));
  if(!drills.length) {
    pane.append(node('p','inspection-note','No sized drill hits or slots in this export.'));
    return;
  }
  pane.append(inspectionList(drills.map(drill=>{
    const {type,span,plating,technology,finished,nominal,tool,count}=drill;
    const size=finished?length(finished)+' finished':nominal?length(nominal)+(type==='Slot / rout'?' wide':' nominal'):length(tool)+' tool';
    return {name:type,description:[span,plating,technology==='LASER'?'Laser':technology==='PHOTO'?'Photo':null,
      finished&&tool&&Math.abs(finished-tool)>.00005?length(tool)+' tool':null,plural(count,'feature')].filter(Boolean).join(' · '),
      value:size};
  })));
}
function selectedFlashDetails(select) {
  const {f,layer,parents}=select;
  const placed=placedFlash(f,parents);
  const copper=state.layers.filter(l=>l.kind==='Copper'&&l.context!=='MISC');
  const drillLayers=state.layers.filter(l=>l.kind==='Drill'&&l.context!=='MISC'&&l.subtype!=='BACKDRILL');
  if(layer.kind==='Copper'&&!materialInverted(layer)) {
    const matches=viewer.flashesAt(placed.centre,drillLayers.filter(d=>drillReachesCopper(d,layer,copper)))
      .filter(match=>holeType(match.f,match.layer)!=='Backdrill');
    return {placed,matches};
  }
  if(layer.kind==='Drill'&&f.plating!=='Non-plated'&&holeType(f,layer)!=='Backdrill') {
    const matches=viewer.flashesAt(placed.centre,copper.filter(l=>!materialInverted(l)&&drillReachesCopper(layer,l,copper)))
      .filter(p=>p.aperture?.w>0&&(p.aperture.hole>0||p.aperture.w*p.scale>f.ap?.w*placed.scale));
    return {placed,matches};
  }
  return {placed,matches:[]};
}
function addHoleRows(rows,f,layer,scale) {
  const {finished,nominal,tool}=holeDimensions(f,layer,scale);
  if(finished) rows.push([f.holeDiameter?'Hole diameter (netlist)':'Finished hole diameter',length(finished)]);
  else if(nominal) rows.push([f.type==='stroke'?'Nominal slot width':'Nominal hole diameter',length(nominal)]);
  if(tool) rows.push(['Drill tool diameter',length(tool)]);
}
function apertureSize(ap,scale) {
  return ap.shape==='circle'?length(ap.w*scale):dimensionPair(ap.w*scale,ap.h*scale);
}
function refreshSelection() {
  renderInspector();refreshTool();viewer.schedule();
  workspace.classList.remove('inspector-hidden');
  if(matchMedia('(max-width:850px)').matches) workspace.classList.add('inspector-overlay');
  $('selection-pane').parentElement.scrollTop=0;
}
function renderInspector() {
  $('board-pane').hidden=state.tab!=='board';
  const pane=$('feature-pane');
  $('selection-pane').hidden=state.tab!=='selection';
  $('stackup-pane').hidden=state.tab!=='stackup';
  if(closeStackEditor&&state.tab!=='stackup') {
    closeStackEditor=null;
    $('stackup-pane').replaceChildren();
  }
  $('tools-pane').hidden=state.tab!=='tools';
  for(const tab of ['board','stackup','selection','tools']) press(tab+'-tab',state.tab===tab);
  if(state.tab==='tools') return;
  if(state.tab==='stackup') {if(!closeStackEditor) renderStackup($('stackup-pane'));return;}
  const l=state.active,b=viewer.bounds;
  const copper=state.layers.filter(l=>l.kind==='Copper').length;
  const drills=state.layers.filter(l=>l.kind==='Drill').reduce((sum,l)=>sum+count(l),0);
  const format=state.board.boards.find(b=>b.name===sceneName)?.format||state.board.format;
  const rows=[['Format',format],[viewer.profile?.toolpath?'Routed size (est.)':'Dimensions',dimensionPair(b[2]-b[0],b[3]-b[1])],['Copper layers',String(copper)],['Drill features',countFormat.format(drills)]];
  if(state.step.stackup?.thickness>0) rows.push(['Board thickness',length(+state.step.stackup.thickness)]);
  if(state.board.boards.length>1) rows.push(['Step',sceneName]);
  details($('board-details'),rows);
  const active=$('active-layer');active.replaceChildren();
  if(l) {
    const text=node('div');text.append(node('strong',null,l.name),node('small',null,classification(l)||l.format));
    if(l.offset) {
      const [x,y]=position(l.offset);
      text.append(node('small',null,'Drill alignment '+x+', '+y+' '+state.units));
    }
    active.append(swatch(l),text);
  }
  $('opacity').value=l?l.opacity*100:100;
  $('opacity').disabled=!l;
  $('opacity-value').textContent=$('opacity').value+'%';
  const warnings=state.board.warnings?.length||0;
  $('warnings-button').hidden=!!state.board.demo;
  $('warnings-button').classList.toggle('has-warnings',!!warnings);
  $('warning-count').textContent='Review import'+(warnings?' · '+plural(warnings,'warning'):'');
  if(state.tab!=='selection') return;
  tools.selection.render();
  if(state.selectionMode!=='feature') return;
  pane.replaceChildren();
  const select=state.selection;
  if(!select) {pane.append(node('h3','section-title','FEATURE'),node('p','feature-placeholder','Click a pad, trace, drill hit or other board feature to inspect it.'));return;}
  const {f,layer}=select;
  const drill=layer.kind==='Drill';
  const flash=f.type==='flash'?(select.flashDetails??=selectedFlashDetails(select)):null;
  const via=layer.kind==='Copper'&&(f.via||flash?.matches.some(m=>m.f.via));
  const type=f.type==='flash'?(drill?holeType(f,layer):f.microvia?'Microvia pad':via?'Via pad':'Pad / flash'):
    f.type==='stroke'?(drill?'Routed slot':f.path.some(p=>p.length>2)?'Arc / path':'Trace / stroke'):f.type==='text'?'Text':'Filled region';
  const card=node('section','board-card'), title=node('div');title.append(node('h3',null,type),node('p',null,select.layer.name));
  card.append(swatch(select.layer),title);
  const props=node('dl','property-list');
  const info=[['Layer',select.layer.name]];
  if(select.layer.from&&select.layer.to) info.push(['Drill span',select.layer.from+' → '+select.layer.to]);
  const [left,bottom,right,top]=select.bounds;
  if(select.bounds.every(Number.isFinite)) {
    const [x,y]=position([(left+right)/2,(bottom+top)/2]);
    info.push(['Centre X',x+' '+state.units],['Centre Y',y+' '+state.units]);
  }
  const scale=select.parents.reduce((s,g)=>s*Math.abs(g.scale??1),1);
  if(flash&&!drill&&layer.kind!=='Netlist') {
    const {aperture,scale:padScale}=flash.placed;
    if(aperture?.w>0) info.push([
      layer.kind==='Copper'?(aperture.shape==='circle'?'Pad diameter':'Pad size'):'Aperture size',
      apertureSize(aperture,padScale)
    ]);
    if(aperture?.hole>0) info.push([state.board.demo?'Hole diameter':'Aperture opening',length(aperture.hole*padScale)]);
  }
  if(f.w&&!drill) info.push(['Width',length(f.w*scale)]);
  addHoleRows(info,f,layer,flash?.placed.scale??scale);
  if(f.text) info.push(['Text',f.text]);
  for (const [key,title] of [['net','Net'],['component','Component'],['pin','Pin'],['plating','Plating']]) if(select.info[key]) info.push([title,select.info[key]]);
  details(props,info);pane.append(card,props);
  tools.featureActions(pane,select);
  if(flash?.matches.length) {
    const related=flash.matches.map(({f,layer,aperture,scale})=>{
      if(drill) return {name:layer.name,value:apertureSize(aperture,scale)};
      const {finished,nominal,tool}=holeDimensions(f,layer,scale);
      return {name:holeType(f,layer),description:[layer.name,layer.from&&layer.to?layer.from+' → '+layer.to:null,
        f.plating].filter(Boolean).join(' · '),value:finished?length(finished)+' finished':nominal?length(nominal)+' nominal':tool?length(tool)+' tool':'—'};
    });
    const rows=[...new Map(related.map(row=>[JSON.stringify(row),row])).values()];
    pane.append(node('div','section-rule'),node('h3','section-title',drill?'COPPER PADS':'DRILLED HOLES'),
      node('p','inspection-note','Matched by centre position.'),inspectionList(rows));
  } else if(flash&&!drill&&layer.kind==='Copper'&&(f.via||f.microvia)) {
    pane.append(node('p','inspection-note','Hole size unavailable for this pad.'));
  }
  const symbol=f.ap?.id||(layer.format==='ODB++'&&!drill?select.info.tool:undefined);
  const tool=select.info.tool===symbol?undefined:select.info.tool;
  if(symbol||tool) {
    const source=node('details','inspection-disclosure'), props=node('dl','property-list');
    source.append(node('summary',null,'Source identifiers'),props);
    details(props,[...(symbol?[[layer.format==='ODB++'?'ODB++ symbol':'Aperture ID',symbol]]:[]),
      ...(tool?[[drill?(layer.format==='IPC-2581'?'Hole ID':'Drill tool ID'):'Tool ID',tool]]:[])]);
    pane.append(source);
  }
}
function refreshStatus() {
  if(viewer.baseline) $('zoom-level').textContent=Math.round(viewer.view.s/viewer.baseline*100)+'%';
  const p=state.cursor;
  const [x,y]=position(p||[0,0]);
  $('coords').textContent='X '+x+'  Y '+y;
}
function refreshTool() {
  for(const tool of ['select','pan','measure']) press(tool,tool===state.tool);
  if(modeButton.dataset.mode!==state.selectionMode) {
    const {id,icon,name,key}=selectionModes.find(m=>m.id===state.selectionMode);
    modeButton.dataset.mode=id;modeButton.innerHTML=svg(icon);
    modeButton.title=name+' ('+key+')';modeButton.setAttribute('aria-label',name);
    for(const b of modeMenu.children) b.setAttribute('aria-pressed',String(b.dataset.mode===id));
  }
  press('grid',state.grid);
  canvas.dataset.tool=state.tool;
  const text=$('tool-message');text.hidden=state.tool!=='measure'&&!tools.cutting;
  text.textContent=(tools.cutting?'Section · ':'')+(state.measure.length||tools.picking?'Pick the second point':'Pick the first point');
}
function refresh() {
  renderLayers();renderInspector();refreshTool();refreshStatus();
  press('realistic',state.realistic);press('layer-colors',!state.realistic);
  for(const side of ['Top','Bottom','All']) press(side.toLowerCase(),side===state.viewSide);
  $('status-features').textContent=plural(state.layers.reduce((sum,l)=>sum+count(l),0),'feature');
  viewer.schedule();
}
function setTool(tool) {
  if(tool==='measure') return tools.open('measure');
  if(tool==='select') return selectMode(state.selectionMode);
  tools.stopTrace();
  state.snap=null;
  state.tool=tool;
  if(tool!=='measure') state.measure=[];
  refreshTool();viewer.schedule();
}
function setUnits(units) {
  if(state.units===units) return;
  state.units=units;
  tools.updateUnits();
  press('metric',units==='mm');press('imperial',units==='in');press('mil',units==='mil');
  renderInspector();refreshStatus();viewer.schedule();
}
function changeSide(side) {
  state.viewSide=side;
  viewer.view.flip=side==='Bottom';
  state.solo=false;
  state.selection=null;
  for(const layer of state.layers) layer.visible=startsVisible(layer);
  if(!state.layers.some(l=>l.visible)) state.layers[0].visible=true;
  state.active=state.layers.find(l=>l.side===side&&l.kind==='Copper'&&l.visible)||state.layers.find(l=>l.visible);
  refresh();
}
function showToast(title,text,type='check',duration=4300) {
  clearTimeout(toastTimer);
  $('toast-icon').innerHTML=svg(type);$('toast-title').textContent=title;$('toast-text').textContent=text;
  $('toast').classList.toggle('error',type==='warning');$('toast').hidden=false;
  if(duration) toastTimer=setTimeout(()=>$('toast').hidden=true,duration);
}
function openDialog(title,type,content) {
  $('dialog-title').textContent=title;$('dialog-icon').innerHTML=svg(type);
  $('dialog-content').replaceChildren(...content);
  if(!$('dialog').open) $('dialog').showModal();
}

function updateLayerAssignment(original,index,override) {
  if(state.tab==='tools') state.tab='board';
  closeStackEditor=null;
  tools.reset(true);
  if(override) state.assignments.set(original,override);
  else state.assignments.delete(original);
  const previous=state.layers[index];
  const inner=state.layers.slice(0,index).filter(l=>l.kind==='Copper'&&l.side==='Inner').length;
  const layer=interpretLayer(original,override,index,inner);
  const changed=previous.kind!==layer.kind||previous.side!==layer.side;
  if(!changed||previous.visible!==startsVisible(previous)||!state.layers.some(l=>l.visible)) layer.visible=previous.visible;
  layer.opacity=previous.opacity;
  state.layers[index]=layer;
  if(state.active===previous) state.active=layer;
  if(state.selection?.layer===previous) state.selection=null;
  else if(state.selection) delete state.selection.flashDetails;
  state.summary=state.layers.some(l=>l.manualAssignment)?null:state.step.summary;
  viewer.reset(state.layers,state.board.backdrop,{fit:false,stepIndex:state.board.boards.indexOf(state.step)});
  refresh();
  const button=$('layers').querySelector('[data-action="assign-layer"][data-layer="'+index+'"]');
  (button||$('layer-search')).focus();
  setStatus((override?'Assignment updated · ':'Automatic assignment restored · ')+layer.name);
}

function setAssignmentOptions(select,choices,value) {
  select.replaceChildren(...Array.from(choices,([key,text])=>{
    const option=node('option',null,text);option.value=key;return option;
  }));
  select.value=value;
}

function assignmentField(label,choices,value) {
  const field=node('label','assignment-field'), select=node('select');
  setAssignmentOptions(select,choices,value);
  field.append(node('span',null,label),select);
  return {field,select};
}

function editLayerAssignment(button) {
  const index=Number(button.dataset.layer), layer=state.layers[index], original=state.step.layers[index];
  const assignments=state.assignments;
  const otherCopper=state.layers.filter(l=>l!==layer&&l.kind==='Copper'&&l.context!=='MISC');
  const bottom=state.step.layers.find(l=>l.side==='Bottom'&&l.context!=='MISC'&&copperLayerNumber(l)!==undefined);
  const copperCount=state.step.stackup?.copperCount??(bottom?copperLayerNumber(bottom):otherCopper.length+1);
  const lastInner=copperCount-1;
  const hasInner=lastInner>=2;
  const innerRange=lastInner===2?'L2':'L2–L'+lastInner;
  const save=node('button','button primary','Apply assignment');save.type='submit';
  const form=node('form','assignment-form');
  const groupChoices=layer.assignmentUnassigned?new Map([['','Choose a role'],...layerRoles]):layerRoles;
  const role=assignmentField('Layer role',groupChoices,layer.assignmentUnassigned?'':layer.kind);
  role.select.required=true;
  role.select.setAttribute('autofocus','');
  const side=assignmentField('Side',copperSides,copperSides.has(layer.side)?layer.side:'');
  const drillSpan=original.kind==='Drill'?original.span:'';
  const fields=node('div','assignment-fields');fields.append(role.field,side.field);
  const numberField=node('label','assignment-field assignment-number'), number=node('input');
  number.type='number';number.min='2';number.step='1';
  if(hasInner) number.max=String(lastInner);
  if(layer.kind==='Copper'&&layer.side==='Inner') number.value=copperLayerNumber(layer)??'';
  number.setAttribute('aria-describedby','copper-number-help');
  const hint=node('small',null,hasInner?innerRange+' for a '+copperCount+'-layer copper stack. L1 is top copper.':
    'This copper stack has no inner positions.');hint.id='copper-number-help';
  numberField.append(node('span',null,'Copper layer number (L#)'),number,hint);
  fields.append(numberField);
  const error=node('p','assignment-note');error.setAttribute('role','alert');error.hidden=true;
  const needsNumber=()=>role.select.value==='Copper'&&side.select.value==='Inner';
  function syncNumberField() {
    const inner=needsNumber();
    numberField.hidden=!inner;
    number.disabled=!inner||!hasInner;
    number.required=inner&&hasInner;
    save.disabled=inner&&!hasInner;
    error.hidden=true;
  }
  const manualSideOptions=kind=>kind==='Copper'?copperSides:requiresBoardFace(kind)?requiredBoardFaces:optionalBoardFaces;
  function syncRole() {
    const kind=role.select.value, previousSide=side.select.value;
    side.select.disabled=kind==='Drill'||kind==='Outline';
    side.select.required=requiresBoardFace(kind);
    if(side.select.disabled) {
      const label=kind==='Outline'?'Whole board':drillSpan?'From drill span':'Unspecified';
      setAssignmentOptions(side.select,[['',label]],'');
    } else {
      const choices=manualSideOptions(kind);
      setAssignmentOptions(side.select,choices,choices.has(previousSide)?previousSide:'');
    }
    syncNumberField();
  }
  syncRole();
  role.select.addEventListener('change',syncRole);
  side.select.addEventListener('change',syncNumberField);
  number.addEventListener('input',()=>{error.hidden=true;});

  const properties=node('dl','property-list');
  const source=assignmentSource(original);
  const automatic=[[layer.manualAssignment?'Automatic assignment':'Current assignment',classification(original)||original.format]];
  if(source) automatic.push(['Role identified from',source]);
  const sideSource=original.span&&original.side?'Drill span metadata':original.assignmentSideSource;
  if(original.side&&sideSource&&sideSource!==source) automatic.push(['Side identified from',sideSource]);
  if(original.kind==='Drill'&&original.from&&original.to) automatic.push(['Drill span',original.from+' → '+original.to]);
  if(original.fileFunction) automatic.push(['Gerber file function',original.fileFunction]);
  details(properties,automatic);
  const issues=[...(original.assignmentIssues||[])];
  if(original.assignmentUnassigned) issues.push('Bareboard could not identify a layer role.');
  else if(requiresBoardFace(original.kind)&&original.side&&!boardFaces.has(original.side)) issues.push('Choose Top or Bottom for this layer.');
  else if(!original.side&&sidedRoles.includes(original.kind)) issues.push('Bareboard could not identify the board side.');
  if(unnumberedInner(original)) issues.push('Bareboard could not identify this inner copper layer’s position.');
  const notices=issues.map(issue=>node('p','assignment-note',issue));

  const apply=(override)=>{
    $('dialog').close();
    if(state.assignments===assignments&&state.step.layers[index]===original) updateLayerAssignment(original,index,override);
  };
  const controls=node('div','assignment-controls');
  const occupied=n=>n===undefined?undefined:otherCopper.find(l=>copperLayerNumber(l)===n);
  const showError=message=>{error.textContent=message;error.hidden=false;};
  if(layer.manualAssignment) {
    const reset=node('button','button secondary','Reset to automatic');reset.type='button';
    reset.addEventListener('click',()=>{
      const conflict=occupied(copperLayerNumber(original));
      if(conflict?.manualAssignment) showError('Change the assignment for '+conflict.name+' before restoring '+copperLabel(original)+'.');
      else apply(null);
    });
    controls.append(reset);
  }
  controls.append(save);
  form.append(fields,error,controls);
  form.addEventListener('submit',event=>{
    event.preventDefault();
    const kind=role.select.value, selectedSide=side.select.value;
    if(!side.select.disabled&&(!manualSideOptions(kind).has(selectedSide)||requiresBoardFace(kind)&&!selectedSide)) {
      return showError(requiresBoardFace(kind)?'Choose Top or Bottom.':'Choose a side from the list.');
    }
    const face=kind==='Drill'?(drillSpan?original.side:''):kind==='Outline'?'':selectedSide;
    let copperNumber;
    if(needsNumber()) {
      copperNumber=Number(number.value);
      if(!hasInner) return showError('This copper stack has no inner positions.');
      if(!Number.isSafeInteger(copperNumber)||copperNumber<2||copperNumber>lastInner) {
        return showError('Enter an inner layer number in '+innerRange+'.');
      }
      const conflict=occupied(copperNumber);
      if(conflict) return showError('L'+copperNumber+' is already assigned to '+conflict.name+'.');
    } else if(kind==='Copper') copperNumber=face==='Top'?1:face===original.side?copperLayerNumber(original):undefined;
    apply({kind,side:face,copperNumber});
  });
  openDialog('Change layer assignment','sliders',[node('h3','assignment-name',layer.name),properties,...notices,form]);
}

function showPrivacy() {
  const content=[
    node('p',null,'Bareboard reads and renders your design files on this device. It never uploads the files, their names, or board geometry.')
  ];
  if(window.chrome?.webview) content.push(
    node('p',null,'The viewer is built into the Windows app. You can open and inspect boards offline.')
  );
  else content.push(
    node('h3',null,'When Bareboard is hosted'),
    node('p',null,'The host serves the viewer and may log the page request, including your IP address. Use a trusted copy of Bareboard, since a host can change the code it serves.'),
    node('h3',null,'Using Bareboard offline'),
    node('p',null,'The standalone HTML contains everything Bareboard needs to open and inspect a board. You can open a trusted copy with your device disconnected from the network.')
  );
  openDialog('File privacy','shield',content);
}

function help() {
  const shortcuts=[['Open files','Ctrl / ⌘ O'],['Filter layers','/'],['Feature / Net / Component','V / N / C'],['Pan / Measure','H / M'],['Fit board / Toggle grid','F / G'],['Zoom / Pan','+ − / Arrow keys'],['Cancel measurement or selection','Esc']];
  const keyboard=shortcuts.map(([t,k])=>{const row=node('div','shortcut-row');row.append(node('span',null,t),node('kbd',null,k));return row;});
  const folder=node('button','button secondary','Open ODB++ folder');folder.type='button';folder.dataset.action='folder';
  const demoButton=node('button','button secondary','Reload demo board');demoButton.type='button';demoButton.dataset.action='demo';demoButton.style.marginLeft='8px';
  openDialog('Bareboard 1.1.1 · Viewer help','help',[
    node('h3',null,'Files you can open'),
    node('p',null,'Open loose Gerber and Excellon layers together, a ZIP of fabrication files, an ODB++ ZIP/TGZ/TAR or folder, IPC-2581 XML, or an IPC-D-356 netlist.'),
    node('p',null,'Import warnings flag geometry that may be missing or approximate. Use the board view for inspection and measurements.'),
    node('h3',null,'Board appearance'),
    node('p',null,'Realistic uses green mask, copper, gray paste and an FR-4-style laminate preview. Hide the solder mask or lower its opacity to inspect the copper underneath. Hide paste to inspect the pads it covers. All overlays both sides. A closed board profile is needed to shade the full laminate area.'),
    node('h3',null,'Selection'),node('p',null,'Use the arrow beside the selection button to choose Feature, Net or Component. Click a footprint or connection to inspect it. In Selection, follow a net or component name to switch modes, or use the target button to zoom to a pin.'),
    node('p',null,'Press N and click a named net, or search Tools → Nets. In Selection, choose Overview for connections, Impedance for trace colours and path measurements, Skew to compare channels or Power to model DC sources and loads.'),
    folder,demoButton,node('h3',null,'Keyboard shortcuts'),...keyboard,
    node('h3',null,'Inspection tools'),node('p',null,'Open Tools to find components and nets, inspect drills, measure manufacturing dimensions, cut a cross-section or compare two board revisions. Press M to measure. Hold Alt for a free point. Escape cancels the current pick or clears a highlight. Export saves a PNG locally.')
  ]);
}
function finishImport() {
  worker?.terminate();worker=null;
  if(workerURL) URL.revokeObjectURL(workerURL);
  workerURL=null;importing=false;document.body.removeAttribute('aria-busy');
}
function importFiles(files,drillOverrides) {
  if(!files.length) return;
  const retained=new Map();
  if(drillOverrides) for(const step of state.board.boards) for(const layer of step.layers) {
    if(layer.entryIndex!==undefined&&state.assignments.has(layer)) retained.set(layer.entryIndex,state.assignments.get(layer));
  }
  finishImport();
  importing=true;document.body.setAttribute('aria-busy','true');
  setStatus('Reading files…');
  showToast('Opening board',plural(files.length,'file')+' selected.','upload',0);
  try {
    const bundled = $('worker-source')?.textContent;
    if(bundled) workerURL=URL.createObjectURL(new Blob([bundled],{type:'text/javascript'}));
    worker=new Worker(workerURL||new URL('./worker.js',document.baseURI),{type:bundled?'classic':'module'});
    worker.onmessage=({data})=>{
      const imported=data.board&&makeRenderWorker?worker:null;
      if(imported) {
        imported.onmessage=imported.onerror=null;
        worker=null; // Ownership passes to the render queue.
      }
      finishImport();
      if(data.error) {setStatus('Import could not open these files');showToast('Could not open board',data.error,'warning',0);return;}
      if(drillOverrides&&data.board.boards.some(b=>b.name===state.step.name)) data.board.initial=state.step.name;
      installBoard(data.board,imported,files,retained);
      const warnings=data.board.warnings?.length;
      showToast('Board opened',data.board.name+' · '+plural(state.layers.length,'layer')+(warnings?' · '+plural(warnings,'warning'):''));
    };
    worker.onerror=()=>{
      finishImport();setStatus('Import could not start');showToast('Could not start the import worker','Reopen Bareboard in a current desktop build or in Chromium, Firefox or Safari.','warning',0);
    };
    worker.postMessage({files,drillOverrides});
  } catch(error) {
    finishImport();setStatus('Import could not start');showToast('Could not open board',error.message,'warning',0);
  }
}
$('files').addEventListener('change',e=>{importFiles([...e.target.files]);e.target.value='';});
$('layer-search').addEventListener('input',renderLayers);
$('steps').addEventListener('change',event=>{installStep(event.target.value);setStatus('Viewing '+sceneName);});
$('opacity').addEventListener('input',event=>{
  if(!state.active) return;
  state.active.opacity=Number(event.target.value)/100;
  $('opacity-value').textContent=event.target.value+'%';viewer.schedule();
});

function setAllLayersVisible(visible) {
  for(const layer of state.layers) layer.visible=visible;
  state.solo=false;
  if(!visible) state.selection=null;
  refresh();
}

const run={
  open:()=>$('files').click(),
  folder:()=>{$('dialog').close();pickFolder($('folder'),importFiles,showToast);},
  privacy:showPrivacy,
  help, close:()=>$('dialog').close(),
  dismiss:()=>{if(importing){finishImport();setStatus('Import cancelled');}$('toast').hidden=true;},
  demo:()=>{finishImport();$('dialog').close();$('toast').hidden=true;installBoard(demo);},
  'layer-menu':()=>{$('layer-menu').hidden=!$('layer-menu').hidden;$('layer-actions').setAttribute('aria-expanded',String(!$('layer-menu').hidden));},
  'toggle-all-layers':()=>setAllLayersVisible(!state.layers.some(layerIsVisible)),
  'show-all':()=>setAllLayersVisible(true),
  'hide-all':()=>setAllLayersVisible(false),
  'assign-layer':editLayerAssignment,
  'toggle-layer':b=>{
    const l=state.layers[Number(b.dataset.layer)];
    l.visible=state.solo?l!==state.active:!l.visible;
    state.solo=false;
    if(state.selection&&!state.selection.layer.visible) state.selection=null;
    refresh();
  },
  'active-layer':b=>{state.active=state.layers[Number(b.dataset.layer)];if(state.solo) state.selection=null;leaveTab();state.tab='board';refresh();},
  top:()=>changeSide('Top'),bottom:()=>changeSide('Bottom'),all:()=>changeSide('All'),
  realistic:()=>{state.realistic=true;refresh();},
  'layer-colors':()=>{state.realistic=false;refresh();},
  select:()=>setTool('select'),pan:()=>setTool('pan'),measure:()=>setTool('measure'),
  'tools-tab':()=>tools.open(),
  export:tools.exportDialog,
  'board-tab':()=>switchTab('board'),
  'stackup-tab':()=>switchTab('stackup'),
  'selection-tab':tools.showSelection,
  fit:()=>{wheel.reset();viewer.fit();refreshStatus();},
  grid:()=>{state.grid=!state.grid;refreshTool();viewer.schedule();},
  'zoom-in':()=>{viewer.zoom(1.28);refreshStatus();},'zoom-out':()=>{viewer.zoom(1/1.28);refreshStatus();},
  metric:()=>setUnits('mm'),imperial:()=>setUnits('in'),mil:()=>setUnits('mil'),
  solo:b=>{
    const layer=state.layers[Number(b.dataset.layer)];
    state.solo=!state.solo||state.active!==layer;
    state.active=layer;
    if(state.solo&&state.selection?.layer!==layer) state.selection=null;
    if(!state.solo&&state.selection?.layer===layer&&!layer.visible) state.selection=null;
    refresh();
  },
  warnings:()=>importReview({state,profile:viewer.profile,classification,hasAssignmentIssue,editLayerAssignment,openDialog,
    reload:overrides=>{$('dialog').close();importFiles(state.files,overrides);}}),
  inspector:()=>{
    if(matchMedia('(max-width:850px)').matches) workspace.classList.toggle('inspector-overlay');
    else workspace.classList.toggle('inspector-hidden');
  },
  layers:()=>{
    if(matchMedia('(max-width:620px)').matches) workspace.classList.toggle('layers-overlay');
    else workspace.classList.toggle('layers-hidden');
  }
};
function leaveTab() {
  if(state.tab==='tools') tools.leave();
  else {
    tools.stopTrace();
    if(state.tab==='selection') tools.selection.suspend();
  }
}
function switchTab(tab) {
  leaveTab();
  state.tab=tab;renderInspector();refreshTool();
}
function closeLayerMenu() {$('layer-menu').hidden=true;$('layer-actions').setAttribute('aria-expanded','false');}
document.addEventListener('click',event=>{
  const b=event.target.closest('button[data-action]');
  if(b?.dataset.action!=='layer-menu'&&!event.target.closest('.layer-menu')) closeLayerMenu();
  if(b) {run[b.dataset.action]?.(b);if(b.closest('.layer-menu'))closeLayerMenu();}
});
document.addEventListener('keydown',event=>{
  if($('dialog').open) return;
  if((event.ctrlKey||event.metaKey)&&event.key.toLowerCase()==='o') {event.preventDefault();run.open();return;}
  if(event.ctrlKey||event.metaKey||event.altKey) return;
  if(event.key==='Escape'&&closeStackEditor) return closeStackEditor();
  if(event.key==='Escape'&&event.target.closest('#selection-details input[type=search]')&&!event.target.value) canvas.focus();
  else if(/^(INPUT|SELECT|TEXTAREA)$/.test(event.target.tagName)) return;
  if(event.key==='Escape'&&!modeMenu.hidden) {toggleModes(false);options.focus();return;}
  const mode=selectionModes.find(m=>m.key===event.key.toUpperCase());
  if(mode) {event.preventDefault();selectMode(mode.id);return;}
  const shortcut={'h':'pan','m':'measure','g':'grid','f':'fit','+':'zoom-in','=':'zoom-in','-':'zoom-out'}[event.key.toLowerCase()];
  if(shortcut) {event.preventDefault();toggleModes(false);run[shortcut]();}
  else if(event.key==='/') {event.preventDefault();if(matchMedia('(max-width:620px)').matches)workspace.classList.add('layers-overlay');$('layer-search').focus();}
  else if(event.key==='Escape') {tools.cancelPoint();state.measure=[];state.selection=null;closeLayerMenu();renderInspector();refreshTool();viewer.schedule();}
  else if(event.key.startsWith('Arrow')&&!event.target.closest('button')) {
    const delta={ArrowLeft:[35,0],ArrowRight:[-35,0],ArrowUp:[0,35],ArrowDown:[0,-35]}[event.key];
    if(delta){event.preventDefault();viewer.pan(...delta);}
  }
});

const pointers=new Map();
let drag=null, pinch=null, dragDepth=0;
const tooltip=boardTooltip(canvas,p=>{
  if(importing||closeStackEditor||tools.cutting||state.tool!=='select'||$('dialog').open) return;
  const tip=tools.hover(p);
  return tip.hit?featureTooltip(tip.hit,length,apertureSize):tip.title?tip:null;
});
const pointOnCanvas=event=>{const r=canvas.getBoundingClientRect();return [event.clientX-r.left,event.clientY-r.top];};
const midpoint=(a,b)=>[(a[0]+b[0])/2,(a[1]+b[1])/2];
const distance=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1]);
canvas.addEventListener('wheel',e=>{
  e.preventDefault();
  const native=!!(window.bareboardWheel||window.chrome?.webview);
  const delta=wheel.delta(e,native);
  if(!delta) return;
  viewer.zoom(Math.exp(-delta*.005),...pointOnCanvas(e));
  refreshStatus();
},{passive:false});
canvas.addEventListener('pointerleave',wheel.reset);
window.addEventListener('blur',wheel.reset);
canvas.addEventListener('pointerdown',e=>{
  if(e.button>2)return;
  e.preventDefault();
  const p=pointOnCanvas(e);
  canvas.setPointerCapture(e.pointerId);
  pointers.set(e.pointerId,p);
  if(pointers.size===2) {const [a,b]=pointers.values();pinch={mid:midpoint(a,b),length:distance(a,b)};drag=null;}
  else if(pointers.size===1) drag={first:p,last:p,moved:false,forcePan:e.button!==0||state.tool==='pan'};
});
canvas.addEventListener('pointermove',e=>{
  const p=pointOnCanvas(e);
  if(pointers.has(e.pointerId)) pointers.set(e.pointerId,p);
  if(pinch&&pointers.size>=2) {
    const [a,b]=pointers.values(), mid=midpoint(a,b), len=distance(a,b);
    viewer.pan(mid[0]-pinch.mid[0],mid[1]-pinch.mid[1]);
    viewer.zoom(len/Math.max(1,pinch.length),...mid);
    pinch={mid,length:len};
  } else if(drag) {
    if(drag.moved||distance(p,drag.first)>3) {
      drag.moved=true;canvas.dataset.dragging='true';viewer.pan(p[0]-drag.last[0],p[1]-drag.last[1]);drag.last=p;
    }
  }
  state.cursor=viewer.world(...p);refreshStatus();
  if(!drag&&!pinch&&!e.buttons&&e.pointerType!=='touch') tooltip.move(p);
  if(state.tool==='measure'||tools.cutting) tools.pointer(state.cursor,e.altKey);
});
function clickBoard(p,alt) {
  if(closeStackEditor) return;
  if(!tools.clicked(p,alt)) tools.pick(p);
  viewer.schedule();
}
function endPointer(e) {
  if(!pointers.has(e.pointerId)) return;
  pointers.delete(e.pointerId);
  if(!pinch&&drag&&!drag.moved&&!drag.forcePan&&e.type==='pointerup') clickBoard(pointOnCanvas(e),e.altKey);
  if(!pointers.size) pinch=null;
  drag=null;delete canvas.dataset.dragging;
}
canvas.addEventListener('pointerup',endPointer);canvas.addEventListener('pointercancel',endPointer);
canvas.addEventListener('lostpointercapture',endPointer);
canvas.addEventListener('contextmenu',e=>e.preventDefault());
canvas.addEventListener('pointerleave',()=>{state.cursor=null;state.snap=null;refreshStatus();if(state.measure.length||state.tool==='measure'||tools.cutting)viewer.schedule();});
$('minimap').addEventListener('pointerdown',e=>{
  const el=$('minimap'),r=el.getBoundingClientRect();
  viewer.miniPan((e.clientX-r.left)*el.width/r.width,(e.clientY-r.top)*el.height/r.height);
});
window.addEventListener('dragenter',e=>{
  if(!e.dataTransfer.types.includes('Files'))return;
  e.preventDefault();dragDepth++;$('drop-overlay').hidden=false;
});
window.addEventListener('dragover',e=>{if(e.dataTransfer.types.includes('Files')){e.preventDefault();e.dataTransfer.dropEffect='copy';}});
window.addEventListener('dragleave',()=>{if(--dragDepth<=0){dragDepth=0;$('drop-overlay').hidden=true;}});
window.addEventListener('drop',e=>{
  e.preventDefault();dragDepth=0;$('drop-overlay').hidden=true;
  const files=[...e.dataTransfer.files];if(files.length)importFiles(files);
});
new ResizeObserver(()=>{tooltip.hide();viewer.resize();refreshStatus();}).observe(viewport);
installBoard(demo);
viewer.resize();refreshStatus();
