import {decode} from './archive.js';
import {circle, diagnostics, flash, label, layerType, rectangle, region, sheet, stroke, emptyBounds, union} from './model.js';

function kv(source,key) {
  return new RegExp('^[ \\t]*'+key+'[ \\t]*=[ \\t]*([^\\r\\n]*)','im').exec(source)?.[1].trim();
}
function unitOf(source,fallback=25.4) {
  const unit=kv(source,'UNITS')||/^[ \t]*U[ \t]+(MM|INCH)[ \t]*$/im.exec(source)?.[1];
  return /^(MM|METRIC)$/i.test(unit)?1:/^INCH$/i.test(unit)?25.4:fallback;
}
const num='([\\d.]+)';
const sizePatterns = [
  [/^r([\d.]+)$/i, (v)=>circle(v[0])],
  [/^s([\d.]+)$/i, (v)=>rectangle(v[0])],
  [new RegExp('^rect'+num+'x'+num+'$', 'i'), ([w,h])=>rectangle(w,h)],
  [new RegExp('^oval'+num+'x'+num+'$', 'i'), ([w,h])=>rectangle(w,h,0,Math.min(w,h)/2)],
  [new RegExp('^rect'+num+'x'+num+'xr'+num+'$', 'i'), ([w,h,r])=>rectangle(w,h,0,r)],
  [new RegExp('^donut_r'+num+'x'+num+'$', 'i'), ([w,hole])=>circle(w,hole)],
  [new RegExp('^donut_s'+num+'x'+num+'$', 'i'), ([w,h])=>({...rectangle(w),squareHole:h})],
  [new RegExp('^donut_rc'+num+'x'+num+'x'+num+'(?:xr'+num+')?$', 'i'),
    ([w,h,line,r=0])=>({...rectangle(w,h,0,r),rectHole:rectangle(w-2*line,h-2*line,0,Math.max(0,r-line))})],
  [new RegExp('^oct'+num+'x'+num+'x'+num+'$', 'i'), ([w,h,cut])=>({shape:'chamfer',w,h,cut})],
  [new RegExp('^di'+num+'x'+num+'$', 'i'), ([w,h])=>({shape:'poly',w,h,n:4,angle:0})],
];
function orient(fields,index) {
  const code=+fields[index]||0;
  return {angle:-(code>=8 ? (+fields[index+1]||0) : (code%4)*90),mx:code===9 || (code>=4&&code<=7)};
}

export function odbFeatures(source,fallback,custom,warn,drillTools,ids) {
  const unit=unitOf(source,fallback);
  const features=[], symbols=new Map(), apertures=new Map(), strings=new Map();
  let padUsage,geometry;
  let paths=[],path,clear=false,inSurface=false;
  const er=(x,y)=>[Number(x)*unit,Number(y)*unit];
  function toolInfo(dcode) {
    const tool=drillTools?.get(dcode);
    return tool?{tool:'T'+dcode,...tool}:{};
  }
  function aperture(key) {
    if(apertures.has(key)) return apertures.get(key);
    const symbol=symbols.get(key);
    if(!symbol) { warn('Undefined ODB++ symbol '+key); return; }
    const [name,units]=symbol;
    const scale=units?.startsWith('M')?.001:units?.startsWith('I')?.0254:unit/1000;
    for(const [pattern,build] of sizePatterns) {
      const m=pattern.exec(name);
      if(m) {
        const ap={...build(m.slice(1).map(s=>+s*scale)),id:name};
        apertures.set(key,ap);
        return ap;
      }
    }
    const ap=custom(name);
    if (!ap) warn('Unsupported ODB++ symbol '+name);
    else apertures.set(key,ap);
    return ap;
  }
  for(const raw of source.split(/\r?\n/)) {
    // Dense surface rings are usually pairs of coordinates with no attributes.
    if(path&&raw.startsWith('OS ')&&!raw.includes(';')&&!raw.includes('\t')) {
      const space=raw.indexOf(' ',3);
      if(space>3) {
        const p=er(raw.slice(3,space),raw.slice(space+1));
        if(Number.isFinite(p[1])) {path.push(p);continue;}
      }
    }
    const separator=raw.indexOf(';');
    const a=(separator<0?raw:raw.slice(0,separator)).trim().split(/\s+/);
    const code=a.shift();
    if(ids&&(code==='P'||code==='L'||code==='A'||code==='S'||code==='T'||code==='B'||code==='BT')) ids.push(features.length);
    if (code.startsWith('$')) { symbols.set(code.slice(1),a); continue; }
    if(code.startsWith('@')) {
      if(a[0]==='.pad_usage') padUsage=code.slice(1);
      if(a[0]==='.geometry') geometry=code.slice(1);
      continue;
    }
    if(code.startsWith('&')) {strings.set(code.slice(1),a.join(' '));continue;}
    if (code==='S') { paths=[]; clear=a[0]==='N'; inSurface=true; }
    else if(code==='OB') { path=[er(a[0],a[1])]; paths.push(path); }
    else if(code==='OS' && path) path.push(er(a[0],a[1]));
    else if(code==='OC' && path) path.push([...er(a[0],a[1]),...er(a[2],a[3]),a[4]?.toUpperCase()==='Y']);
    else if(code==='OE') path=null;
    else if(code==='SE' && inSurface) { features.push(region(paths,{clear})); paths=[]; inSurface=false; }
    else if(code==='L'||code==='A') {
      const i=code==='L'?4:6;
      const ap=aperture(a[i]);
      if(!ap) continue;
      const end=er(a[2],a[3]);
      if(code==='A') end.push(...er(a[4],a[5]),a[9]?.toUpperCase()==='Y');
      const options={clear:a[i+1]==='N',tool:ap.id,...toolInfo(a[i+2])};
      if (ap.shape==='circle') features.push(stroke([er(a[0],a[1]),end],ap.w,options));
      else if (ap.shape==='rect'&&code==='L') features.push(stroke([er(a[0],a[1]),end],0,{...options,ap}));
      else warn('Unsupported ODB++ symbol for '+code+' record');
    } else if(code==='P') {
      const resize=a[2]==='-1';
      const i=resize?3:2;
      let ap=aperture(a[i]);
      if(!ap) continue;
      if(resize) {
        const delta=+a[4]*unit/1000;
        if (!ap.features) ap={...ap,w:ap.w+delta,h:ap.h+delta};
        else warn('ODB++ custom symbol resize omitted');
      }
      const p=resize?5:3;
      const info=toolInfo(a[p+1]);
      if(separator>=0&&(padUsage!==undefined||geometry!==undefined)) {
        const attrs=raw.slice(separator+1).split(';',1)[0];
        for(const attr of attrs.split(',')) {
          const [key,value]=attr.trim().split('=');
          if(key===padUsage&&(value==='1'||/^via$/i.test(value))) info.via=true;
          if(key===geometry&&/^micro[ _-]*via(?:\b|\d)/i.test(strings.get(value)||'')) info.microvia=true;
        }
      }
      features.push(flash(...er(a[0],a[1]),ap,{clear:a[p]==='N',...orient(a,p+2),...info}));
    } else if(code==='T') {
      const text=/'([^']*)'/.exec(raw)?.[1];
      const i=+a[5]>=8?7:6;
      const h=Number(a[i+1])*unit;
      if(text && h>0) features.push(label(...er(a[0],a[1]),text,h,{clear:a[3]==='N',...orient(a,5)}));
      warn('ODB++ text uses an approximate font');
    } else if (/^(B|BT|PR|RA)$/.test(code)) warn('Unsupported ODB++ feature '+code);
  }
  if(inSurface && paths.length) warn('Unterminated ODB++ surface');
  if(!features.length && paths.length) features.push(region(paths));
  return features;
}

export function parseODB(entries,root) {
  const messages=diagnostics(), warn=messages.warn;
  const contents=new Map();
  for (const entry of entries) {
    if (entry.name.toLowerCase().startsWith(root)) contents.set(entry.name.toLowerCase().slice(root.length),entry.data);
  }
  const read=path=>contents.has(path)?decode(contents.get(path)):'';
  const info=read('misc/info');
  const units=unitOf(info);
  const matrix=read('matrix/matrix');
  const metadata=new Map();
  for(const m of matrix.matchAll(/\bLAYER\s*\{([^}]+)\}/gi)) {
    const name=kv(m[1],'NAME');
    if(name) metadata.set(name.toLowerCase(),{
      order:Number(kv(m[1],'ROW'))||metadata.size+1, type:kv(m[1],'TYPE'),side:kv(m[1],'SIDE'),negative:kv(m[1],'POLARITY')==='NEGATIVE',
      context:kv(m[1],'CONTEXT'),from:kv(m[1],'START_NAME'),to:kv(m[1],'END_NAME'),
      subtype:kv(m[1],'ADD_TYPE')
    });
  }
  const copperRows=[...metadata.entries()].filter(([name,layer])=>layer.context!=='MISC'&&layerType(name,layer.type).kind==='Copper')
    .map(([,layer])=>layer.order).sort((a,b)=>a-b);
  function drillSpan(definition) {
    const [first,last]=[copperRows[0],copperRows.at(-1)];
    if(first===undefined||first===last||(!definition.from&&!definition.to)) return '';
    const from=definition.from?metadata.get(definition.from.toLowerCase())?.order:first;
    const to=definition.to?metadata.get(definition.to.toLowerCase())?.order:last;
    if(from===undefined||to===undefined) return '';
    const top=from===first||to===first, bottom=from===last||to===last;
    return top&&bottom?'Through':top?'Top':bottom?'Bottom':'Inner';
  }
  const steps=new Map(), symbolCache=new Map(), resolving=new Set();
  function custom(name) {
    const key=name.toLowerCase();
    if(symbolCache.has(key)) return symbolCache.get(key);
    if(resolving.has(key)||resolving.size>20) { warn('Recursive ODB++ symbol '+name); return; }
    const source=read('symbols/'+key+'/features');
    if(!source) return;
    resolving.add(key);
    const ap={features:odbFeatures(source,units,custom,warn),id:name};
    resolving.delete(key);
    symbolCache.set(key,ap);
    return ap;
  }

  for(const path of contents.keys()) {
    const m=/^steps\/([^/]+)\/(?:layers\/([^/]+)\/(features|components)(\.z)?$|(profile|stephdr)(\.z)?$)/.exec(path);
    if(!m) continue;
    if(m[4]||m[6]) { warn('Legacy .Z-compressed ODB++ records were skipped'); continue; }
    const [,name,layer,file,,other]=m;
    if(!steps.has(name)) steps.set(name,{name,layers:[],header:read('steps/'+name+'/stephdr')});
    const step=steps.get(name), source=read(path);
    if(other==='stephdr') continue;
    const unit=unitOf(step.header,units);
    if(other==='profile') {
      const fs=odbFeatures(source,unit,custom,warn).flatMap(f=>f.type==='region'?f.paths.map(p=>stroke(p,.025)):[f]);
      if(fs.length) step.layers.push(sheet('Board profile','Outline','',fs,'ODB++',{order:Infinity,source:path,profile:true,assignmentSource:'ODB++ profile'}));
    } else if(file==='components') {
      const fs=[], factor=unitOf(source,unit);
      let part;
      for(const row of source.matchAll(/^(CMP|TOP)\s+([^\r\n;]+)/gm)) {
        const fields=row[2].trim().split(/\s+/);
        if(row[1]==='TOP') {
          if(!part) continue;
          if(fields[7]) part.pins[fields[0]]=fields[7];
          // Pin positions are in step coordinates even when EDA feature links are absent.
          const x=fields[1]*factor,y=fields[2]*factor;
          if(Number.isFinite(x+y)) union(part.pinBounds??=emptyBounds(),[x,y,x,y]);
          continue;
        }
        const [x,y,a]=fields.slice(1,4).map(Number),ref=fields[5];
        if(!ref||!Number.isFinite(x+y)) {part=null;continue;}
        part=flash(x*factor,y*factor,circle(.45),{component:ref,part:fields[6],pins:{}});
        fs.push(part,label(x*factor+.4,y*factor,ref,.85,{angle:-a,component:ref}));
      }
      if(fs.length) step.layers.push(sheet(layer,'Components',layer.includes('bot')?'Bottom':'Top',fs,'ODB++',{
        order:metadata.get(layer)?.order,source:path,placementRecords:true,assignmentSource:'ODB++ component records',assignmentSideSource:'Layer name'
      }));
    } else {
      const definition=metadata.get(layer)||{};
      let {kind,side}=layerType(layer,[definition.type,definition.side].filter(Boolean).join(','));
      const guessed=layerType(layer);
      const matrixKind=definition.type==='MASK'||Boolean(definition.type&&kind!=='Other');
      if(kind==='Other') kind=guessed.kind;
      if(definition.type==='MASK') kind='Other';
      const assignmentSource=matrixKind||kind==='Other'&&definition.type?'ODB++ matrix':kind!=='Other'?'Layer name':'';
      let assignmentSideSource=side&&layerType('',definition.side).side?'ODB++ matrix':side||guessed.side?'Layer name':'';
      if(!side) side=guessed.side;
      if(!side&&definition.order&&copperRows.length&&['Copper','Solder mask','Silkscreen','Paste'].includes(kind)) {
        side=definition.order<=copperRows[0]?'Top':definition.order>=copperRows.at(-1)?'Bottom':'Inner';
        assignmentSideSource='ODB++ matrix order';
      }
      const drillTools=new Map();
      if(kind==='Drill') {
        const toolFile=read('steps/'+name+'/layers/'+layer+'/tools');
        const factor=unitOf(toolFile,unit)/1000;
        for(const [,tool] of toolFile.matchAll(/\bTOOLS\s*\{([^}]+)\}/gi)) {
          const type=kv(tool,'TYPE')?.toUpperCase(), technology=kv(tool,'TYPE2')?.toUpperCase();
          const plating={PLATED:'Plated',VIA:'Plated',NON_PLATED:'Non-plated'}[type];
          const finish=Number(kv(tool,'FINISH_SIZE'))*factor,bit=Number(kv(tool,'DRILL_SIZE'))*factor;
          const data={};
          if(plating) data.plating=plating;
          if(type==='VIA') data.via=true;
          if(technology==='LASER'||technology==='PHOTO') data.drillTechnology=technology;
          if(finish>0) data.finishedDiameter=finish;
          if(bit>0) data.toolDiameter=bit;
          const number=kv(tool,'NUM');
          if(number&&/^\d+$/.test(number)) drillTools.set(String(Number(number)),data);
        }
      }
      const ids=contents.has('steps/'+name+'/eda/data')?[]:null;
      const fs=odbFeatures(source,unit,custom,warn,drillTools,ids);
      const featureIds=ids&&ids.length!==fs.length?ids.map((n,i)=>n===(ids[i+1]??fs.length)?-1:n):undefined;
      const span=kind==='Drill'?drillSpan(definition):'';
      if(span) {
        side=span==='Through'?'':span;
        assignmentSideSource=side?'ODB++ matrix':'';
      }
      if(kind==='Drill'&&definition.type==='DRILL') {
        const plating=/non[-_ ]?plated|npth/i.test(layer)?'Non-plated':/plated|pth/i.test(layer)?'Plated':undefined;
        if(plating) for(const f of fs) f.plating ||= plating;
      }
      const emptyMask=kind==='Solder mask'&&/^\s*F\s+0\s*$/m.test(source);
      if(fs.length||emptyMask) {
        const profileData=read('steps/'+name+'/layers/'+layer+'/profile');
        const layerProfile=profileData?odbFeatures(profileData,unit,custom,warn).find(f=>f.type==='region'):undefined;
        const copperNumber=kind==='Copper'?copperRows.indexOf(definition.order)+1:0;
        step.layers.push(sheet(layer,kind,side,fs,'ODB++',{...definition,side,span,layerProfile,source:path,assignmentSource,assignmentSideSource,
          copperNumber:copperNumber||undefined,featureIds,
          assignmentUnassigned:kind==='Other'&&!matrixKind&&definition.context!=='MISC'}));
      }
    }
  }
  if(!steps.size) throw Error('ODB++ archive contains no readable steps');
  const used=new Set();
  for(const step of steps.values()) {
    step.repeat=[...step.header.matchAll(/STEP-REPEAT\s*\{([^}]+)\}/gi)].map(m=>m[1]);
    for(const r of step.repeat) used.add(kv(r,'NAME')?.toLowerCase());
  }
  function expand(step, stack=new Set()) {
    if(step.resolved) return step.resolved;
    if(stack.has(step.name)||stack.size>12) { warn('Recursive ODB++ step '+step.name); return []; }
    stack=new Set([...stack,step.name]);
    const layers=new Map(step.layers.map(l=>[l.name,{...l,features:[...l.features]}]));
    const hasProfile=step.layers.some(l=>l.profile);
    for(const r of step.repeat) {
      const name=kv(r,'NAME')?.toLowerCase(), child=steps.get(name);
      if(!child) { warn('Missing ODB++ step '+name); continue; }
      const unit=unitOf(step.header,units), inner=unitOf(child.header,units);
      const v=(key,defaultValue=0)=>Number(kv(r,key)??defaultValue);
      const nx=v('NX',1), ny=v('NY',1);
      if(!Number.isInteger(nx)||!Number.isInteger(ny)||nx<1||ny<1||nx*ny>5000) { warn('Oversized ODB++ repeat ignored'); continue; }
      const angle=-v('ANGLE'), mx=kv(r,'MIRROR')==='YES';
      const x=v('X'),y=v('Y'),dx=v('DX'),dy=v('DY');
      if(kv(r,'FLIP')==='YES') warn('ODB++ flipped steps may have incorrect layer assignments');
      const datumX=Number(kv(child.header,'X_DATUM')||0)*inner, datumY=Number(kv(child.header,'Y_DATUM')||0)*inner;
      if(angle!==0 && nx*ny>1) warn('Rotated ODB++ array placement requires verification');
      for(const childLayer of expand(child,stack)) {
        if(childLayer.layerProfile) warn('ODB++ step-and-repeat includes layer profiles. Repeated layers use the step outline.');
        if(!layers.has(childLayer.name)) layers.set(childLayer.name,{...childLayer,layerProfile:undefined,features:[]});
        const features=layers.get(childLayer.name).features;
        const children=datumX||datumY?[{type:'group',x:-datumX,y:-datumY,children:childLayer.features}]:childLayer.features;
        for(let i=0;i<nx;i++) for(let j=0;j<ny;j++) features.push({
          type:'group',children,x:(x+i*dx)*unit,y:(y+j*dy)*unit,angle,mx,repeat:true,
          // Keep the child outline visible. Only the parent profile defines
          // the panel body when supplied, otherwise inherit child profiles.
          outlineOnly:hasProfile&&childLayer.profile
        });
      }
    }
    step.resolved=[...layers.values()].sort((a,b)=>(a.order??5000)-(b.order??5000));
    return step.resolved;
  }
  const name=kv(info,'JOB_NAME') || root.split('/').filter(Boolean).at(-1) || 'ODB++ job';
  const jobAttrs=read('misc/attrlist');
  const positiveLength=(attrs,key,fallback)=> {
    const value=Number(kv(attrs,'\\.'+key))*unitOf(attrs,fallback);
    return value>0?value:undefined;
  };
  const boards=[...steps.values()].map(s=>{
    const base='steps/'+s.name+'/';
    const unit=unitOf(s.header,units);
    const rows=[];
    for(const [name,layer] of metadata) {
      // Generic MASK rows describe areas (e.g. bend or stiffener artwork).
      // They are not solder mask plies between adjacent copper foils.
      if(layer.context==='MISC'||layer.type==='MASK'&&layer.subtype!=='COVERLAY') continue;
      const classified=layerType(name,[layer.type,layer.side].filter(Boolean).join(','));
      const kind=layer.type==='DIELECTRIC'?'Dielectric':layer.subtype==='COVERLAY'?'Coverlay':classified.kind;
      if(!['Copper','Dielectric','Coverlay','Solder mask'].includes(kind)) continue;
      const attrs=read(base+'layers/'+name+'/attrlist');
      // Attribute units can differ from the feature file. Normalise copper
      // to mm here. Imperial copper weight gives a nominal foil thickness.
      const metric=unitOf(attrs,unit)===1;
      const weight=kind==='Copper'?Number(kv(attrs,'\\.copper_weight')):0;
      const copper=weight>0&&Number.isFinite(weight)?(metric?weight/1000:weight*.0348):undefined;
      const dielectric=positiveLength(attrs,'layer_dielectric',unit);
      const dk=Number(kv(attrs,'\\.dielectric_constant'));
      const thickness=kind==='Copper'?copper:dielectric;
      const side=classified.side||(kind==='Copper'?layer.order===copperRows[0]?'Top':layer.order===copperRows.at(-1)?'Bottom':'Inner':'');
      rows.push({name,kind,side,order:layer.order,thickness,
        ...(dk>=1&&Number.isFinite(dk)?{dk}:{}),
        ...(!metric&&copper?{fromWeight:true}:{}),
        // Legacy matrices store the dielectric below a copper row.
        ...(kind==='Copper'&&dielectric?{gapBelow:dielectric}:{})});
    }
    rows.sort((a,b)=>a.order-b.order);
    const thickness=positiveLength(read(base+'attrlist'),'board_thickness',unit)||
      (!s.repeat.length?positiveLength(jobAttrs,'board_thickness',units):undefined);
    return {name:s.name,layers:expand(s),eda:contents.get(base+'eda/data')?.slice(),
      stackup:{source:'ODB++ matrix',rows,thickness,copperCount:copperRows.length||undefined}};
  }).filter(s=>s.layers.length);
  if(!boards.length) throw Error('No supported ODB++ layer geometry found');
  const initial=boards.find(s=>!used.has(s.name))||boards[0];
  return {name,format:'ODB++',boards,initial:initial.name,warnings:messages.list()};
}
