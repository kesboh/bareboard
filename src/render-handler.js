import {Artwork} from './artwork.js';
import {TileRenderer} from './tile-renderer.js';

export function renderHandler(boards) {
  let renderer,layers,source,epoch,pixelTransfer;
  return ({data})=>{
    // Gerber imports retain the original geometry here. Clone just the
    // requested layers directly to the tracer, off the UI thread.
    if(data.tracePort) {
      try {
        const originals=boards[data.stepIndex].layers;
        data.tracePort.postMessage({geometry:data.indices.map(i=>{
          const {features,layerProfile}=originals[i];
          return {features,layerProfile};
        })});
      } catch(error) {data.tracePort.postMessage({error:error.message});}
      finally {data.tracePort.close();}
      return;
    }
    try {
      if(data.initialize) {
        epoch=data.initialize.epoch;
        pixelTransfer=data.initialize.pixelTransfer;
        source=boards?.[data.initialize.stepIndex].layers;
        layers=[];
        const {backdrop,bounds,profile,allBounds}=data.initialize;
        const artwork=new Artwork(()=>new OffscreenCanvas(1,1));
        artwork.configure(layers,backdrop,bounds,profile);
        artwork.allBounds=allBounds;
        renderer=new TileRenderer(artwork,backdrop);
        return;
      }
      for(const [i,layer] of data.newLayers??[]) {
        layers[i]=source?{...layer,features:source[i].features,layerProfile:source[i].layerProfile}:layer;
      }
      const job=renderer.render(data,layers,canvas=>pixelTransfer
        ? canvas.getContext('2d').getImageData(0,0,canvas.width,canvas.height)
        : canvas.transferToImageBitmap());
      let step=job.next();
      while(!step.done) step=job.next();
      const result=step.value;
      if(pixelTransfer&&result.image) {
        const {image,...meta}=result;
        self.postMessage({...meta,epoch,pixels:image.data,width:image.width,height:image.height},[image.data.buffer]);
      } else self.postMessage({...result,epoch},result.image?[result.image]:[]);
    } catch(error) {
      self.postMessage({error:error.message,epoch});
    }
  };
}
