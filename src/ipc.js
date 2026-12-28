import {circle, diagnostics, flash, label, layerType, rectangle, region, sheet, stroke} from './model.js';

const children=(node,type)=>node?.children.filter(e=>e.type===type) || [];
const first=(node,type)=>children(node,type)[0];
const a=(node,key,fallback='')=>node?.attrs[key]??fallback;
function* descendants(node,type) {
  for (const entry of node.children) {
    if(entry.type===type) yield entry;
    yield* descendants(entry,type);
  }
}
const entities={amp:'&',lt:'<',gt:'>',quot:'"',apos:"'"};
function entity(text) {
  return text.replace(/&(#x[\da-f]+|#\d+|amp|lt|gt|quot|apos);/gi,(_,key)=>{
    if(key[0]!=='#') return entities[key]??'';
    const value=key[1].toLowerCase()==='x'?parseInt(key.slice(2),16):Number(key.slice(1));
    return value>0&&value<=0x10FFFF?String.fromCodePoint(value):'\ufffd';
  });
}
function parseXML(source) {
  if(/<!DOCTYPE|<!ENTITY/i.test(source)) throw Error('XML declarations with DTDs or entities are unsupported');
  const root={children:[]}, stack=[root];
  const tags=/<(?:!--[\s\S]*?-->|\?[\s\S]*?\?>|!\[CDATA\[[\s\S]*?\]\]>|(?:[^<>"']|"[^"]*"|'[^']*')+>)/g;
  let end=0;
  for(const match of source.matchAll(tags)) {
    const raw=match[0];
    if(source.slice(end,match.index).includes('<')) throw Error('Malformed XML tag');
    end=match.index+raw.length;
    if(/^<[!?]/.test(raw)) continue;
    const tag=/^<(\/?)([\w:.-]+)/.exec(raw);
    if(!tag) throw Error('Malformed XML element');
    const name=tag[2].split(':').at(-1);
    if(tag[1]) { if(stack.length<2||stack.pop().type!==name) throw Error('Unbalanced XML element '+name); continue; }
    const attrs=Object.create(null);
    for(const m of raw.slice(tag[0].length).matchAll(/([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) attrs[m[1]]=entity(m[2]??m[3]);
    const node={type:name,attrs,children:[]};
    stack.at(-1).children.push(node);
    if(!raw.endsWith('/>')) stack.push(node);
    if(stack.length>128) throw Error('XML nesting exceeds 128 levels');
  }
  if(stack.length!==1 || root.children.length!==1 || source.slice(end).includes('<')) throw Error('Incomplete IPC-2581 XML');
  return root.children[0];
}

// Some negative planes carry explicit copper outlines, with negative artwork
// only for the pads and isolation strokes. Require the stack definitions to
// confirm both the clearances and a connection to each named plane region.
function boundedPlane(step,ref,features) {
  const outlines=features.filter(f=>f.net&&f.type==='group'&&f.children.every(c=>c.type==='region'));
  if(!outlines.length||features.some(f=>f.clear!==undefined)) return;
  const primitive=node=>a(first(node,'UserPrimitiveRef')||first(node,'StandardPrimitiveRef'),'id');
  const uses=new Map();
  for(const def of children(step,'PadStackDef')) for(const pad of children(def,'PadstackPadDef')) {
    if(a(pad,'layerRef')===ref&&primitive(pad)) uses.set(a(def,'name')+'\n'+primitive(pad),a(pad,'padUse'));
  }
  const connected=new Set();
  let clearance=false;
  for(const entry of children(step,'LayerFeature')) if(a(entry,'layerRef')===ref) {
    for(const set of children(entry,'Set')) for(const pad of children(set,'Pad')) {
      const use=uses.get(a(pad,'padstackDefRef')+'\n'+primitive(pad));
      if(use==='ANTIPAD') clearance=true;
      if(use==='THERMAL') connected.add(a(set,'net'));
    }
  }
  if(!clearance||!outlines.every(f=>connected.has(f.net))) return;
  const copper=new Set(outlines);
  return [...outlines,...features.filter(f=>!copper.has(f)).map(f=>({...f,clear:true}))];
}

export function parseIPC(source,name) {
  const root=parseXML(source), messages=diagnostics(), warn=messages.warn;
  if (root.type!=='IPC-2581') throw Error('Expected an IPC-2581 document');
  const ecad=first(root,'Ecad');
  const cad=first(ecad,'CadData');
  if(!cad) throw Error('IPC-2581 has no CAD data');
  const content=first(root,'Content'), dictionaries=new Map(), definitions=new Map(), widths=new Map();
  for (const type of ['EntryStandard','EntryUser']) for(const e of descendants(root,type)) dictionaries.set(a(e,'id'),e);
  for(const e of descendants(root,'EntryLineDesc')) widths.set(a(e,'id'),first(e,'LineDesc'));
  for(const e of children(cad,'Layer')) definitions.set(a(e,'name'),e);
  const units=a(first(ecad,'CadHeader'),'units',a(first(content,'DictionaryStandard'),'units','MILLIMETER'));
  const unit=/inch/i.test(units)?25.4:/^mil$/i.test(units)?.0254:/micron/i.test(units)?.001:1;
  const scale=(node,key)=>Number(a(node,key,0))*unit;
  const stackups=children(cad,'Stackup');
  const dielectricSpecs=new Map(),materials=new Map();
  for(const spec of children(first(ecad,'CadHeader'),'Spec')) {
    const material=children(spec,'General').find(d=>a(d,'type')==='MATERIAL');
    if(material) materials.set(a(spec,'name'),a(first(material,'Property'),'text'));
    const dielectric=children(spec,'Dielectric').find(d=>a(d,'type')==='DIELECTRIC_CONSTANT');
    if(dielectric) dielectricSpecs.set(a(spec,'name'),a(first(dielectric,'Property'),'value'));
  }
  function stackupFor(step) {
    const ref=a(step,'stackupRef',a(first(step,'StackupRef'),'name'));
    const stack=ref?stackups.find(s=>a(s,'name')===ref):stackups.length===1?stackups[0]:undefined;
    if(!stack) return;
    const groups=children(stack,'StackupGroup');
    const rows=(groups.length?groups:[stack]).flatMap(group=>
      children(group,'StackupLayer').map((row,index)=>{
        const name=a(row,'layerOrGroupRef',a(row,'layerRef'));
        const attr=key=>a(children(row,'NonstandardAttribute').find(e=>a(e,'name')===key),'value');
        const def=definitions.get(name), fn=a(def,'layerFunction')||attr('LAYER_TYPE');
        const specs=children(row,'SpecRef').map(ref=>a(ref,'id'));
        const defined=specs.map(id=>dielectricSpecs.get(id)).find(Boolean);
        const material=a(row,'materialType')||specs.map(id=>materials.get(id)).find(Boolean);
        const dk=Number(defined||attr('LAYER_DIELECTRIC_CONSTANT'));
        const classified=layerType(name,fn+','+a(def,'side'));
        const kind=/^solder[ _-]?(mask|resist)$/i.test(material)?'Solder mask':
          /^diel/i.test(fn)?'Dielectric':/^copper$/i.test(material)?'Copper':
          classified.kind==='Other'?fn:classified.kind;
        return {name,kind,material,...(dk>1&&Number.isFinite(dk)?{dk}:{}),
          side:classified.side,group:groups.length>1?a(group,'name'):undefined,
          thickness:scale(row,'thickness')||undefined,order:Number(a(row,'sequence',index+1))};
      }).sort((a,b)=>a.order-b.order)
    );
    return {source:'IPC-2581 stackup',rows,thickness:scale(stack,'overallThickness')||undefined};
  }
  const p=(node,x='x',y='y')=>[scale(node,x),scale(node,y)];
  const mirrored=node=>/^(true|1)$/i.test(a(node,'mirror'));
  function pos(node) { return p(first(node,'Location') || node); }
  function transform(node) {
    const xf=first(node,'Xform');
    const [x,y]=pos(node);
    return {x,y,angle:Number(a(xf,'rotation',0)),mx:mirrored(xf),scale:Number(a(xf,'scale',1))||1};
  }
  const props=node=>({clear:/negative/i.test(a(node,'polarity')),net:a(node,'net')||undefined,component:a(node,'componentRef')||undefined});
  function width(node) {
    const ref=first(node,'LineDescRef');
    return scale(first(node,'LineDesc')||widths.get(a(ref,'id')),'lineWidth');
  }
  function poly(node) {
    const start=first(node,'PolyBegin');
    if(!start) return [];
    return [p(start),...node.children.filter(e=>/^(PolyStepSegment|PolyStepCurve)$/.test(e.type)).map(
      e=>e.type==='PolyStepCurve'?[...p(e),...p(e,'centerX','centerY'),a(e,'clockwise')==='true'] : p(e))];
  }
  function primitive(node) {
    const w=scale(node,'width'),h=scale(node,'height'),d=scale(node,'diameter'),r=scale(node,'radius');
    if(node.type==='Circle') return circle(d);
    if(node.type==='RectCenter') return rectangle(w,h);
    if(node.type==='RectRound') {
      if(['upperLeft','upperRight','lowerLeft','lowerRight'].some(k=>a(node,k)==='false')) warn('IPC-2581 rounded rectangle corner flags were approximated');
      return rectangle(w,h,0,r);
    }
    if(node.type==='Oval') return rectangle(w,h,0,Math.min(w,h)/2);
    if(node.type==='Diamond') return {shape:'poly',w,h,n:4,angle:0};
    if(node.type==='Hexagon') return {shape:'poly',w,h,n:6,angle:0};
    if(node.type==='Octagon') return {shape:'chamfer',w,h,cut:Math.min(w,h)*.293};
    if(node.type==='RectCham') return {shape:'chamfer',w,h,cut:scale(node,'chamfer')};
    if(node.type==='Donut') return circle(scale(node,'outerDiameter'),scale(node,'innerDiameter'));
  }

  const apertures=new Map(),resolving=new Set();
  function convert(node,inherited={},depth=0) {
    if(depth>48) { warn('Nested IPC-2581 geometry exceeded the depth limit'); return []; }
    const options={...inherited,...Object.fromEntries(Object.entries(props(node)).filter(([key,v])=>key==='clear'?a(node,'polarity')!=='':v!==undefined))};
    const t=node.type;
    const ap=primitive(node);
    if(ap?.w>0 && ap?.h>0) {
      const w=width(node);
      if(t==='Circle' && w>0) return [flash(...pos(node),circle(ap.w+w,Math.max(0,ap.w-w)),options)];
      return [flash(...pos(node),ap,options)];
    }
    if(t==='Polyline'||t==='Polygon'||t==='Cutout') {
      const path=poly(node);
      const w=t==='Polyline'?width(node):0;
      return path.length>1 ? [t==='Polyline'?stroke(path,w||.015,w?options:{...options,approximateWidth:true}):region([path],options)] : [];
    }
    if(t==='Contour'||t==='SlotCavity') {
      const paths=node.children.filter(e=>e.type==='Polygon'||e.type==='Cutout').map(poly).filter(path=>path.length>1);
      return paths.length?[region(paths,options)]:node.children.flatMap(e=>convert(e,options,depth+1));
    }
    if(t==='Arc'||t==='Line') {
      const start=p(node,'startX','startY'), end=p(node,'endX','endY');
      if(t==='Arc') end.push(...p(node,'centerX','centerY'),a(node,'clockwise')==='true');
      const w=width(node);
      return [stroke([start,end],w||.015,w?options:{...options,approximateWidth:true})];
    }
    if(t==='Hole'||t==='LayerHole') {
      const d=scale(node,'diameter');
      const status=a(node,'platingStatus').toUpperCase();
      const plating={PLATED:'Plated',VIA:'Plated',NONPLATED:'Non-plated',NON_PLATED:'Non-plated'}[status]||status;
      return d>0 ? [flash(...pos(node),circle(d),{...options,plating,via:status==='VIA',tool:a(node,'name')})] : [];
    }
    if(t==='Pad'||t==='LayerPad'||t==='Features'||t==='Marking') {
      const pin=first(node,'PinRef');
      const info={...options,component:a(pin,'componentRef',options.component),pin:a(pin,'pin')||a(pin,'pinRef')||undefined};
      const fs=node.children.flatMap(e=>convert(e,{},depth+1));
      if(t==='Pad' && !fs.length) warn('IPC-2581 pad has no supported inline or referenced shape');
      if(!fs.length) return [];
      const xform=transform(node);
      return [{type:'group',children:fs,...xform,...info}];
    }
    if(t==='StandardPrimitiveRef'||t==='UserPrimitiveRef') {
      const id=a(node,'id'),def=dictionaries.get(id);
      if(!def) { warn('Missing IPC-2581 shape '+id); return []; }
      if(resolving.has(id)) { warn('Recursive IPC-2581 shape '+id);return []; }
      if(!apertures.has(id)) {
        resolving.add(id);
        const features=def.children.flatMap(e=>convert(e,{},depth+1));
        resolving.delete(id);
        apertures.set(id,features.length?{features,id}:null);
      }
      const aperture=apertures.get(id);
      return aperture?[flash(0,0,aperture,options)]:[];
    }
    if(['UserSpecial','Set','Profile'].includes(t)) return node.children.flatMap(e=>convert(e,options,depth+1));
    if(/Text|Thermal|Primitive|Rect|Circle|Butterfly|Moire/.test(t)) warn('Unsupported IPC-2581 geometry '+t);
    return [];
  }

  let boards=[];
  const copper=[...definitions].map(([ref,def])=>[ref,layerType(ref,a(def,'layerFunction')+','+a(def,'side'))])
    .filter(([,l])=>l.kind==='Copper');
  const top=copper.find(([,l])=>l.side==='Top')?.[0],bottom=copper.find(([,l])=>l.side==='Bottom')?.[0];
  for(const step of children(cad,'Step')) {
    const layers=[],netPairs=[];
    function recordPair(node,key) {
      const partner=a(node,'netPair'),net=a(node,key);
      if(net&&partner) netPairs.push([net,partner]);
    }
    for(const net of children(step,'LogicalNet')) recordPair(net,'name');
    // Some exports place the only named supply pins in step-level stacks.
    // Keep their transforms, pin references and access layers intact.
    const artwork=new Map(),stackHoles=[];
    function append(ref,features) {
      if(!artwork.has(ref)) artwork.set(ref,[]);
      for(const f of features) artwork.get(ref).push(f);
    }
    for(const entry of children(step,'LayerFeature')) for(const set of children(entry,'Set')) {
      recordPair(set,'net');
      append(a(entry,'layerRef'),convert(set));
    }
    for(const pad of children(step,'PadStack')) {
      for(const land of children(pad,'LayerPad')) append(a(land,'layerRef'),convert(land,props(pad)));
      for(const hole of children(pad,'LayerHole')) stackHoles.push([hole,convert(hole,props(pad))]);
    }
    for(const [ref,fs] of artwork) {
      const def=definitions.get(ref);
      const description=a(def,'layerFunction')+','+a(def,'side');
      const guess=layerType(ref);
      let {kind,side}=layerType(ref,description);
      if(/drill|route|slot/i.test(description)) kind='Drill';
      if(/^rout,/i.test(description)) kind='Drill';
      const declaredKind=kind!=='Other';
      if(kind==='Other'&&!(guess.kind==='Drill'&&/^DOCUMENT$/i.test(a(def,'layerFunction')))) kind=guess.kind;
      const assignmentSource=declaredKind||kind==='Other'&&def?'IPC-2581 layer definition':kind!=='Other'?'Layer name':'';
      const assignmentSideSource=layerType('',description).side?'IPC-2581 layer definition':'Layer name';
      const spanNode=first(def,'Span'), from=a(spanNode,'fromLayer'),to=a(spanNode,'toLayer');
      let span='';
      if(kind==='Drill'&&from&&to&&top&&bottom) {
        const hitsTop=[from,to].includes(top),hitsBottom=[from,to].includes(bottom);
        span=hitsTop&&hitsBottom?'Through':hitsTop?'Top':hitsBottom?'Bottom':'Inner';
        if(span!=='Through') side=span;
      }
      const negative=/negative/i.test(a(def,'polarity'));
      const bounded=negative&&a(def,'layerFunction')==='PLANE'&&boundedPlane(step,ref,fs);
      if(fs.length) layers.push(sheet(ref,kind,side||guess.side,bounded||fs,'IPC-2581',{negative:negative&&!bounded,from,to,span,
        assignmentSource,assignmentSideSource,assignmentUnassigned:kind==='Other'&&!/^(?:OTHER|DOCUMENT)$/i.test(a(def,'layerFunction'))}));
    }
    if(stackHoles.length) {
      // Drill guides often repeat the same plated barrels.
      const key=f=>[f.x,f.y,f.ap.w].map(n=>n.toFixed(5)).join('/');
      const drills=new Set(layers.filter(l=>l.kind==='Drill').flatMap(l=>l.features.filter(f=>f.type==='flash'&&f.ap?.w>0).map(key)));
      const spans=new Map();
      for(const [hole,features] of stackHoles) for(const f of features) {
        if(drills.has(key(f))) continue;
        const span=first(hole,'Span'),from=a(span,'fromLayer'),to=a(span,'toLayer');
        const name=['PadStack drills',from,to].filter(Boolean).join(' · ');
        if(!spans.has(name)) {
          const layer=sheet(name,'Drill','',[],'IPC-2581',{from,to});
          layers.push(layer);spans.set(name,layer);
        }
        spans.get(name).features.push(f);
      }
    }
    const profile=first(step,'Profile');
    if(profile) {
      const fs=convert(profile).flatMap(f=>f.type==='region'?f.paths.map(path=>stroke([...path,path[0]],.025)):[f]);
      if(fs.length) layers.push(sheet('Board profile','Outline','',fs,'IPC-2581',{assignmentSource:'IPC-2581 profile'}));
    }
    const components=new Map();
    for(const c of children(step,'Component')) {
      const ref=a(c,'refDes'), side=layerType(a(c,'layerRef'),a(definitions.get(a(c,'layerRef')),'side')).side||'Top';
      const [x,y]=pos(c);
      if(!components.has(side)) components.set(side,[]);
      components.get(side).push(flash(x,y,circle(.35),{component:ref,part:a(c,'part')||a(c,'packageRef')}),label(x+.3,y,ref,.8,{component:ref}));
    }
    for(const [side,fs] of components) layers.push(sheet(side+' components','Components',side,fs,'IPC-2581',{placementRecords:true,assignmentSource:'IPC-2581 component records'}));
    if(layers.length) {
      const stackup=stackupFor(step);
      const rows=stackup?.rows.filter(row=>row.kind==='Copper')||[];
      if(rows[0]?.side==='Top'&&rows.at(-1)?.side==='Bottom'&&rows.every(row=>!row.group)&&
        new Set(rows.map(row=>row.name)).size===rows.length&&new Set(rows.map(row=>row.order)).size===rows.length) {
        stackup.copperCount=rows.length;
        const copperNumbers=new Map(rows.map((row,index)=>[row.name,index+1]));
        for(const layer of layers) if(layer.kind==='Copper') layer.copperNumber=copperNumbers.get(layer.name);
      }
      boards.push({name:a(step,'name','PCB'),layers,stackup,netPairs});
    }
  }
  if(!boards.length) throw Error('No supported IPC-2581 layer geometry found');
  return {name,format:'IPC-2581'+(a(root,'revision')?' Rev '+a(root,'revision'):''),boards,initial:boards[0].name,warnings:messages.list()};
}
