import {element,note,row,button,result,list} from './controls.js';
import {artworkOf,boundsOf,componentPicker,placementKey} from './inspection.js';
import {featureBounds,emptyBounds,union} from './model.js';
import {svg} from './icons.js';

export const selectionModes=[
  {id:'feature',name:'Inspect feature',icon:'cursor',key:'V'},
  {id:'net',name:'Select net',icon:'nets',key:'N'},
  {id:'component',name:'Select component',icon:'chip',key:'C'}
];

const accent='#73efcf';
const collator=new Intl.Collator(undefined,{numeric:true});
const sorted=rows=>[...rows].sort(([a],[b])=>collator.compare(a,b));
const link=(label,fn)=>button(label,fn,'link-button');
const layerName=l=>[l.side,l.name].filter(Boolean).join(' · ');

// Pads on copper, paste, mask and drill layers can describe the same pin.
// Keep one link per physical placement and prefer a named copper record.
export function connectionsFor(members,component) {
  const pins=new Map();
  const score=r=>(r.info.net?4:0)+(r.layer.kind==='Copper'?2:0)+(r.f.type==='flash'?1:0);
  for(const r of members) {
    const {component:ref,pin}=r.info;
    const label=component?pin:[ref,pin].filter(Boolean).join(' · ');
    if(!label) continue;
    const key=JSON.stringify([placementKey(r.parents),ref,pin]);
    const old=pins.get(key);
    if(!old||score(r)>score(old[1])) pins.set(key,[label,r]);
  }
  return sorted(pins.values());
}

export function selectionController({state,viewer,data,enter,refreshSelection,highlight,clearOverlay,focus,
  changeSide,open,run,cancel,showToast}) {
  const panel=document.getElementById('selection-details');
  const filters={parts:'',nets:''};
  let pickComponent,islands,islandList,pending,lastPick,traced=false,selected=false;
  function reset() {
    pickComponent=islands=islandList=pending=lastPick=null;
    filters.parts=filters.nets='';
    traced=selected=false;panel.replaceChildren();
  }
  function clear() {
    cancel();pending=lastPick=null;state.selection=null;selected=false;
    clearOverlay();panel.replaceChildren();
  }
  function browseButton(component) {
    return link(component?'Browse components':'Browse nets',()=>open(component?'parts':'nets'));
  }
  function render() {
    const feature=state.selectionMode==='feature';
    panel.hidden=feature;
    document.getElementById('feature-pane').hidden=!feature;
    if(feature||selected||panel.childElementCount) return;
    const component=state.selectionMode==='component';
    panel.append(element('h3','section-title',component?'COMPONENT':'NET'),
      note(component?'Click a footprint or pad to inspect its component.':
        'Click a pad, via or trace to highlight its net. Unnamed copper is traced on first click.'),
      browseButton(component));
  }
  function activate(mode=state.selectionMode) {
    if(mode!==state.selectionMode) clear();
    enter(mode);
    refreshSelection();
  }
  function heading(name,subtitle,icon) {
    selected=true;
    const card=element('section','board-card'),badge=element('span','board-card-icon'),title=element('div');
    badge.innerHTML=svg(icon);
    title.append(element('h3',null,name),element('p',null,subtitle));
    const close=button('',()=>{clear();refreshSelection();},'icon');
    close.innerHTML=svg('close');close.title='Clear selection (Esc)';close.setAttribute('aria-label','Clear selection');
    card.append(badge,title,close);panel.replaceChildren(card);
  }
  function locate(r) {
    const side=r.layer.side;
    if(['Top','Bottom'].includes(side)&&state.viewSide!==side) changeSide(side);
    focus(r.bounds);
    highlight([[accent,[artworkOf(r)]]],.6,r.bounds);
  }
  function pinRow([label,r],component) {
    const {net,component:ref}=r.info;
    const target=component?net:ref;
    const next=component?'net':'component';
    const linked=target&&(!component||data(true).nets.has(target));
    const line=element('div','pin-row');
    const b=button('',()=>linked?choose(next,target,{source:r}):locate(r),'tool-result');
    const pin=component?'Pin '+label:label;
    b.append(element('strong',null,pin));
    if(component) b.append(element('span',null,net||'—'));
    else if(linked) b.insertAdjacentHTML('beforeend',svg('chevron'));
    b.title=linked?'Select '+next+' '+target:'Zoom to '+pin;
    if(linked) {
      const zoom=button('',()=>locate(r),'icon');
      zoom.innerHTML=svg('scan');zoom.title='Zoom to '+pin;zoom.setAttribute('aria-label',zoom.title);
      line.append(b,zoom);
    } else {
      b.style.gridColumn='1 / -1';line.append(b);
    }
    return line;
  }
  function appendPins(pins,component) {
    if(!pins.length) {panel.append(note('No pin references in this export.'));return;}
    const rows=element('div','tool-list');
    const title=element('h3','section-title');
    panel.append(title);
    function renderPins(term='') {
      const matches=term?pins.filter(([label,r])=>
        [label,r.info.net,r.info.component].join(' ').toLowerCase().includes(term)):pins;
      title.textContent=(component?'PINS':'CONNECTIONS')+' · '+(term?matches.length+' / ':'')+pins.length;
      list(rows,matches,entry=>pinRow(entry,component));
    }
    if(pins.length>12) {
      const search=element('input','tool-search');search.type='search';
      search.placeholder=component?'Filter pins or nets…':'Filter components or pins…';
      search.setAttribute('aria-label',search.placeholder);
      search.oninput=()=>renderPins(search.value.trim().toLowerCase());
      panel.append(search);
    }
    panel.append(rows);renderPins();
  }
  function netGroups(members) {
    // Keep pours translucent and follow layer visibility while navigating.
    const fills=new Map(),lines=new Map();
    for(const r of members) {
      const map=r.f.type==='region'?fills:lines;
      if(!map.has(r.layer)) map.set(r.layer,[]);
      map.get(r.layer).push(artworkOf(r));
    }
    const groups=(map,alpha)=>[...map].map(([layer,features])=>[accent,features,alpha,layer]);
    return [...groups(fills,.38),...groups(lines,1)];
  }
  function choose(mode,name,{pick,source,zoom=false}={}) {
    const component=mode==='component';
    let members=pick?.members||(component?data().parts:data(true).nets).get(name);
    if(!members?.length) return showToast('No matching '+mode,name,'warning');
    if(component&&source) {
      const key=placementKey(source.parents);
      members=members.filter(r=>placementKey(r.parents)===key);
    }
    clear();enter(mode);
    const bounds=pick?.bounds?.every(Number.isFinite)?pick.bounds:boundsOf(members);
    const part=component?(members.find(r=>r.layer.kind==='Components')||members.find(r=>r.layer.kind==='Silkscreen')||members[0]):null;
    const artwork=component?members.filter(r=>r.layer.kind!=='Components'&&r.f.type!=='text'):members;
    const groups=component?[[accent,(artwork.length?artwork:members).map(artworkOf)]]:netGroups(members);
    function show(fit) {
      if(!component) return displayNet(groups,bounds,fit);
      if(fit&&['Top','Bottom'].includes(part.layer.side)&&state.viewSide!==part.layer.side) changeSide(part.layer.side);
      if(fit) focus(bounds,4);
      highlight(groups,.45,bounds);
    }
    const pins=connectionsFor(members,component);
    heading(name,component?['Component',part.layer.side].filter(Boolean).join(' · '):'Net · '+members.length+' features',component?'chip':'nets');
    if(part?.f.part) panel.append(note(part.f.part));
    panel.append(row(link(component?'Fit component':'Fit net',()=>show(true)),browseButton(component)),
      element('h3','section-title','LAYERS'),note([...new Set(members.map(r=>r.layer.name))].join(', ')));
    if(!component) panel.append(link('Analyse signal · impedance map',()=>open('signals',{name})));
    appendPins(pins,component);
    // Follow a link to a distant part without disturbing a nearby inspection.
    if(component&&source&&!zoom) {
      const [x,y]=viewer.screen(...source.centre);
      zoom=x<0||x>viewer.width||y<0||y>viewer.height;
    }
    show(zoom);refreshSelection();
  }
  function showIsland(g,zoom,hit) {
    clear();enter('net');
    if(hit) lastPick={layer:hit.layer,point:hit.point,match:g};
    const bounds=g.features.reduce((b,f)=>union(b,featureBounds(f)),emptyBounds());
    function show() {highlight([[accent,g.features]],.8,bounds);focus(bounds);}
    if(zoom) show();
    else highlight(g.features.map((f,i)=>[accent,[f],.65,state.layers[g.sources[i]]]),.45);
    heading(g.name,'Estimated copper island','nets');
    panel.append(row(link('Fit island',show),browseButton(false)),note(g.layers.join(', ')),
      note('Only known plated holes link layers. Names are inferred from pads and test points.'));
    for(const name of g.nets) panel.append(result(name,'Select net',()=>choose('net',name)));
    refreshSelection();
  }
  function trace(hit,zoom=false) {
    if(pending) {pending={hit,zoom};return;}
    if(hit.layer===lastPick?.layer&&hit.point.every((v,i)=>v===lastPick.point[i])) {
      return showIsland(lastPick.match,zoom,hit);
    }
    clear();enter('net');refreshSelection();
    pending={hit,zoom};
    run('connectivity',{query:{source:hit.layer.index,point:hit.point}},match=>{
      if(!pending) return;
      const next=pending;
      pending=null;traced=true;
      if(next.hit!==hit) return trace(next.hit,next.zoom);
      if(match) showIsland(match,zoom,hit);
      else if(zoom) showToast('No copper found','Pick inside a filled area on the copper layer.','warning');
    });
  }
  function pick(p,inspectNet) {
    viewer.canvas.focus({preventScroll:true});
    const mode=state.selectionMode;
    if(mode==='component') {
      pickComponent??=componentPicker(data().parts);
      const target=pickComponent(viewer.world(...p),state,viewer.hit(...p));
      if(target) return choose(mode,target.name,{pick:target});
    } else if(mode==='net') {
      const hit=viewer.hit(...p,'net');
      if(inspectNet) return inspectNet(hit,p);
      if(hit?.info?.net&&data(true).nets.has(hit.info.net)) return choose(mode,hit.info.net);
      if(hit?.layer.kind==='Copper') return trace(hit);
    }
    clear();enter(mode);
    if(mode==='feature') {
      const hit=viewer.hit(...p);
      if(hit) state.selection={...hit,point:viewer.world(...p)};
    }
    refreshSelection();
  }
  function displayNet(groups,bounds,fit) {
    if(!fit) return highlight(groups,.45,null);
    focus(bounds,2);
    highlight(groups.map(([color,features,alpha])=>[color,features,alpha]),.74);
  }
  function previewNet(name,fit) {
    const members=data(true).nets.get(name);
    if(members) displayNet(netGroups(members),boundsOf(members),fit);
  }
  // Reuse the net picker's layer visibility and artwork. Only build new
  // highlights when a net enters the draft group.
  function groupPreview() {
    const groups=new Map(),nets=data(true).nets;
    return chosen=>{
      for(const n of groups.keys()) if(!chosen.has(n)) groups.delete(n);
      for(const n of chosen) if(!groups.has(n)) groups.set(n,netGroups(nets.get(n)||[]));
      if(groups.size) highlight([...groups.values()].flat(),.4);
      else clearOverlay();
    };
  }
  function browser(body,id,inspectNet) {
    const component=id==='parts',mode=component?'component':'net';
    const all=sorted(component?data().parts:data(true).nets);
    const search=element('input','tool-search');search.type='search';
    search.placeholder=component?'Reference or part number…':'Filter net names…';
    search.setAttribute('aria-label',search.placeholder);search.value=filters[id];
    const count=note(''),rows=element('div','tool-list'),groups=element('div','tool-list');
    body.append(search,count,groups,rows);
    function renderList() {
      filters[id]=search.value;
      const term=search.value.trim().toLowerCase();
      const filtered=all.filter(([name,records])=>name.toLowerCase().includes(term)||
        component&&records.some(r=>r.f.part?.toLowerCase().includes(term)));
      count.textContent=filtered.length+(component?' component':' named net')+(filtered.length===1?'':'s')+' · All layers';
      list(rows,filtered,([name,members])=>result(name,component?
        members.find(r=>r.f.part)?.f.part||members[0].layer.side:members.length+' features',()=>inspectNet?inspectNet(name):choose(mode,name,{zoom:true})),
        all.length?'No matches':component?'No reference designators in this step.':'No named nets. Click visible copper to trace an island.');
      if(!component&&!inspectNet&&islands) {
        const matches=islands.filter(g=>[g.name,...g.nets].join(' ').toLowerCase().includes(term));
        const browse=element('div','tool-list');
        list(browse,matches,g=>result(g.name+' · '+(g.nets.join(' / ')||'Unnamed'),g.layers.join(', '),()=>{
          run('connectivity',{query:{id:g.id}},detail=>showIsland(detail,true));
        }));
        groups.replaceChildren(note(matches.length+' estimated islands'),browse);
      }
    }
    function browseIslands() {
      if(islands) renderList();
      else run('connectivity',{query:{list:true}},res=>{islands=res;renderList();});
    }
    if(!component&&!inspectNet) {
      islandList=groups;
      body.insertBefore(button('Trace copper islands',browseIslands,'primary'),search);
    }
    search.onkeydown=e=>{
      if(e.key==='Enter') rows.querySelector('.tool-result')?.click();
      if(e.key==='ArrowDown') {e.preventDefault();rows.querySelector('button')?.focus();}
    };
    rows.onkeydown=e=>{
      if(e.key!=='ArrowUp'&&e.key!=='ArrowDown') return;
      e.preventDefault();
      const current=e.target.closest('button');
      if(e.key==='ArrowUp') (current.previousElementSibling||search).focus();
      else current.nextElementSibling?.focus();
    };
    search.oninput=renderList;renderList();search.focus();
    if(!component&&!inspectNet&&traced&&!islands) browseIslands();
  }
  function cancelTrace() {
    traced=false;pending=islands=lastPick=null;
    islandList?.replaceChildren();
  }
  return {activate,clear,reset,render,pick,choose,trace,browser,previewNet,groupPreview,cancelTrace};
}
