import {compareCopperLayers} from './model.js';
import {drillReachesCopper} from './board-details.js';

export function measurementLayers(layers) {
  return layers.map(l=>l.context!=='MISC'&&['Copper','Drill','Solder mask'].includes(l.kind)?l:{kind:'Other'});
}

// Panel repeats can share the same set of children. Count it once per
// definition, including when only a handful of groups form a large layer.
function featureCount(features,cache) {
  if(cache.has(features)) return cache.get(features);
  let n=0;
  for(const f of features) n+=f.type==='group'?featureCount(f.children,cache):1;
  cache.set(features,n);
  return n;
}

// Keep layer positions stable for drill spans and for locating minima on the
// board. Only copy artwork needed by the current job into its worker.
export function measurementPool(createWorker,limit=(navigator.hardwareConcurrency||2)-1) {
  const workers=new Set();
  function terminate() {
    for(const worker of workers) worker.terminate();
    workers.clear();
  }
  function postMessage(request) {
    const {layers}=request;
    const active=kind=>layers.filter(l=>l.context!=='MISC'&&l.kind===kind);
    const copper=active('Copper').sort(compareCopperLayers);
    const films=[...copper,...active('Solder mask')];
    const drills=active('Drill');
    const counts=new Map();
    const size=l=>featureCount(l.features,counts);
    const jobs=[{part:'drills',weight:drills.reduce((n,l)=>n+size(l),0)},
      ...films.map(l=>({part:layers.indexOf(l),weight:size(l)}))];
    // Allow room for the viewer and bound the number of simultaneous polygon
    // heaps. Small jobs can share a worker without paying more startup costs.
    const count=Math.max(1,Math.min(4,limit,jobs.filter(j=>j.weight>=500).length));
    const accelerate=request.accelerate!==false&&films.some(l=>size(l)>=500);
    function addWorker() {
      const worker=createWorker();
      workers.add(worker);
      return worker;
    }
    function serial() {
      terminate();
      try {
        const worker=addWorker();
        worker.onmessage=e=>{if(workers.has(worker)) pool.onmessage(e);};
        worker.onerror=e=>{if(workers.has(worker)) pool.onerror(e);};
        worker.postMessage({...request,accelerate});
      } catch(error) {pool.onerror(error);}
    }
    if(count===1) return serial();

    const metadata=layers.map(({features,featureIds,layerProfile,...rest})=>({...rest,features:[]}));
    const queue=[...jobs].sort((a,b)=>b.weight-a.weight);
    let completed=0;
    function dispatch(worker) {
      const job=queue.shift();
      if(!job) {
        workers.delete(worker);worker.terminate();
        return;
      }
      const {part}=job,layer=layers[part];
      const subset=metadata.slice();
      if(layer) subset[part]=layer;
      for(const drill of drills) {
        if(!layer||layer.kind==='Copper'&&drillReachesCopper(drill,layer,copper)) subset[layers.indexOf(drill)]=drill;
      }
      worker.onmessage=({data})=>{
        if(!workers.has(worker)||data.progress) return;
        if(data.error) return pool.onmessage({data});
        job.output=data.result;
        completed++;
        // Preserve stack order and tie-breaking even when workers finish out of order.
        const results=jobs.flatMap(j=>j.output?.results||[]);
        if(completed===jobs.length) {
          const notes=jobs.flatMap(j=>j.output.notes);
          pool.onmessage({data:{result:{results,notes}}});
        } else {
          pool.onmessage({data:{progress:'Measuring board… '+completed+' / '+jobs.length,partial:results}});
          if(workers.has(worker)) dispatch(worker);
        }
      };
      try {worker.postMessage({...request,layers:subset,part,accelerate:accelerate&&!!layer&&job.weight>=500});}
      catch {serial();}
    }
    try {
      for(let i=0;i<count;i++) addWorker();
    } catch {return serial();}
    for(const worker of [...workers]) {
      if(!workers.has(worker)) break;
      worker.onerror=()=>{if(workers.has(worker)) serial();};
      dispatch(worker);
    }
  }
  const pool={postMessage,terminate};
  return pool;
}
