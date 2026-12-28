import {readFile} from 'node:fs/promises';
import {availableParallelism} from 'node:os';
import {basename} from 'node:path';
import {parseArgs} from 'node:util';
import {Worker,isMainThread,parentPort,workerData} from 'node:worker_threads';
import Clip from 'clipper-lib';
import {demo} from '../src/demo.js';
import {importBoard} from '../src/importer.js';
import {profileRegion} from '../src/materials.js';
import {measurementPool,measurementLayers} from '../src/measurement-pool.js';

if(!isMainThread) {
  globalThis.ClipperLib=Clip;
  let stages;
  globalThis.self={postMessage:data=>parentPort.postMessage(data.result&&stages?{...data,stages}:data)};
  await import('../src/analysis-worker.js');
  parentPort.on('message',data=>{
    if(workerData.profile) {
      stages={};
      let last=performance.now(),usage=process.threadCpuUsage?.();
      // Measure each worker locally so descheduling can be distinguished
      // from actual geometry work on Node versions with per-thread CPU time.
      data.mark=name=>{
        const now=performance.now(),cpu=process.threadCpuUsage?.();
        const stage=stages[name]??={ms:0};
        stage.ms+=now-last;
        if(cpu) stage.cpuMs=(stage.cpuMs||0)+(cpu.user+cpu.system-usage.user-usage.system)/1000;
        usage=cpu;last=now;
      };
    }
    self.onmessage({data});
  });
} else {
  const {values,positionals:[path]}=parseArgs({allowPositionals:true,
    options:{js:{type:'boolean'},profile:{type:'boolean'},workers:{type:'string'}}});
  const limit=Number(values.workers??Math.max(1,availableParallelism()-1));
  if(!Number.isInteger(limit)||limit<1) throw Error('Expected --workers to be a positive integer.');
  const board=path?await importBoard([new File([await readFile(path)],basename(path))]):demo;
  const step=board.boards.find(s=>s.name===board.initial);
  const layers=measurementLayers(step.layers);
  const input={task:'manufacturing',layers,profile:board.backdrop||profileRegion(step.layers),
    declared:step.stackup?.copperCount,accelerate:!values.js};
  const times=[],profile=values.profile?{}:undefined;
  let workers=0;
  function createWorker() {
    const worker=new Worker(new URL(import.meta.url),{workerData:{profile:values.profile}});
    const id=++workers;
    let start,stage;
    const adapter={
      postMessage(data) {
        stage=layers[data.part]?.name??data.part??'Board';
        start=performance.now();
        worker.postMessage(data);
      },
      terminate:()=>worker.terminate()
    };
    worker.on('message',data=>{
      if(data.stages) for(const [name,sample] of Object.entries(data.stages)) {
        const total=profile[name]??={};
        for(const [key,value] of Object.entries(sample)) total[key]=(total[key]||0)+value;
      }
      if(data.result) times.push({worker:id,stage,ms:Math.round(performance.now()-start),wasm:!!data.wasm});
      adapter.onmessage({data});
    });
    worker.on('error',error=>adapter.onerror(error));
    return adapter;
  }
  const pool=measurementPool(createWorker,limit);
  const start=performance.now();
  const {results,notes}=await new Promise((resolve,reject)=>{
    pool.onerror=reject;
    pool.onmessage=({data})=>{
      if(data.error) reject(Error(data.error));
      if(data.result) resolve(data.result);
    };
    pool.postMessage(input);
  }).finally(()=>pool.terminate());
  if(profile) for(const sample of Object.values(profile)) {
    for(const key of Object.keys(sample)) sample[key]=Math.round(sample[key]);
  }
  console.log(JSON.stringify({board:board.name,step:step.name,totalMs:Math.round(performance.now()-start),
    workers,profile,times,notes,measurements:results.map(({layer,index,related,name,value})=>({layer,index,related,name,mm:value}))},null,2));
}
