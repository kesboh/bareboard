import {readFile, readdir, stat} from 'node:fs/promises';
import {basename, join, relative} from 'node:path';
import {importBoard} from '../src/importer.js';
import {Worker} from 'node:worker_threads';
import {Viewer} from '../src/viewer.js';

const paths=process.argv.slice(2);
if(!paths.length) {
  console.error('Usage: node scripts/bench-viewer.mjs <board archive or directory> ...');
  process.exit(1);
}
// Canvas operations are stubs. This exercises the actual worker protocol and
// counts work and CPU time without measuring browser raster or compositor cost.
const build=process.env.BAREBOARD_BENCH_BUILD||process.env.TRACEVIEW_BENCH_BUILD||new URL('../dist/index.html',import.meta.url);
const source=(await readFile(build,'utf8'))
  .match(/<script type="text\/plain" id="render-worker-source">([\s\S]*?)<\/script>/)[1];
const canvasSource=`(w=300,h=150)=> {
  const canvas={width:w,height:h,clientWidth:w,clientHeight:h,offsetWidth:w};
  const noop=()=>{};
  const ctx=new Proxy({canvas,beginPath(){counts.paths++;},drawImage(){counts.images++;},
    clearRect(){counts.clears++;},fillRect(){counts.fills++;},moveTo(){counts.vertices++;},
    lineTo(){counts.vertices++;},arc(){counts.vertices++;}}, {get:(o,k)=>o[k]??noop});
  canvas.getContext=()=>ctx;
  return canvas;
}`;
let counts={paths:0,images:0,clears:0,fills:0,vertices:0},frames=[];
const canvas=eval(canvasSource);
globalThis.document={createElement:canvas};
globalThis.devicePixelRatio=2;
globalThis.requestAnimationFrame=f=>frames.push(f);
const frame=()=>{const batch=frames;frames=[];for(const cb of batch) cb();};
const makeWorker=()=> {
  const thread=new Worker(`
    const {parentPort,workerData}=require('node:worker_threads');
    const vm=require('node:vm');
    let counts={paths:0,images:0},start;
    const canvas=eval(workerData.canvasSource);
    const self={postMessage(data) {
      parentPort.postMessage({...data,counts,ms:performance.now()-start});
    }};
    class OffscreenCanvas {
      constructor(w,h) {return Object.assign(canvas(w,h),{transferToImageBitmap(){return {};}});}
    }
    class Path2D {
      moveTo(){counts.vertices++;}
      lineTo(){counts.vertices++;}
      arc(){counts.vertices++;}
      closePath(){}
    }
    vm.runInNewContext(workerData.source,{self,OffscreenCanvas,Path2D});
    parentPort.on('message',data=>{
      counts={paths:0,images:0,clears:0,fills:0,vertices:0};start=performance.now();self.onmessage({data});
    });
  `,{eval:true,workerData:{canvasSource,source}});
  const worker={postMessage(data){thread.postMessage(data);},terminate(){thread.terminate();}};
  thread.on('message',data=>{
    if(data.error) throw Error(data.error);
    work.push(data);
    worker.onmessage({data});
  });
  thread.on('error',error=>{throw error;});
  return worker;
};
let work=[];
async function settle(viewer) {
  frame();
  const stop=performance.now()+15000;
  while(viewer.pending||frames.length) {
    if(performance.now()>stop) throw Error('Timed out waiting for artwork');
    await new Promise(resolve=>setTimeout(resolve,1));frame();
  }
}

function report(phase,updates) {
  const completed=updates.filter(w=>w.image||w.empty);
  const sum=key=>completed.reduce((n,w)=>n+w.counts[key],0);
  console.log(JSON.stringify({phase,replies:completed.length,paths:sum('paths'),vertices:sum('vertices'),images:sum('images'),
    canvasClears:sum('clears'),rectangleFills:sum('fills'),
    workerCpuMs:+completed.reduce((n,w)=>n+w.ms,0).toFixed(1)}));
}

for(const path of paths) {
  const isDirectory=(await stat(path)).isDirectory();
  const files=isDirectory?(await readdir(path,{recursive:true,withFileTypes:true})).filter(d=>d.isFile())
    .map(d=>join(d.parentPath??d.path,d.name)):[path];
  const inputs=await Promise.all(files.map(async file=>new File([await readFile(file)],
    isDirectory?relative(path,file).replaceAll('\\','/'):basename(file))));
  const board=await importBoard(inputs);
  const step=board.boards.find(b=>b.name===board.initial);
  const state={board,layers:step.layers.map((l,index)=>({...l,index,color:'#999999',visible:false,opacity:1})),
    viewSide:'Top',realistic:true,solo:false,measure:[],units:'mm'};
  const viewer=new Viewer(canvas(1440,900),canvas(296,156),()=>state,makeWorker);
  for(const side of ['Solo copper','Top','All']) {
    state.viewSide=side;
    for(const l of state.layers) l.visible=!l.toolpath&&l.context!=='MISC'&&
      !['Components','Netlist','Other'].includes(l.kind)&&(side==='All'||!['Bottom','Inner'].includes(l.side));
    if(!state.layers.some(l=>l.visible)) state.layers[0].visible=true;
    state.active=state.layers.find(l=>l.visible&&l.kind==='Copper')||state.layers.find(l=>l.visible);
    state.solo=side==='Solo copper';
    const count=state.layers.reduce((n,l)=>n+((state.solo?l===state.active:l.visible)?l.features.length:0),0);
    console.log(`${path}: ${step.name}, ${side}, ${count} visible features`);

    viewer.reset(state.layers,board.backdrop);viewer.resize();
    work=[];
    await settle(viewer);
    report('fit',work);
    viewer.zoom(4,720,450);
    await settle(viewer);
    work=[];
    viewer.pan(-1500,0);
    await settle(viewer);
    report('uncached pan',work);
    viewer.pan(1500,0);
    await settle(viewer);
    work=[];const before=viewer.tiles.size,frameTimes=[];
    for(let i=0;i<72;i++) {
      const start=performance.now();
      viewer.pan(i<45?-38:62,2);frame();
      frameTimes.push(performance.now()-start);
      await new Promise(resolve=>setTimeout(resolve,4));
    }
    await settle(viewer);
    const updates=work.filter(w=>w.image||w.empty);
    console.log(JSON.stringify({cachedBefore:before,cachedAfter:viewer.tiles.size,
      panFrames:frameTimes.length,slowestUIFrameMs:+Math.max(...frameTimes).toFixed(2),
      tileReplies:updates.length,outsideArtwork:updates.filter(w=>w.empty).length,
      workerPathCalls:updates.reduce((n,w)=>n+w.counts.paths,0)}));
  }
  viewer.queue.reset(null);
}
