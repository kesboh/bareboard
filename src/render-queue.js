import {Artwork} from './artwork.js';
import {TileRenderer} from './tile-renderer.js';

export class RenderQueue {
  constructor(makeWorker,createSurface) {
    this.makeWorker=makeWorker;this.createSurface=createSurface;this.epoch=0;
  }
  tracePort(indices,onLost) {
    if(!this.imported) return;
    const {port1,port2}=new MessageChannel();
    this.worker.postMessage({tracePort:port1,stepIndex:this.geometry.stepIndex,indices},[port1]);
    this.traceLost=onLost;
    return port2;
  }
  releaseTrace() {this.traceLost=null;}
  reset(geometry,importWorker) {
    this.epoch++;
    this.releaseTrace();
    // An imported board can change step or assignment without cloning the
    // geometry back to its worker. A new board explicitly replaces the worker.
    if(!geometry||!this.imported||importWorker!==undefined) {
      this.worker?.terminate();
      this.worker=importWorker??null;
      this.imported=Boolean(this.worker);
    }
    this.initialized=false;
    this.renderer=null;
    this.geometry=geometry;
    this.sentLayers=new Set();
  }
  request(request,done,stillWanted) {
    const epoch=this.epoch;
    const fallback=()=>{
      // A renderer can fail while a trace waits for its geometry port.
      const retry=this.traceLost;
      this.releaseTrace();
      retry?.();
      this.renderLocally(request,done,stillWanted,epoch);
    };
    if(this.worker||this.makeWorker) {
      try {
        const worker=this.worker??=this.makeWorker();
        const fail=()=>{
          if(epoch!==this.epoch||this.worker!==worker) return;
          worker.terminate();this.worker=null;this.imported=false;this.makeWorker=null;
          fallback();
        };
        worker.onmessage=({data})=>{
          if(epoch!==this.epoch||this.worker!==worker||data.epoch!==undefined&&data.epoch!==epoch) {
            data.image?.close?.();return;
          }
          if(data.error) return fail();
          if(data.pixels) {
            try {
              const {width,height,pixels}=data;
              const image=this.createSurface();
              image.width=width;image.height=height;
              image.getContext('2d').putImageData(new ImageData(pixels,width,height),0,0);
              data.image=image;
            } catch {return fail();}
          }
          done(data);
        };
        worker.onerror=fail;
        if(!this.initialized) {
          const {backdrop,bounds,profile,allBounds,stepIndex}=this.geometry;
          worker.postMessage({initialize:{backdrop,bounds,profile,allBounds,stepIndex,epoch,pixelTransfer:globalThis.bareboardPixelTransfer===true}});
          this.initialized=true;
        }
        const newLayers=request.options.visible.filter(([i])=>!this.sentLayers.has(i))
          .map(([i])=>{
            const layer=this.geometry.layers[i];
            if(!this.imported) return [i,layer];
            const {features,layerProfile,featureIds,...metadata}=layer;
            return [i,metadata];
          });
        worker.postMessage(newLayers.length?{...request,newLayers}:request);
        for(const [i] of newLayers) this.sentLayers.add(i);
        return;
      } catch {
        this.worker?.terminate();this.worker=null;this.imported=false;this.makeWorker=null;
      }
    }
    fallback();
  }
  renderLocally(request,done,stillWanted,epoch) {
    let job;
    const slice=()=>{
      if(epoch!==this.epoch) return;
      if(!stillWanted()) {
        // A suspended layer may have a saved transform or an active clip.
        this.renderer=null;done(null);return;
      }
      if(!job) {
        if(!this.renderer) {
          const artwork=new Artwork(this.createSurface);
          const {layers,backdrop,bounds,profile,allBounds}=this.geometry;
          artwork.configure(layers,backdrop,bounds,profile);
          artwork.allBounds=allBounds;
          this.renderer=new TileRenderer(artwork,backdrop);
        }
        job=this.renderer.render(request,this.geometry.layers,source=>{
          const out=this.createSurface();out.width=source.width;out.height=source.height;
          out.getContext('2d').drawImage(source,0,0);return out;
        });
      }
      const until=performance.now()+4;
      do {
        const step=job.next();
        if(step.done) {done(step.value);return;}
      } while(performance.now()<until);
      requestAnimationFrame(slice);
    };
    requestAnimationFrame(slice);
  }
}
