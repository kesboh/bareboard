import {placementKey} from './inspection.js';
import {copperLayerNumber} from './model.js';
import {drillReachesCopper,placedFlash} from './board-details.js';

function namedVoltage(name) {
  const match=/(?:^|[+_/])([PN−-]?)(\d{1,2}(?:[.P]\d+)?)V(\d{0,2})(?:$|[_/])/i.exec(name);
  if(!match) return;
  const [,prefix,whole,fraction]=match;
  const value=Number(whole.replace(/P/i,'.')+(fraction?'.'+fraction:''));
  return /[N−-]/i.test(prefix)?-value:value;
}

export function railVoltage(name) {
  return namedVoltage(name)||3.3;
}

function suggestion(r,parts,key) {
  const {component,pin}=r.info;
  const label=r.f.pinName||pin||'';
  if(/^(VIN|V_IN|IN|GND|VSS|FB|EN|SW)\d*$/i.test(label)) return;
  if(/^(V_?OUT|OUT|VO|REGOUT)[_-]?\d*$/i.test(label)) return 'Output pin';
  if(!component) return;
  const records=parts.get(component)?.filter(p=>placementKey(p.parents)===key)||[];
  const part=records.find(p=>p.f.part)?.f.part||'';
  if(/regulat|\bLDO|DC[- /]?DC|buck|boost|converter|(?:AMS|LM|AP|LD)1117|LM(?:78|25|26|31)|TPS(?:5|6|7)|MCP17/i.test(part)||
     /^(?:VR|REG|LDO|DCDC)\d/i.test(component)) return 'Regulator / converter';
  if(/^(J|P|CN|CON|X)\d/i.test(component)||/connector|header|barrel|USB/i.test(part)) return 'Connector';
  if(/^(U|IC)\d/i.test(component)&&records.some(p=>p.info.net!==r.info.net&&
    (/^(?:VIN|VBUS|VBAT|VCC)$/i.test(p.info.net)||namedVoltage(p.info.net)))) return 'IC on another rail';
}

export function powerPads(members,parts,copper) {
  const pads=new Map();
  // Prefer the actual flash over a coincident test point or drill. A plated
  // pin may be repeated on every foil, but takes only one share of a load.
  for(const r of members) {
    if(r.f.type!=='flash'||r.info.plating==='Non-plated') continue;
    const {component,pin}=r.info,key=placementKey(r.parents),[x,y]=r.centre;
    const {aperture,scale}=placedFlash(r.f,r.parents);
    const opening=(r.f.holeDiameter||aperture.hole||(r.layer.kind==='Drill'?aperture.w:0))*scale;
    let i=copper.indexOf(r.layer);
    if(r.layer.kind==='Netlist') {
      const n=r.f.accessLayer;
      i=n?copper.findIndex((l,j)=>(copperLayerNumber(l)??(l.side==='Bottom'?copper.length:j+1))===n):0;
    }
    if(r.layer.kind==='Drill') i=copper.findIndex(l=>drillReachesCopper(r.layer,l,copper));
    if(!copper[i]) continue;
    const id=[x.toFixed(4),y.toFixed(4),component||'',pin||'',component&&pin||opening?'':i].join('/');
    const old=pads.get(id);
    if(old&&(old.copper||r.layer.kind!=='Copper')) continue;
    const width=aperture.w?scale*Math.min(aperture.w,aperture.h||aperture.w):
      Math.min(r.bounds[2]-r.bounds[0],r.bounds[3]-r.bounds[1]);
    const label=component?[component,pin].filter(Boolean).join('.'):'L'+(i+1)+' · '+x.toFixed(2)+', '+y.toFixed(2);
    pads.set(id,{x,y,i,id,key,label,component,pin,opening,radius:.32*width,copper:r.layer.kind==='Copper',
      reason:suggestion(r,parts,key)});
  }
  return [...pads.values()];
}

// A trace drawn after a flash wins the viewer's ordinary artwork hit test.
// Also accept a hit inside the central disk of a pad on that same layer.
export function powerPadAt(pads,copper,name,hit,point) {
  if(!hit||hit.info?.net&&hit.info.net!==name) return;
  const flashed=hit.f?.type==='flash';
  const [x,y]=flashed?placedFlash(hit.f,hit.parents).centre:point;
  const i=copper.indexOf(hit.layer);
  let best,nearest=Infinity;
  for(const p of pads) {
    if(i>=0&&p.i!==i&&!p.opening) continue;
    const d=Math.hypot(p.x-x,p.y-y);
    // A named test point may coincide with an anonymous copper flash.
    if(d<=(flashed ? .003 : p.radius)&&(d<nearest||d===nearest&&!best?.component&&p.component)) {
      nearest=d;best=p;
    }
  }
  return best;
}

// Group only the chosen pads, keeping different panel placements distinct.
// Unidentified contacts share a fallback group without inventing a reference.
export function pinGroups(pads) {
  const groups=new Map();
  for(const p of pads) {
    const component=p.component&&!/^VIA$/i.test(p.component)?p.component:null;
    const key=component?p.key:null;
    const id=JSON.stringify([key,component]);
    if(!groups.has(id)) groups.set(id,{component,key,pins:[]});
    groups.get(id).pins.push(p);
  }
  return [...groups.values()];
}

export function partLoads(pads) {
  return pinGroups(pads).filter(group=>group.component);
}

// Splitting the selection into editable loads must preserve the total draw
// and the current at every pad, even when groups have different pin counts.
export function pickedLoads(pins,current,unit,separate) {
  const groups=separate?pinGroups(pins):[{pins}];
  return groups.map(group=>({pins:group.pins,current:current*(group.pins.length/pins.length),unit}));
}

const pinOrder=new Intl.Collator(undefined,{numeric:true});
export function pinNames(pins) {
  return pins.map(p=>p.pin||'('+p.x.toFixed(2)+', '+p.y.toFixed(2)+')')
    .sort(pinOrder.compare).join(', ');
}
