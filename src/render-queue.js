import {Artwork} from './artwork.js';
import {TileRenderer} from './tile-renderer.js';

export class RenderQueue {
  constructor(makeWorker,createSurface) {
    this.makeWorker=makeWorker;this.createSurface=createSurface;this.epoch=0;
  }
  reset(geometry) {
    this.epoch++;
    this.worker?.terminate();this.worker=null;this.renderer=null;
    this.geometry=geometry;
    this.sentLayers=new Set();
  }
  request(request,done,stillWanted) {
    const epoch=this.epoch;
    const fallback=()=>this.renderLocally(request,done,stillWanted,epoch);
    if(this.makeWorker) {
      try {
        if(!this.worker) {
          this.worker=this.makeWorker();
          const {backdrop,bounds,profile,allBounds}=this.geometry;
          this.worker.postMessage({initialize:{backdrop,bounds,profile,allBounds}});
        }
        const worker=this.worker;
        const fail=()=>{
          if(epoch!==this.epoch||this.worker!==worker) return;
          worker.terminate();this.worker=null;this.makeWorker=null;
          fallback();
        };
        worker.onmessage=({data})=>{
          if(epoch!==this.epoch||this.worker!==worker) {data.image?.close();return;}
          if(data.error) fail();
          else done(data);
        };
        worker.onerror=fail;
        const newLayers=request.options.visible.filter(([i])=>!this.sentLayers.has(i))
          .map(([i])=>[i,this.geometry.layers[i]]);
        worker.postMessage(newLayers.length?{...request,newLayers}:request);
        for(const [i] of newLayers) this.sentLayers.add(i);
        return;
      } catch {
        this.worker?.terminate();this.worker=null;this.makeWorker=null;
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
