export const TAU = Math.PI * 2;
export const point = (x, y) => [x, y];
export const mod = (n, m) => ((n % m) + m) % m;
export const radians = degrees => degrees * Math.PI / 180;

export function arcAngles(start, end) {
  const a = Math.atan2(start[1] - end[3], start[0] - end[2]);
  const b = Math.atan2(end[1] - end[3], end[0] - end[2]);
  const sweep = end[4] ? -mod(a - b, TAU) : mod(b - a, TAU);
  return [a, a + (Math.abs(sweep) < 1e-10 ? (end[4] ? -TAU : TAU) : sweep)];
}

export function sheet(name, kind, side, features, format, extra = {}) {
  return {name, kind, side, features, format, ...extra};
}
export const stroke = (path, w, extra = {}) => ({type:'stroke', path, w, ...extra});
export const flash = (x,y,ap, extra = {}) => ({type:'flash', x,y,ap, ...extra});
export const region = (paths, extra = {}) => ({type:'region', paths, ...extra});
export const circle = (w, hole = 0) => ({shape:'circle', w, h:w, hole});
export const rectangle = (w,h = w,hole = 0,r = 0) => ({shape:'rect', w,h,hole,r});
export const label = (x,y,text,h,extra = {}) => ({type:'text', x,y,text,h, ...extra});

export function layerType(name, attribute = '') {
  const value = (attribute || name).toLowerCase();
  const raw = name.toLowerCase();
  let kind = 'Other';
  if (/component|assembly|assy|comp_[+-]/.test(value)) kind = 'Components';
  else if (/drill|plated|npth|^rout,|^rout$|\.drl$|\.xln$|\.exc$|\.tap$|\.drd$|^holes/.test(value)) kind = 'Drill';
  else if (/profile|outline|edge[_. -]?cuts|board.?outline|\.gko$|\.gm1$|\.gml$|\.gbrout$/.test(value)) kind = 'Outline';
  else if (/solder.?mask|solder.?resist|smask|f_mask|b_mask|\.gts$|\.gbs$|(^|[^a-z])mask/.test(value)) kind = 'Solder mask';
  else if (/legend|silk|overlay|f_silks|b_silks|\.gto$|\.gbo$/.test(value)) kind = 'Silkscreen';
  else if (/paste|stencil|\.gtp$|\.gbp$/.test(value)) kind = 'Paste';
  else if (/copper|signal|power_ground|^plane(?:,|$)|conductor|^mixed(?:,|$)|\.gtl$|\.gbl$|\.gp?\d+$|[_.]cu\.|[._-]l\d+[._-]/.test(value)) kind = 'Copper';
  const specified = /(?:^|[,_.+\s-])(top|bottom|bot|front|back|inner|internal|inr|int)(?:$|[,_.\s-])/.exec(value)?.[1];
  let side = ({top:'Top',front:'Top',bottom:'Bottom',bot:'Bottom',back:'Bottom',inner:'Inner',internal:'Inner',inr:'Inner',int:'Inner'})[specified];
  if (!side && /(?:^|[._-])f_(?:cu|mask|silk|paste)|\.gt[lsop]$/.test(raw)) side = 'Top';
  if (!side && /(?:^|[._-])b_(?:cu|mask|silk|paste)|\.gb[lsop]$/.test(raw)) side = 'Bottom';
  if (!side && /int\d|inner\d|\.gp?\d+$|\.l\d+\./.test(raw)) side = 'Inner';
  return {kind, side:side || ''};
}

export function copperLayerNumber(layer) {
  if(layer.kind!=='Copper') return;
  if(layer.manualAssignment||layer.copperNumber!==undefined) return layer.copperNumber;
  const declared=Number(/^Copper,L(\d+)(?:,|$)/i.exec(layer.fileFunction)?.[1]);
  if(Number.isSafeInteger(declared)&&declared>0) return declared;
  if(layer.side==='Top') return 1;
}

export function compareCopperLayers(a,b) {
  const sideOrder={Top:0,Bottom:2};
  return (sideOrder[a.side]??1)-(sideOrder[b.side]??1)||
    (copperLayerNumber(a)??Infinity)-(copperLayerNumber(b)??Infinity)||0;
}

export function diagnostics() {
  const messages = new Set();
  return {
    warn: message => { if (messages.size < 60) messages.add(message); },
    list: () => Array.from(messages)
  };
}

export function union(dst, src) {
  if (!src || src[0] === Infinity) return dst;
  dst[0] = Math.min(dst[0], src[0]); dst[1] = Math.min(dst[1], src[1]);
  dst[2] = Math.max(dst[2], src[2]); dst[3] = Math.max(dst[3], src[3]);
  return dst;
}
export const emptyBounds = () => [Infinity,Infinity,-Infinity,-Infinity];
export const overlaps = (a,b) => a[0]<=b[2] && a[1]<=b[3] && a[2]>=b[0] && a[3]>=b[1];

function pathBounds(path, out) {
  for (let i=0;i<path.length;i++) {
    const p = path[i];
    union(out,[p[0],p[1],p[0],p[1]]);
    if (i && p.length >= 5) {
      const [a,b] = arcAngles(path[i-1],p);
      const r = Math.hypot(path[i-1][0]-p[2],path[i-1][1]-p[3]);
      for (let index=0;index<4;index++) {
        const angle = index*Math.PI/2;
        if ((p[4] ? mod(a-angle,TAU) : mod(angle-a,TAU)) <= Math.abs(b-a)+1e-9) {
          const x=p[2]+r*Math.cos(angle), y=p[3]+r*Math.sin(angle);
          union(out,[x,y,x,y]);
        }
      }
    }
  }
}
export function localPoint(x,y,f) {
  const a = radians(f.angle || 0);
  x *= (f.mx ? -1 : 1) * (f.scale ?? 1);
  y *= (f.my ? -1 : 1) * (f.scale ?? 1);
  return [f.x+x*Math.cos(a)-y*Math.sin(a),f.y+x*Math.sin(a)+y*Math.cos(a)];
}
export function transformedBounds(b,f) {
  if (b[0] === Infinity) return b;
  const [left,bottom,right,top]=b,scale=f.scale??1;
  const sx=f.mx?-scale:scale,sy=f.my?-scale:scale;
  const a=radians(f.angle||0),cos=Math.cos(a),sin=Math.sin(a);
  const xx=cos*sx,xy=-sin*sy,yx=sin*sx,yy=cos*sy;
  const ax=xx*left,bx=xx*right,ay=xy*bottom,by=xy*top;
  const cx=yx*left,dx=yx*right,cy=yy*bottom,dy=yy*top;
  return [f.x+Math.min(ax,bx)+Math.min(ay,by),f.y+Math.min(cx,dx)+Math.min(cy,dy),
    f.x+Math.max(ax,bx)+Math.max(ay,by),f.y+Math.max(cx,dx)+Math.max(cy,dy)];
}
const boundsCache = new WeakMap();
const localBounds = new WeakMap();
export function featureBounds(f) {
  const cached=boundsCache.get(f);
  if(cached) return cached;
  let b=emptyBounds();
  if (f.type === 'flash' || f.type === 'group') {
    const a=f.ap;
    const children=f.type==='group'?f.children:a?.features;
    if(children) {
      // Panel copies and compound apertures share children, not placement.
      let local=localBounds.get(children);
      if(!local) {
        local=emptyBounds();
        for(const child of children) union(local,featureBounds(child));
        localBounds.set(children,local);
      }
      b=transformedBounds(local,f);
    } else {
      const w=(a?.w || 0)/2, h=(a?.h || a?.w || 0)/2;
      b=a?.shape==='circle' ? [f.x-w*(f.scale??1),f.y-w*(f.scale??1),f.x+w*(f.scale??1),f.y+w*(f.scale??1)] : transformedBounds([-w,-h,w,h],f);
    }
  } else if (f.type === 'text') {
    b=transformedBounds([0,-f.h*.25,f.text.length*f.h*.75,f.h],f);
  } else {
    for (const path of f.paths || [f.path]) pathBounds(path,b);
    if (f.type==='stroke') {
      const e=(f.ap ? Math.hypot(f.ap.w,f.ap.h)*Math.abs(f.scale??1)/2 : f.w/2) || 0;
      b=[b[0]-e,b[1]-e,b[2]+e,b[3]+e];
    }
  }
  boundsCache.set(f,b);
  return b;
}

export function boardBounds(layers, profileOnly = false) {
  const outline=layers.filter(l=>l.kind==='Outline' && l.features.length);
  const selected=profileOnly && outline.length ? outline : layers;
  const b=emptyBounds();
  for (const layer of selected) for (const f of layer.features) union(b,featureBounds(f));
  return b[0] === Infinity ? [0,0,1,1] : b;
}
