import {rotationAxes} from './revisions.js';
import {featureBounds,overlaps,compareCopperLayers} from './model.js';
import {holeDimensions,drillReachesCopper} from './board-details.js';
import {items} from './inspection.js';
import {distance} from './measure.js';
import {manufacturing} from './manufacturing.js';
import {materialInverted} from './materials.js';
import {asRegion,combine,islands,filmShapes,plot,profilePaths,sectionIntervals,translate,shapePaths} from './plots.js';
import {createConnectivity} from './connectivity.js';

const copperOf=layers=>layers.filter(l=>l.kind==='Copper'&&l.context!=='MISC').sort(compareCopperLayers);
function drills(layers) {
  const holes=[];
  for(const l of layers) if(l.kind==='Drill'&&l.context!=='MISC') for(const r of items(l)) {
    if(r.clear) continue;
    const {finished,nominal,tool}=holeDimensions(r.f,l,r.scale);
    const diameter=finished||nominal||tool;
    if(diameter) holes.push({...r,diameter});
  }
  return holes;
}

export function connectivityIndex({layers,profile,copperCount},progress=()=>{}) {
  const copper=copperOf(layers);
  if(!copper.length) throw Error('No copper layers assigned.');
  progress('Indexing drill holes and test points…');
  return createConnectivity({layers,profile,copper,copperCount,holes:drills(layers)},progress);
}

export function connectivity(input,progress) {
  const index=connectivityIndex(input,progress);
  return index.list().map(row=>index.select(row));
}

export function measureBoard(input,progress) {
  return manufacturing({...input,copper:copperOf(input.layers),holes:drills(input.layers)},progress);
}

export function section({layers,profile,a,b},progress=()=>{}) {
  const copper=copperOf(layers),length=distance(a,b);
  if(!length) throw Error('Pick two distinct section endpoints.');
  const rows=[],bounds=[Math.min(a[0],b[0]),Math.min(a[1],b[1]),Math.max(a[0],b[0]),Math.max(a[1],b[1])];
  for(const layer of copper) {
    progress('Sectioning '+layer.name);
    if(materialInverted(layer)&&!profile&&!layer.layerProfile) throw Error('A negative plane needs a closed profile.');
    const features=layer.features.filter(f=>overlaps(featureBounds(f),bounds));
    rows.push({name:layer.name,intervals:sectionIntervals(plot({...layer,features},profile),a,b)});
  }
  if(!rows.length) throw Error('No copper layers assigned.');
  const holes=[];
  for(const r of drills(layers)) {
    if(!overlaps(r.bounds,bounds)) continue;
    const ranges=sectionIntervals(shapePaths(r),a,b);
    if(!ranges.length) continue;
    const levels=copper.map((l,i)=>drillReachesCopper(r.layer,l,copper)?i:-1).filter(i=>i>=0);
    if(levels.length) holes.push({ranges,first:levels[0],last:levels.at(-1),diameter:r.diameter,plating:r.info.plating});
  }
  return {rows,holes,length,body:profile?sectionIntervals(profilePaths(profile),a,b):[[0,length]]};
}

export function comparePlots({a,b,profileA,profileB,shift,rotation,summary},engine) {
  const resolve=engine?.resolve??combine;
  const draw=engine?filmShapes(engine):shapePaths;
  const paths=(layer,profile)=>plot(layer,profile,false,undefined,undefined,undefined,resolve,draw);
  const before=paths(a,profileA),after=translate(paths(b,profileB),shift,rotationAxes(rotation));
  const changes=[];
  function difference(type,left,right) {
    const groups=engine?resolve(left,right,'Difference',true):islands(combine(left,right,'Difference'));
    for(const part of groups) changes.push({type,bounds:summary?undefined:featureBounds(asRegion(part))});
    if(!summary) return asRegion(groups.flat());
  }
  const added=difference('Added',after,before),removed=difference('Removed',before,after);
  if(summary) return {changes};
  return {before:asRegion(before),after:asRegion(after),added,removed,changes};
}
