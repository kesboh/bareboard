import {Viewer} from './viewer.js';
import {Artwork} from './artwork.js';

export function saveBlob(blob,name) {
  const url=URL.createObjectURL(blob),a=document.createElement('a');
  a.href=url;a.download=name.replace(/[\\/:*?"<>|]/g,'_');a.click();
  setTimeout(()=>URL.revokeObjectURL(url),60000);
}

// Replace the browser's default PNG pixel density with the requested print scale.
export async function density(blob,dpi) {
  const bytes=new Uint8Array(await blob.arrayBuffer()),view=new DataView(bytes.buffer);
  const chunk=new Uint8Array(21),out=new DataView(chunk.buffer);
  out.setUint32(0,9);chunk.set([112,72,89,115],4);
  const ppm=Math.round(dpi/.0254);
  out.setUint32(8,ppm);out.setUint32(12,ppm);chunk[16]=1;
  let crc=0xffffffff;
  for(const byte of chunk.slice(4,17)) {
    crc^=byte;
    for(let i=0;i<8;i++) crc=(crc>>>1)^((crc&1)?0xedb88320:0);
  }
  out.setUint32(17,~crc);
  const parts=[bytes.slice(0,33),chunk];
  for(let pos=33;pos+12<=bytes.length;) {
    const end=pos+12+view.getUint32(pos);
    if(view.getUint32(pos+4)!==0x70485973) parts.push(bytes.subarray(pos,end));
    pos=end;
  }
  return new Blob(parts,{type:'image/png'});
}

export function exportCamera(viewer,scope,value,unit) {
  const [l,b,r,t]=viewer.bounds;
  const current=scope==='View',v=viewer.view;
  const w=current?viewer.width/v.s:Math.max(.01,r-l),h=current?viewer.height/v.s:Math.max(.01,t-b);
  const s=unit==='DPI'?value/25.4:value/w;
  const width=Math.round(w*s),height=Math.round(h*s);
  if(!(width>0&&height>0&&width<=16384&&height<=16384&&width*height<=64000000)) throw Error('Choose a size up to 64 MP and 16,384 px per side.');
  return {x:current?v.x:(l+r)/2,y:current?v.y:(b+t)/2,flip:v.flip,width,height,s};
}

export async function exportPng(state,viewer,camera,options,signal) {
  const create=()=>document.createElement('canvas'),canvas=create();
  const {width,height,s,x,y,flip}=camera;
  canvas.width=width;canvas.height=height;
  const ctx=canvas.getContext('2d');
  if(options.background) {ctx.fillStyle=options.background;ctx.fillRect(0,0,width,height);}
  const shown=state.layers.filter(l=>options.layer?l===options.layer:(state.solo?state.active===l:l.visible)&&l.opacity>0);
  if(!shown.length) throw Error('Enable a layer before exporting.');
  const art=new Artwork(create),cache=art.cache();
  const st={...state,board:{...state.board},grid:options.grid,hideScale:!options.scale,
    measure:[],dimensions:options.dimensions?state.dimensions:[],cursor:null,snap:null};
  if(options.layer) {
    st.solo=true;st.realistic=false;st.board.backdrop=null;
    shown[0]={...options.layer,opacity:1};
  }
  art.configure(state.layers,state.board.backdrop,viewer.bounds,viewer.profile);
  const frame=new Viewer(canvas,create(),()=>st);
  const dpr=Math.max(1,width/1600);
  Object.assign(frame,{width:width/dpr,height:height/dpr,dpr,view:{x,y,s:s/dpr,flip}});
  ctx.setTransform(dpr,0,0,dpr,0,0);frame.grid(ctx,st);ctx.resetTransform();
  const tile=1024,gutter=3;
  let last=performance.now();
  for(let j=0;j<height;j+=tile) for(let i=0;i<width;i+=tile) {
    signal.throwIfAborted();
    const w=Math.min(tile,width-i),h=Math.min(tile,height-j);
    const cam={width:w+2*gutter,height:h+2*gutter,s,flip,
      x:x+(i+w/2-width/2)*(flip?-1:1)/s,y:y-(j+h/2-height/2)/s};
    for(const _ of art.renderArtwork(cache,st,shown,'export',cam,0,'#102c29',false)) {
      if(performance.now()-last>12) {
        await new Promise(requestAnimationFrame);signal.throwIfAborted();last=performance.now();
      }
    }
    ctx.drawImage(cache.canvas,gutter,gutter,w,h,i,j,w,h);
  }
  frame.overlays(st);
  const png=await new Promise(resolve=>canvas.toBlob(resolve,'image/png'));
  if(!png) throw Error('Image could not be encoded. Try a smaller size.');
  return density(png,s*25.4);
}
