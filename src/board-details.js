import {copperLayerNumber, localPoint} from './model.js';
import {materialInverted} from './materials.js';

export function holeDimensions(feature,layer,scale=1) {
  const geometry=feature.type==='flash'&&feature.ap?.shape==='circle'?feature.ap.w:
    feature.type==='stroke'?feature.w:undefined;
  const gerberFinish=layer.kind==='Drill'&&layer.format==='Gerber'&&feature.type==='flash'&&
    /^(?:Plated|NonPlated),/i.test(layer.fileFunction)&&!/^backdrill$/i.test(feature.ap?.function||'')?geometry:undefined;
  const finished=feature.finishedDiameter||feature.holeDiameter||gerberFinish;
  const nominal=layer.kind==='Drill'?geometry:undefined;
  return {
    finished:finished&&finished*scale,
    nominal:nominal&&nominal*scale,
    tool:feature.toolDiameter&&feature.toolDiameter*scale
  };
}

export function holeType(feature,layer) {
  const span=layer.span==='Through'?'Through':layer.span==='Inner'?'Buried':
    ['Top','Bottom','Blind'].includes(layer.span)?'Blind':'';
  if(layer.subtype==='BACKDRILL'||/^backdrill$/i.test(feature.ap?.function||'')) return 'Backdrill';
  if(feature.microvia||layer.subtype?.replaceAll('_','')==='MICROVIA') return 'Microvia';
  if(feature.via) return span?span+' via':feature.drillTechnology==='LASER'?'Laser via':'Via';
  if(feature.type==='stroke') return 'Slot / rout';
  return span?span+' hole':'Hole';
}

export function summarizeBoard(layers) {
  const drills=new Map(), widths=[];
  const cache=new WeakMap();
  function summarize(features,kind) {
    const cached=cache.get(features);
    if(cached?.has(kind)) return cached.get(kind);
    let minimum=Infinity;
    const groups=new Map();
    function add(f,scale,count=1) {
      const sizes=holeDimensions(f,{kind:'Drill'},scale);
      if(!(sizes.finished||sizes.nominal||sizes.tool)) return;
      const key=[f.type,f.plating,f.via,f.microvia,f.drillTechnology,f.ap?.function,
        ...Object.values(sizes).map(n=>n?.toFixed(4))].join('/');
      const group=groups.get(key);
      if(group) group.count+=count;
      else groups.set(key,{f,scale,count});
    }
    for(const f of features) {
      if(f.clear) continue;
      const scale=Math.abs(f.scale??1);
      if(f.type==='group') {
        const child=summarize(f.children,kind);
        minimum=Math.min(minimum,child.minimum*scale);
        for(const row of child.groups.values()) add(row.f,row.scale*scale,row.count);
      } else if(kind==='Drill') add(f,scale);
      else if(f.type==='stroke'&&!f.ap&&!f.approximateWidth&&f.w>0&&f.path.length>1&&
        f.path.some((p,i)=>i&&(p.length>2||p[0]!==f.path[0][0]||p[1]!==f.path[0][1]))) {
        minimum=Math.min(minimum,f.w);
      }
    }
    const result={minimum,groups};
    if(!cached) cache.set(features,new Map([[kind,result]]));
    else cached.set(kind,result);
    return result;
  }
  for(const layer of layers) {
    if(layer.context==='MISC'||!['Copper','Drill'].includes(layer.kind)) continue;
    if(layer.kind==='Copper'&&materialInverted(layer)) continue;
    const {minimum,groups}=summarize(layer.features,layer.kind);
    if(Number.isFinite(minimum)) widths.push({layer:layer.name,width:minimum});
    for(const {f,count,scale} of groups.values()) {
      const sizes=holeDimensions(f,layer,scale);
      const type=holeType(f,layer), span=[layer.from,layer.to].filter(Boolean).join(' → ');
      const key=[type,span,f.plating,f.drillTechnology,...Object.values(sizes).map(n=>n?.toFixed(4))].join('/');
      const row=drills.get(key);
      if(row) row.count+=count;
      else drills.set(key,{type,span,plating:f.plating,technology:f.drillTechnology,...sizes,count});
    }
  }
  return {widths,drills:[...drills.values()].sort((a,b)=>a.type.localeCompare(b.type)||
    (a.finished||a.nominal||a.tool)-(b.finished||b.nominal||b.tool))};
}

export function placedFlash(feature,parents=[]) {
  const centre=parents.reduce((p,group)=>localPoint(...p,group),[feature.x,feature.y]);
  const scale=parents.reduce((s,group)=>s*Math.abs(group.scale??1),Math.abs(feature.scale??1));
  let aperture=feature.ap;
  // IPC wraps standard primitives in a local, one-shape definition.
  if(aperture?.features?.length===1) {
    const child=aperture.features[0];
    if(child.type==='flash'&&!child.clear&&child.x===0&&child.y===0&&!child.angle&&!child.mx&&!child.my&&
      (child.scale??1)===1) aperture=child.ap;
  }
  return {centre,scale,aperture};
}

export function drillReachesCopper(drill,copper,copperLayers) {
  if(drill.span==='Through') return true;
  const within=(n,from,to)=>n>=Math.min(from,to)&&n<=Math.max(from,to);
  const number=copperLayerNumber(copper);
  if(drill.format==='Gerber'&&number!==undefined) {
    const from=Number(/^L(\d+)$/i.exec(drill.from)?.[1]),to=Number(/^L(\d+)$/i.exec(drill.to)?.[1]);
    if(Number.isSafeInteger(from)&&Number.isSafeInteger(to)) return within(number,from,to);
  }
  const lookup=name=>copperLayers.find(l=>l.name.toLowerCase()===name?.toLowerCase());
  const from=lookup(drill.from),to=lookup(drill.to);
  if(from&&to) {
    if(copper===from||copper===to) return true;
    const first=copperLayerNumber(from),last=copperLayerNumber(to);
    if([number,first,last].every(Number.isFinite)) return within(number,first,last);
    if([copper,from,to].every(l=>!l.manualAssignment)) {
      if([copper.order,from.order,to.order].every(Number.isFinite)) return within(copper.order,from.order,to.order);
      return within(copperLayers.indexOf(copper),copperLayers.indexOf(from),copperLayers.indexOf(to));
    }
  }
  if(copper.side==='Top') return !['Bottom','Inner'].includes(drill.span);
  if(copper.side==='Bottom') return !['Top','Inner'].includes(drill.span);
  return true;
}
