import {featureBounds,localPoint,transformedBounds,emptyBounds,union} from './model.js';
import {holeDimensions,holeType,placedFlash} from './board-details.js';

// Keep the board at the same brightness across net inspection modes.
export const netDim=.45;

export function placedItem(f,layer,parents=[],inherited={},clear=false) {
  const info={...inherited};
  for(const k of ['net','component','pin','plating','tool']) if(f[k]) info[k]=f[k];
  const bounds=parents.reduce(transformedBounds,featureBounds(f));
  const centre=f.type==='flash'?placedFlash(f,parents).centre:[(bounds[0]+bounds[2])/2,(bounds[1]+bounds[3])/2];
  const scale=parents.reduce((s,g)=>s*Math.abs(g.scale??1),Math.abs(f.scale??1));
  return {f,layer,parents,info,clear,bounds,centre,scale};
}

export function* items(layer,features=layer.features,parents=[],info={},inverted=false,namedOnly=false) {
  for(const f of features) {
    const clear=Boolean(f.clear)!==inverted;
    if(f.type==='group') {
      const next={...info};
      for(const k of ['net','component','pin','plating','tool']) if(f[k]) next[k]=f[k];
      yield* items(layer,f.children,[f,...parents],next,clear,namedOnly);
    } else if((!namedOnly||f.net||info.net)&&featureBounds(f).every(Number.isFinite)) yield placedItem(f,layer,parents,info,clear);
  }
}

export const worldPoint=(p,parents)=>parents.reduce((a,g)=>localPoint(a[0],a[1],g),p);
export const boundsOf=rows=>rows.reduce((b,r)=>union(b,r.bounds),emptyBounds());
export function artworkOf({f,parents}) {
  return parents.reduce((child,{x,y,angle,mx,my,scale})=>({type:'group',x,y,angle,mx,my,scale,children:[child]}),
    f.clear?{...f,clear:false}:f);
}

// A reference can occur in several panel copies. Group only repeat transforms,
// since other groups can represent individual pads within a single footprint.
export function placementKey(parents) {
  return parents.filter(g=>g.repeat).map(g=>[g.x,g.y,g.angle||0,!!g.mx,!!g.my,g.scale??1].join(',')).join('/');
}

export function componentPicker(parts) {
  const placements=[];
  for(const [name,records] of parts) {
    const copies=new Map();
    for(const r of records) {
      const key=placementKey(r.parents);
      let part=copies.get(key);
      if(!part) {
        part={name,key,members:[],layers:new Map(),bounds:emptyBounds()};
        copies.set(key,part);placements.push(part);
      }
      part.members.push(r);
      // A reference label can be well outside the package. It is only a
      // target when directly hit, never part of the space between pads.
      if(r.f.type==='text') continue;
      let box=part.layers.get(r.layer);
      if(!box) {box=emptyBounds();part.layers.set(r.layer,box);}
      union(box,r.bounds);
      if(r.f.pinBounds) union(box,r.parents.reduce(transformedBounds,r.f.pinBounds));
      union(part.bounds,box);
    }
  }
  return ([x,y],state,hit)=>{
    const direct=hit?.info.component;
    const key=direct&&placementKey(hit.parents);
    const visible=new Set(state.layers.filter(l=>l.opacity>0&&(state.solo?state.active===l:l.visible)));
    const faces=new Set([...visible].filter(l=>['Copper','Paste','Solder mask','Silkscreen'].includes(l.kind)).map(l=>l.side));
    const face=state.viewSide==='Bottom'?'Bottom':'Top';
    let best,area=Infinity,rank=-1;
    for(const part of placements) {
      if(direct===part.name&&key===part.key&&visible.has(hit.layer)) return part;
      const [left,bottom,right,top]=part.bounds;
      if(x<left||x>right||y<bottom||y>top) continue;
      for(const [layer,[l,b,r,t]] of part.layers) {
        if(x<l||x>r||y<b||y>t) continue;
        // Placement markers are normally hidden. Use their pin extents on
        // the displayed face, even if the artwork has no component IDs.
        if(!visible.has(layer)&&!(layer.kind==='Components'&&faces.has(layer.side))) continue;
        const priority=layer.side===face?2:layer.side?1:0;
        const size=(right-left)*(top-bottom);
        if(priority>rank||priority===rank&&size<area) {best=part;rank=priority;area=size;}
      }
    }
    return best;
  };
}

// EDA feature IDs index the raw records, including unsupported symbols.
// The lookup runs once, when inspection first needs electrical metadata.
export function attachNets(boards) {
  for(const step of boards) {
    if(!step.eda) continue;
    const byName=new Map(step.layers.map(l=>[l.name.toLowerCase(),l]));
    const parts={T:[],B:[]};
    for(const l of step.layers) if(l.kind==='Components') {
      for(const f of l.features) if(f.type==='flash') parts[l.side==='Bottom'?'B':'T'].push(f);
    }
    const pairs=new Map();
    let layers=[],net,component,pin,pairAttribute;
    for(const line of new TextDecoder().decode(step.eda).split(/\r?\n/)) {
      // The index of .diff_pair in the net attribute table varies by export.
      if(line.includes('.diff_pair')) {
        const header=/^\s*#?@(\d+)\s+\.diff_pair\s*$/.exec(line);
        if(header) pairAttribute=header[1];
      }
      if(!/^(LYR|NET|SNT|FID|PKG)\s/.test(line)) continue;
      const [code,...a]=line.trim().split(/\s+/);
      if(code==='LYR') layers=a.map(name=>byName.get(name.toLowerCase()));
      if(code==='NET'||code==='PKG') {
        // ODB++ NET <name>;<attributes>;ID=<id> allows no space before the first semicolon.
        const [field,attributes]=code==='NET'?line.slice(code.length).split(';',2):[''];
        const name=field.trim();
        net=name&&name!=='$NONE$'?name:undefined;
        if(net&&attributes&&pairAttribute!==undefined) for(const token of attributes.split(',')) {
          const [key,id]=token.trim().split(/\s*=\s*/);
          if(key!==pairAttribute||!/^\d+$/.test(id)) continue;
          if(!pairs.has(id)) pairs.set(id,new Set());
          pairs.get(id).add(net);
        }
        component=pin=undefined;
      }
      if(code==='SNT') {
        const part=a[0]==='TOP'?parts[a[1]]?.[+a[2]]:null;
        component=part?.component;pin=part?.pins?.[a[3]]??(part?a[3]:undefined);
      }
      if(code!=='FID') continue;
      const layer=layers[+a[1]];
      if(!layer) continue;
      const id=+a[2],index=layer.featureIds?layer.featureIds[id]:id;
      const f=layer.features[index];
      if(!f||f.type==='group') continue;
      if(net) f.net=net;
      if(component) {f.component=component;f.pin=pin;}
    }
    // A shared attribute value identifies a pair only within this step.
    step.netPairs=[...pairs.values()].filter(group=>group.size===2).map(group=>[...group]);
    delete step.eda;
  }
}

export const electricalLayer=l=>l.context!=='MISC'&&['Copper','Drill','Netlist'].includes(l.kind);

export function catalog(layers,namedOnly=false) {
  const nets=new Map(),parts=new Map(),holes=[],groups=new Map();
  function add(map,name,r) {
    if(!name) return;
    if(!map.has(name)) map.set(name,[]);
    map.get(name).push(r);
  }
  for(const layer of layers) {
    const electrical=electricalLayer(layer);
    if(layer.context==='MISC'||namedOnly&&!electrical) continue;
    for(const r of items(layer,layer.features,[],{},false,namedOnly)) {
      if(r.clear) continue;
      const {f,info,scale}=r;
      if(electrical) add(nets,info.net,r);
      if(namedOnly) continue;
      add(parts,info.component,r);
      if(layer.kind!=='Drill') continue;
      const sizes=holeDimensions(f,layer,scale);
      const diameter=sizes.finished||sizes.nominal||sizes.tool;
      if(!diameter) continue;
      const type=holeType(f,layer),span=[layer.from,layer.to].filter(Boolean).join(' → ')||layer.span||'Unknown';
      Object.assign(r,{...sizes,diameter,type,span});
      holes.push(r);
      const key=[type,span,info.plating,...Object.values(sizes).map(n=>n?.toFixed(5))].join('/');
      add(groups,key,r);
    }
  }
  return {nets,parts,holes,groups:[...groups.values()].sort((a,b)=>a[0].diameter-b[0].diameter)};
}

export function drillCsv(holes) {
  const quote=v=>'"'+String(typeof v==='string'&&/^[=+@\-\t\r]/.test(v)?"'"+v:v??'').replaceAll('"','""')+'"';
  return ['Layer,Type,Plating,Span,Finished mm,Nominal mm,Tool mm,X mm,Y mm,Net,Component,Pin',
    ...holes.map(r=>[r.layer.name,r.type,r.info.plating,r.span,r.finished,r.nominal,r.tool,...r.centre,
      r.info.net,r.info.component,r.info.pin].map(quote).join(','))].join('\r\n');
}
