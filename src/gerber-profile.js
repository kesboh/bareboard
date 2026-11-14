import {boardBounds, featureBounds, region, sheet, stroke} from './model.js';
import {profileRegion} from './materials.js';

function strokeKey(f) {
  if(f.type==='stroke'&&!f.clear&&f.w>0) return JSON.stringify([f.w,f.path]);
}

export function recoverGerberOutline(layers) {
  if(layers.some(l=>l.kind==='Outline')) return;
  const films=layers.filter(l=>l.embeddedOutline&&['Copper','Solder mask','Paste','Silkscreen'].includes(l.kind));
  const drills=layers.filter(l=>l.kind==='Drill'&&l.features.some(f=>f.type==='flash'));
  if(drills.length===0||!films.some(l=>l.kind==='Copper')||!films.some(l=>l.kind==='Solder mask')) return;

  let common=new Map();
  for(const feature of films[0].features) {
    const key=strokeKey(feature);
    if(key) common.set(key,feature);
  }
  for(const film of films.slice(1)) {
    const keys=new Set(film.features.map(strokeKey));
    common=new Map([...common].filter(([key])=>keys.has(key)));
  }
  const byWidth=new Map();
  for(const feature of common.values()) {
    if(!byWidth.has(feature.w)) byWidth.set(feature.w,[]);
    byWidth.get(feature.w).push(feature);
  }

  const [left,bottom,right,top]=boardBounds(drills);
  const candidates=[];
  for(const [width,features] of byWidth) {
    const profile=profileRegion([{kind:'Outline',features}]);
    if(!profile) continue;
    for(const path of profile.paths) {
      const [x,y,x2,y2]=featureBounds(region([path]));
      if(x>left||y>bottom||x2<right||y2<top) continue;
      const margin=Math.max(3,Math.min(right-left,top-bottom)*.1);
      if(left-x>margin||bottom-y>margin||x2-right>margin||y2-top>margin) continue;
      candidates.push({path,width});
    }
  }
  if(candidates.length!==1) return;
  const [{path,width}]=candidates;
  layers.push(sheet('Board outline (shared artwork)','Outline','',[stroke(path,width)],'Gerber',{profile:true,assignmentSource:'Shared artwork'}));
}
