import {featureBounds, union} from './model.js';

export const TILE=512;
export const GUTTER=2;

export function tileCamera(tile,anchor,flip) {
  const {i,j,s,edge=TILE}=tile,size=edge+2*GUTTER;
  return {x:anchor.x+(i+.5)*edge/s*(flip?-1:1),y:anchor.y-(j+.5)*edge/s,s,flip,width:size,height:size};
}

export function tileRect(tile,origin,scale) {
  const step=(tile.edge??TILE)*scale/tile.s;
  const left=Math.round(origin.x+tile.i*step),top=Math.round(origin.y+tile.j*step);
  return [left,top,Math.round(origin.x+(tile.i+1)*step)-left,Math.round(origin.y+(tile.j+1)*step)-top];
}

export function viewportTiles(origin,s,scale,width,height,edge=TILE) {
  const step=edge*scale/s;
  const left=Math.floor(-origin.x/step),right=Math.ceil((width-origin.x)/step);
  const top=Math.floor(-origin.y/step),bottom=Math.ceil((height-origin.y)/step);
  const cx=(width/2-origin.x)/step,cy=(height/2-origin.y)/step,tiles=[];
  for(let j=top;j<bottom;j++) for(let i=left;i<right;i++) {
    tiles.push({i,j,s,edge,key:edge+'/'+s+'/'+i+'/'+j,distance:(i+.5-cx)**2+(j+.5-cy)**2});
  }
  return tiles.sort((a,b)=>a.distance-b.distance);
}

export class TileRenderer {
  constructor(artwork,backdrop) {
    this.artwork=artwork;
    this.backdrop=backdrop;this.layers=new WeakMap();
    this.detail=artwork.cache();this.preview=artwork.cache();
  }
  *render(request,layers,makeImage) {
    const {camera,signature,options,overview}=request;
    const shown=options.visible.map(([i,opacity])=>{
      const layer=layers[i];
      let copy=this.layers.get(layer);
      if(!copy) {copy={...layer};this.layers.set(layer,copy);}
      copy.opacity=opacity;
      return copy;
    });
    const cache=overview?this.preview:this.detail;
    // The work canvas is reused by the worker; only the finished image is retained.
    const state={...options,board:{...options.board,backdrop:this.backdrop}};
    let extent=this.extent;
    if(overview) {
      extent=yield* this.artwork.layerExtent(shown);
      union(extent,this.artwork.bounds);
      const profile=options.realistic?this.artwork.profile:this.backdrop;
      if(profile) union(extent,featureBounds(profile));
      this.extent=extent;
      this.extentSignature=signature;
    }
    const {x,y,s,width,height}=camera;
    const pad=2/s;
    if(!overview&&this.extentSignature===signature&&extent&&(x+width/2/s<extent[0]-pad||x-width/2/s>extent[2]+pad||
      y+height/2/s<extent[1]-pad||y-height/2/s>extent[3]+pad)) return {image:null,empty:true};
    const artCamera=overview?{
      ...camera,x:(extent[0]+extent[2])/2,y:(extent[1]+extent[3])/2,
      s:Math.min((width-32)/Math.max(.001,extent[2]-extent[0]),(height-32)/Math.max(.001,extent[3]-extent[1]))
    }:camera;
    yield* this.artwork.renderArtwork(cache,state,shown,signature,artCamera,4.5e6,'#102c29',overview);
    const image=makeImage(cache.canvas);
    // transferToImageBitmap clears its source canvas, even when the camera is unchanged.
    cache.signature=null;
    return {image,camera:artCamera};
  }
}
