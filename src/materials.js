import {boardBounds, featureBounds, localPoint, overlaps, region} from './model.js';

export const materialSwatches={
  Laminate:'#98683e', Copper:'#e2a467', 'Solder mask':'#086448', Paste:'#a8adb1',
  Silkscreen:'#eae5d2', Outline:'#bc9969', Drill:'#657487'
};

export const layerMicrons=mm=>Number((mm*1000).toFixed(mm<.001?6:2));

export function layerThickness(mm,fromWeight=false) {
  if(!(mm>0&&Number.isFinite(+mm))) return '—';
  return (fromWeight?'≈ ':'')+layerMicrons(mm)+' µm';
}

export function materialInverted(layer) {
  if(layer.format==='Gerber') {
    // Legacy mask artwork and Altium internal planes conventionally draw clearances.
    const polarity=layer.fileAttributes?.FilePolarity?.toLowerCase();
    if(polarity==='positive'||polarity==='negative') return (polarity==='negative')!==Boolean(layer.negative);
    return layer.kind==='Solder mask'||(layer.kind==='Copper'&&/\.gp\d+$/i.test(layer.name))||Boolean(layer.negative);
  }
  // ODB++ mask shapes are clearances even with positive matrix polarity.
  // IPC-2581 pad features on a positive solder mask describe the openings.
  return layer.kind==='Solder mask' ? !layer.negative : Boolean(layer.negative);
}

export function profileBounds(profile) {
  const bounds=featureBounds(profile);
  if(!profile.toolpath) return bounds;
  // A straight cutter pass along an extreme sets the finished edge one radius inward.
  const insets=bounds.map((edge,index)=>{
    const axis=index%2;
    const pass=profile.toolpath.find(f=>f.path.length===2&&f.path[1].length===2&&
      f.path.every(p=>Math.abs(p[axis]-edge)<.0001)&&
      Math.abs(f.path[1][1-axis]-f.path[0][1-axis])>f.w);
    return pass?pass.w/2:0;
  });
  return bounds.map((edge,index)=>edge+insets[index]*(index<2?1:-1));
}

export function profileRegion(layers) {
  const tolerance=.0001;
  const key=p=>[Math.round(p[0]/tolerance),Math.round(p[1]/tolerance)].join('/');
  function collect(features, transform) {
    return features.flatMap(f=>{
      if(f.clear||f.outlineOnly) return [];
      if(f.type==='group') return collect(f.children,p=>{
        const point=localPoint(p[0],p[1],f);
        if(p.length>=5) point.push(...localPoint(p[2],p[3],f),Boolean(p[4])!==(Boolean(f.mx)!==Boolean(f.my)));
        return transform(point);
      });
      if(f.type==='region') return f.paths.filter(path=>path.length>1).map(path=>[...path,path[0]].map(transform));
      if(f.type==='stroke') return [f.path.map(transform)];
      return [];
    });
  }
  function reverse(path) {
    const out=[path.at(-1).slice(0,2)];
    for(let i=path.length-1;i>0;i--) {
      const p=path[i], prev=path[i-1].slice(0,2);
      out.push(p.length>=5?[...prev,p[2],p[3],!p[4]]:prev);
    }
    return out;
  }
  // A profile can be a series of unordered line and arc strokes.
  const priority=layer=>layer.profile?2:layer.toolpath?0:1;
  const outlines=layers.filter(l=>l.kind==='Outline').sort((a,b)=>priority(b)-priority(a));
  for(const layer of outlines) {
    const paths=collect(layer.features,p=>p).filter(p=>p.length>1);
    const ends=new Map(), closed=[];
    for(const path of paths) {
      const a=key(path[0]),b=key(path.at(-1));
      if(a===b) { if(path.length>2||path[1].length>=5) closed.push(path); continue; }
      for(const end of [a,b]) {
        if(!ends.has(end)) ends.set(end,[]);
        ends.get(end).push(path);
      }
    }
    // Remove dangling branches so a dimension line attached to the edge cannot break a loop.
    const openEnds=[...ends.keys()].filter(end=>ends.get(end).length===1);
    for(let i=0;i<openEnds.length;i++) {
      const end=openEnds[i], links=ends.get(end);
      if(links.length!==1) continue;
      const path=links.pop();
      const a=key(path[0]), b=key(path.at(-1)), opposite=ends.get(a===end?b:a);
      opposite.splice(opposite.indexOf(path),1);
      if(opposite.length===1) openEnds.push(a===end?b:a);
    }
    const used=new Set();
    for(const first of paths) {
      const start=key(first[0]);
      let end=key(first.at(-1));
      if(start===end||used.has(first)||ends.get(start)?.length!==2||!ends.get(start).includes(first)) continue;
      const contour=[...first];
      used.add(first);
      while(end!==start&&ends.get(end)?.length===2) {
        const next=ends.get(end).find(path=>!used.has(path));
        if(!next) break;
        used.add(next);
        const part=key(next[0])===end?next:reverse(next);
        for(let i=1;i<part.length;i++) contour.push(part[i]);
        end=key(part.at(-1));
      }
      if(end===start&&contour.length>2) closed.push(contour);
    }
    if(closed.length) {
      // An IPC drawing named BOARD_OUTLINE may have an open perimeter
      // and a closed title block entirely outside the drilled board.
      if(layer.format==='IPC-2581'&&layer.assignmentSource==='Layer name'&&openEnds.length) {
        const drills=layers.filter(l=>l.kind==='Drill'&&l.features.length);
        if(drills.length&&!overlaps(featureBounds(region(closed)),boardBounds(drills))) continue;
      }
      // Mechanical artwork can also contain closed lettering. Discard small, detached contours
      // only when the layer contains a dominant perimeter and an open stroke was discarded.
      if(layer.format==='Gerber'&&openEnds.length) {
        const measured=closed.map(path=>{
          const bounds=featureBounds(region([path]));
          return {path,bounds,area:(bounds[2]-bounds[0])*(bounds[3]-bounds[1])};
        }).sort((a,b)=>b.area-a.area);
        const [largest,next]=measured;
        if(next&&largest.area>next.area*100) {
          const [x,y,right,top]=largest.bounds;
          return region(measured.filter(({bounds:b})=>b[0]>=x&&b[1]>=y&&b[2]<=right&&b[3]<=top).map(item=>item.path));
        }
      }
      return region(closed,layer.toolpath?{toolpath:layer.features}:undefined);
    }
  }
}
