import {demo} from './demo.js';
import {svg} from './icons.js';
import {Viewer} from './viewer.js';
import {materialInverted, materialSwatches} from './materials.js';
import {drillReachesCopper, holeDimensions, holeType, placedFlash, summarizeBoard} from './board-details.js';

const $=id=>document.getElementById(id);
const actions=name=>[...document.querySelectorAll('[data-action="'+name+'"]')];
const press=(name,on)=>actions(name).forEach(b=>b.setAttribute('aria-pressed',String(on)));
const node=(tag,cls,text)=>{const el=document.createElement(tag);if(cls) el.className=cls;if(text!==undefined)el.textContent=text;return el;};
const countFormat=new Intl.NumberFormat();
const state={board:demo,layers:[],active:null,viewSide:'Top',realistic:true,tab:'board',tool:'select',grid:true,units:'mm',solo:false,selection:null,measure:[],cursor:null};
const canvas=$('board'), viewport=$('viewport'), workspace=document.querySelector('.workspace');
const makeRenderWorker=typeof Worker==='function'&&typeof OffscreenCanvas==='function'?()=>{
  const source=$('render-worker-source')?.textContent;
  if(!source) return new Worker(new URL('./render-worker.js',document.baseURI),{type:'module'});
  const url=URL.createObjectURL(new Blob([source],{type:'text/javascript'}));
  try {return new Worker(url);} finally {URL.revokeObjectURL(url);}
}:null;
const viewer=new Viewer(canvas,$('minimap'),()=>state,makeRenderWorker);
let worker=null,workerURL=null,toastTimer,sceneName='',importing=false;

for(const el of document.querySelectorAll('[data-icon]')) el.innerHTML=svg(el.dataset.icon);
const count=l=>l.features.length;
const n=(v,precision=0)=>Number.isFinite(v)?v.toFixed(precision):'—';
const length=(v,precision=3)=>n(v/(state.units==='in'?25.4:1),state.units==='in'?precision+1:precision)+' '+state.units;
const dimensionPair=(w,h)=>length(w).split(' ')[0]+' × '+length(h);
const position=(p,d=3)=>p.map(v=>n(v/(state.units==='in'?25.4:1),state.units==='in'?4:d));
const plural=(number,singular,more=singular+'s')=>countFormat.format(number)+' '+(number===1?singular:more);
const classification=l=>[l.side,l.kind].filter(Boolean).join(' · ');
function startsVisible(l) {
  if(l.kind==='Components'||l.kind==='Netlist'||l.kind==='Other'||l.context==='MISC'||l.toolpath) return false;
  if(state.viewSide==='All') return true;
  return l.side!==(state.viewSide==='Bottom'?'Top':'Bottom')&&l.side!=='Inner';
}
const colors={Top:'#4aca96',Bottom:'#6b91d4',Inner:'#c37ebc','Solder mask':'#ad86eb',Silkscreen:'#d5e6cc',Drill:'#e6af69',Outline:'#66d4be',Paste:'#d7bd84',Components:'#83b4e7',Netlist:'#f69ac2',Other:'#9eabc4'};
const innerColors=['#bd91ed','#e2a764','#76bfc5','#da84aa','#8f9ee8'];
function setStatus(text) { $('status').textContent=text; }

function installBoard(board) {
  state.board=board;
  state.viewSide='Top'; state.solo=false; state.tab='board';
  viewer.view.flip=false;
  $('project-name').textContent=board.name;
  $('project-name').title=board.name;
  $('board-title').textContent=board.name;
  $('layer-search').value='';
  $('step-picker').hidden=board.boards.length<2;
  $('step-label').textContent=board.boards.some(b=>b.format&&b.format!==board.format)?'Board data':'Board step';
  $('steps').replaceChildren(...board.boards.map(b=>{const o=node('option',null,b.name);o.value=b.name;return o;}));
  $('steps').value=board.initial;
  installStep(board.initial);
  setStatus(board.demo?'Demo board ready':'Board loaded locally');
}

function installStep(name) {
  sceneName=name;
  state.solo=false;
  const board=state.board.boards.find(b=>b.name===name) || state.board.boards[0];
  state.step=board;
  board.summary??=summarizeBoard(board.layers);
  const format=board.format||state.board.format;
  $('project-format').textContent=state.board.demo?'DEMO':format.toUpperCase();
  $('board-subtitle').textContent=state.board.demo?'Gerber demo project':format+' manufacturing data';
  let inner=0;
  state.layers=board.layers.map((l,index)=>({
    ...l,index,visible:startsVisible(l),opacity:1,
    color:l.kind==='Copper'?(l.side==='Inner'?innerColors[inner++%innerColors.length]:colors[l.side]||'#51cca5'):colors[l.kind]||colors.Other
  }));
  if(!state.layers.some(l=>l.visible)) state.layers[0].visible=true;
  state.active=state.layers.find(l=>l.visible&&l.kind==='Copper')||state.layers.find(l=>l.visible)||state.layers[0];
  state.selection=null;state.measure=[];state.cursor=null;
  viewer.reset(state.layers,state.board.backdrop);
  refresh();
}
function swatch(layer) {
  const el=node('span','swatch');el.style.setProperty('--swatch',state.realistic?(materialSwatches[layer.kind]||layer.color):layer.color);el.setAttribute('aria-hidden','true');return el;
}

function renderLayers() {
  const term=$('layer-search').value.trim().toLowerCase(), list=$('layers');
  const focused=document.activeElement;
  const previous=focused?.dataset.layer, kind=focused?.dataset.action;
  const matching=state.layers.filter(l=>!term||(l.name+' '+classification(l)+' '+l.format).toLowerCase().includes(term));
  $('layer-count').textContent=state.layers.length;
  $('visible-count').textContent=state.layers.filter(l=>state.solo?l===state.active:l.visible).length+' visible';
  list.replaceChildren(...matching.map(l=>{
    const isolated=state.solo&&l===state.active;
    const visible=state.solo?isolated:l.visible;
    const row=node('div','layer-row'+(l===state.active?' active':'')+(visible?'':' off'));
    const name=node('button','layer-name');name.type='button';name.dataset.action='active-layer';name.dataset.layer=l.index;
    name.setAttribute('aria-pressed',String(l===state.active));
    name.append(swatch(l));
    const labels=node('span');labels.append(node('strong',null,l.name),node('small',null,classification(l)||l.format));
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
    buttons.append(solo,eye);row.append(name,buttons);return row;
  }));
  if(!matching.length) list.append(node('p','empty-layer','No matching layers.'));
  if(previous!==undefined) list.querySelector('[data-layer="'+previous+'"][data-action="'+kind+'"]')?.focus({preventScroll:true});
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
function renderStackup(pane) {
  const {stackup,summary}=state.step;
  const {widths,drills}=summary;
  const copper=state.layers.filter(l=>l.kind==='Copper'&&l.context!=='MISC');
  const copperNumber=l=>Number(/^Copper,L(\d+),/i.exec(l.fileFunction)?.[1]);
  const artworkOrder=copper.every(l=>Number.isFinite(copperNumber(l)))?copper.sort((a,b)=>copperNumber(a)-copperNumber(b)):copper;
  const rows=stackup?.rows?.length?stackup.rows:artworkOrder;
  const b=viewer.bounds;
  const properties=node('dl','property-list');
  const params=[['Board size',dimensionPair(b[2]-b[0],b[3]-b[1])],['Copper layers',String(copper.length)]];
  params.push(['Board thickness',stackup?.thickness>0?length(+stackup.thickness):'Unavailable']);
  if(typeof stackup?.finish==='string'&&stackup.finish) params.push(['Finish',stackup.finish]);
  if(widths.length) params.push(['Narrowest drawn trace',length(Math.min(...widths.map(l=>l.width)))]);
  details(properties,params);
  pane.replaceChildren(node('h3','section-title','BOARD PARAMETERS'),properties);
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
  pane.append(node('div','section-rule'),node('h3','section-title',stackup?.rows?.length?'LAYER STACKUP':'COPPER ARTWORK'));
  if(stackup?.rows?.length) {
    pane.append(node('p','inspection-note',stackup.source+' · Exported order'));
  } else {
    pane.append(node('p','inspection-note','No material stackup in this export. The list shows the imported copper artwork.'));
  }
  if(rows.length) pane.append(inspectionList(rows.map(l=>{
    const kind=l.kind?.toLowerCase();
    const color=kind==='copper'?materialSwatches.Copper:kind==='dielectric'?materialSwatches.Laminate:
      /mask|coverlay/.test(kind)?materialSwatches['Solder mask']:'#8495b0';
    return {name:l.name,description:[l.side,l.kind,l.material,l.group].filter(Boolean).join(' · '),color,
      value:l.thickness>0?length(+l.thickness):l.copperWeight>0?n(l.copperWeight,3)+' oz/ft²':'—'};
  }),true));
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
function renderInspector() {
  $('board-pane').hidden=state.tab!=='board';
  const pane=$('feature-pane');
  pane.hidden=state.tab!=='feature';
  $('stackup-pane').hidden=state.tab!=='stackup';
  for(const tab of ['board','stackup','feature']) press(tab+'-tab',state.tab===tab);
  if(state.tab==='stackup') {renderStackup($('stackup-pane'));return;}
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
  $('warnings-button').hidden=!warnings;
  $('warning-count').textContent=plural(warnings,'import warning');
  if(state.tab!=='feature') return;
  pane.replaceChildren();
  const select=state.selection;
  if(!select) {pane.append(node('p','feature-placeholder','Choose the inspect tool and click a pad, trace, drill hit or other board feature.'));return;}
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
  press('grid',state.grid);
  canvas.dataset.tool=state.tool;
  const text=$('tool-message');text.hidden=state.tool!=='measure';
  text.textContent=state.measure.length===1?'Click the second point':state.measure.length===2?'Click to start another measurement':'Click the first point';
}
function refresh() {
  renderLayers();renderInspector();refreshTool();refreshStatus();
  press('realistic',state.realistic);press('layer-colors',!state.realistic);
  for(const side of ['Top','Bottom','All']) press(side.toLowerCase(),side===state.viewSide);
  $('status-features').textContent=plural(state.layers.reduce((sum,l)=>sum+count(l),0),'feature');
  viewer.schedule();
}
function setTool(tool) {
  state.tool=tool;
  if(tool!=='measure') state.measure=[];
  refreshTool();viewer.schedule();
}
function setUnits(units) {
  if(state.units===units) return;
  state.units=units;
  press('metric',units==='mm');press('imperial',units==='in');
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
function help() {
  const shortcuts=[['Open files','Ctrl / ⌘ O'],['Filter layers','/'],['Inspect / Pan / Measure','V / H / M'],['Fit board / Toggle grid','F / G'],['Zoom / Pan','+ − / Arrow keys'],['Cancel measurement or selection','Esc']];
  const keyboard=shortcuts.map(([t,k])=>{const row=node('div','shortcut-row');row.append(node('span',null,t),node('kbd',null,k));return row;});
  const folder=node('button','button secondary','Open ODB++ folder');folder.type='button';folder.dataset.action='folder';
  const demoButton=node('button','button secondary','Reload demo board');demoButton.type='button';demoButton.dataset.action='demo';demoButton.style.marginLeft='8px';
  openDialog('Viewer help','help',[
    node('h3',null,'Files you can open'),
    node('p',null,'Open loose Gerber and Excellon layers together, a ZIP of fabrication files, an ODB++ ZIP/TGZ/TAR or folder, IPC-2581 XML, or an IPC-D-356 netlist.'),
    node('p',null,'Import warnings flag geometry that may be missing or approximate. Use the board view for inspection and measurements.'),
    node('h3',null,'Board appearance'),
    node('p',null,'Realistic uses green mask, copper, gray paste and an FR-4-style laminate preview. Hide the solder mask or lower its opacity to inspect the copper underneath. Hide paste to inspect the pads it covers. All overlays both sides. A closed board profile is needed to shade the full laminate area.'),
    folder,demoButton,node('h3',null,'Keyboard shortcuts'),...keyboard
  ]);
}
function finishImport() {
  worker?.terminate();worker=null;
  if(workerURL) URL.revokeObjectURL(workerURL);
  workerURL=null;importing=false;document.body.removeAttribute('aria-busy');
}
function importFiles(files) {
  if(!files.length) return;
  finishImport();
  importing=true;document.body.setAttribute('aria-busy','true');
  setStatus('Reading files locally…');
  showToast('Opening board',plural(files.length,'file')+' selected.','upload',0);
  try {
    const bundled = $('worker-source')?.textContent;
    if(bundled) workerURL=URL.createObjectURL(new Blob([bundled],{type:'text/javascript'}));
    worker=new Worker(workerURL||new URL('./worker.js',document.baseURI),{type:bundled?'classic':'module'});
    worker.onmessage=({data})=>{
      finishImport();
      if(data.error) {setStatus('Import could not open these files');showToast('Could not open board',data.error,'warning',0);return;}
      installBoard(data.board);
      const warnings=data.board.warnings?.length;
      showToast('Board opened',data.board.name+' · '+plural(state.layers.length,'layer')+(warnings?' · '+plural(warnings,'warning'):''));
    };
    worker.onerror=()=>{
      finishImport();setStatus('Import could not start');showToast('Could not start the import worker','Open the built index.html in a current Chromium, Firefox or Safari browser.','warning',0);
    };
    worker.postMessage({files});
  } catch(error) {
    finishImport();setStatus('Import could not start');showToast('Could not open board',error.message,'warning',0);
  }
}
for(const id of ['files','folder']) $(id).addEventListener('change',e=>{importFiles([...e.target.files]);e.target.value='';});
$('layer-search').addEventListener('input',renderLayers);
$('steps').addEventListener('change',event=>{installStep(event.target.value);setStatus('Viewing '+sceneName);});
$('opacity').addEventListener('input',event=>{
  if(!state.active) return;
  state.active.opacity=Number(event.target.value)/100;
  $('opacity-value').textContent=event.target.value+'%';viewer.schedule();
});

const run={
  open:()=>$('files').click(),
  folder:()=>{$('dialog').close();$('folder').click();},
  help, close:()=>$('dialog').close(),
  dismiss:()=>{if(importing){finishImport();setStatus('Import cancelled');}$('toast').hidden=true;},
  demo:()=>{finishImport();$('dialog').close();$('toast').hidden=true;installBoard(demo);},
  'layer-menu':()=>{$('layer-menu').hidden=!$('layer-menu').hidden;$('layer-actions').setAttribute('aria-expanded',String(!$('layer-menu').hidden));},
  'show-all':()=>{for(const l of state.layers) l.visible=true;state.solo=false;refresh();},
  'hide-all':()=>{for(const l of state.layers) l.visible=false;state.solo=false;state.selection=null;refresh();},
  'toggle-layer':b=>{
    const l=state.layers[Number(b.dataset.layer)];
    l.visible=state.solo?l!==state.active:!l.visible;
    state.solo=false;
    if(state.selection&&!state.selection.layer.visible) state.selection=null;
    refresh();
  },
  'active-layer':b=>{state.active=state.layers[Number(b.dataset.layer)];if(state.solo) state.selection=null;state.tab='board';refresh();},
  top:()=>changeSide('Top'),bottom:()=>changeSide('Bottom'),all:()=>changeSide('All'),
  realistic:()=>{state.realistic=true;refresh();},
  'layer-colors':()=>{state.realistic=false;refresh();},
  select:()=>setTool('select'),pan:()=>setTool('pan'),measure:()=>setTool('measure'),
  'board-tab':()=>{state.tab='board';renderInspector();},
  'stackup-tab':()=>{state.tab='stackup';renderInspector();},
  'feature-tab':()=>{state.tab='feature';renderInspector();},
  fit:()=>{viewer.fit();refreshStatus();},
  grid:()=>{state.grid=!state.grid;refreshTool();viewer.schedule();},
  'zoom-in':()=>{viewer.zoom(1.28);refreshStatus();},'zoom-out':()=>{viewer.zoom(1/1.28);refreshStatus();},
  metric:()=>setUnits('mm'),imperial:()=>setUnits('in'),
  solo:b=>{
    const layer=state.layers[Number(b.dataset.layer)];
    state.solo=!state.solo||state.active!==layer;
    state.active=layer;
    if(state.solo&&state.selection?.layer!==layer) state.selection=null;
    if(!state.solo&&state.selection?.layer===layer&&!layer.visible) state.selection=null;
    refresh();
  },
  warnings:()=>{
    const list=node('ul');list.append(...state.board.warnings.map(w=>node('li',null,w)));
    openDialog('Import diagnostics','warning',[node('p',null,'Review these messages before relying on the rendered geometry.'),list]);
  },
  inspector:()=>{
    if(matchMedia('(max-width:850px)').matches) workspace.classList.toggle('inspector-overlay');
    else workspace.classList.toggle('inspector-hidden');
  },
  layers:()=>{
    if(matchMedia('(max-width:620px)').matches) workspace.classList.toggle('layers-overlay');
    else workspace.classList.toggle('layers-hidden');
  }
};
function closeLayerMenu() {$('layer-menu').hidden=true;$('layer-actions').setAttribute('aria-expanded','false');}
document.addEventListener('click',event=>{
  const b=event.target.closest('button[data-action]');
  if(b?.dataset.action!=='layer-menu'&&!event.target.closest('.layer-menu')) closeLayerMenu();
  if(b) {run[b.dataset.action]?.(b);if(b.closest('.layer-menu'))closeLayerMenu();}
});
document.addEventListener('keydown',event=>{
  if($('dialog').open) return;
  if((event.ctrlKey||event.metaKey)&&event.key.toLowerCase()==='o') {event.preventDefault();run.open();return;}
  if(event.ctrlKey||event.metaKey||event.altKey||/^(INPUT|SELECT|TEXTAREA)$/.test(event.target.tagName)) return;
  const shortcut={'v':'select','h':'pan','m':'measure','g':'grid','f':'fit','+':'zoom-in','=':'zoom-in','-':'zoom-out'}[event.key.toLowerCase()];
  if(shortcut) {event.preventDefault();run[shortcut]();}
  else if(event.key==='/') {event.preventDefault();if(matchMedia('(max-width:620px)').matches)workspace.classList.add('layers-overlay');$('layer-search').focus();}
  else if(event.key==='Escape') {state.measure=[];state.selection=null;closeLayerMenu();renderInspector();refreshTool();viewer.schedule();}
  else if(event.key.startsWith('Arrow')&&!event.target.closest('button')) {
    const delta={ArrowLeft:[35,0],ArrowRight:[-35,0],ArrowUp:[0,35],ArrowDown:[0,-35]}[event.key];
    if(delta){event.preventDefault();viewer.pan(...delta);}
  }
});

const pointers=new Map();
let drag=null, pinch=null, dragDepth=0;
const pointOnCanvas=event=>{const r=canvas.getBoundingClientRect();return [event.clientX-r.left,event.clientY-r.top];};
const midpoint=(a,b)=>[(a[0]+b[0])/2,(a[1]+b[1])/2];
const distance=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1]);
canvas.addEventListener('wheel',e=>{e.preventDefault();viewer.zoom(Math.exp(-Math.max(-90,Math.min(90,e.deltaY))*.005),...pointOnCanvas(e));refreshStatus();},{passive:false});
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
  if(state.tool==='measure'&&state.measure.length===1) viewer.schedule();
});
function clickBoard(p) {
  if(state.tool==='measure') {
    if(state.measure.length===2) state.measure=[];
    state.measure.push(viewer.world(...p));refreshTool();
  } else {
    state.selection=viewer.hit(...p)||null;
    state.tab='feature';
    if(state.selection&&matchMedia('(max-width:850px)').matches) workspace.classList.add('inspector-overlay');
    else if(state.selection) workspace.classList.remove('inspector-hidden');
    renderInspector();
  }
  viewer.schedule();
}
function endPointer(e) {
  if(!pointers.has(e.pointerId)) return;
  pointers.delete(e.pointerId);
  if(!pinch&&drag&&!drag.moved&&!drag.forcePan&&e.type==='pointerup') clickBoard(pointOnCanvas(e));
  if(!pointers.size) pinch=null;
  drag=null;delete canvas.dataset.dragging;
}
canvas.addEventListener('pointerup',endPointer);canvas.addEventListener('pointercancel',endPointer);
canvas.addEventListener('lostpointercapture',endPointer);
canvas.addEventListener('contextmenu',e=>e.preventDefault());
canvas.addEventListener('pointerleave',()=>{state.cursor=null;refreshStatus();if(state.measure.length===1)viewer.schedule();});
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
new ResizeObserver(()=>{viewer.resize();refreshStatus();}).observe(viewport);
installBoard(demo);
viewer.resize();refreshStatus();
