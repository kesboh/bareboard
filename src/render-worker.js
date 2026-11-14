import {Artwork} from './artwork.js';
import {TileRenderer} from './tile-renderer.js';

let renderer,layers;
self.onmessage=({data})=>{
  try {
    if(data.initialize) {
      layers=[];
      const {backdrop,bounds,profile,allBounds}=data.initialize;
      const artwork=new Artwork(()=>new OffscreenCanvas(1,1));
      artwork.configure(layers,backdrop,bounds,profile);
      artwork.allBounds=allBounds;
      renderer=new TileRenderer(artwork,backdrop);
      return;
    }
    for(const [i,layer] of data.newLayers??[]) layers[i]=layer;
    const job=renderer.render(data,layers,canvas=>canvas.transferToImageBitmap());
    let step=job.next();
    while(!step.done) step=job.next();
    const result=step.value;
    self.postMessage(result,result.image?[result.image]:[]);
  } catch(error) {
    self.postMessage({error:error.message});
  }
};
