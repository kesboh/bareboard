import {createHash} from 'node:crypto';
import {readFile,readdir,stat} from 'node:fs/promises';
import {basename,join,relative} from 'node:path';
import {createCanvas,Path2D} from '@napi-rs/canvas';
import {Artwork} from '../src/artwork.js';
import {importBoard} from '../src/importer.js';
import {TileRenderer,tileCamera} from '../src/tile-renderer.js';
import {Viewer} from '../src/viewer.js';

const loose=process.argv.includes('--loose');
const paths=process.argv.slice(2).filter(path=>path!=='--loose');
if(!paths.length) paths.push('--ipc-pads');
const surface=()=>createCanvas(1,1);
Object.assign(globalThis,{document:{createElement:surface},devicePixelRatio:2,requestAnimationFrame:()=>1,Path2D});

async function load(path) {
  if(path==='--ipc-pads') {
    const pads=Array.from({length:1000},(_,i)=>'<Pad><Location x="'+i%40+'" y="'+Math.floor(i/40)+
      '"/><StandardPrimitiveRef id="pad"/></Pad>').join('');
    const xml='<IPC-2581><Content><DictionaryStandard units="MILLIMETER"><EntryStandard id="pad">'+
      '<RectCenter width="0.6" height="0.75"/></EntryStandard></DictionaryStandard></Content>'+
      '<Ecad><CadHeader units="MILLIMETER"/><CadData><Layer name="F.Cu" layerFunction="CONDUCTOR" side="TOP"/>'+
      '<Step name="board"><LayerFeature layerRef="F.Cu"><Set net="GND">'+pads+
      '</Set></LayerFeature></Step></CadData></Ecad></IPC-2581>';
    return importBoard([new File([xml],'pads.xml')]);
  }
  const directory=(await stat(path)).isDirectory();
  const files=directory?(await readdir(path,{recursive:!loose,withFileTypes:true}))
    .filter(d=>d.isFile()&&(!loose||!/\.(zip|tgz|tar|gz)$/i.test(d.name)))
    .map(d=>join(d.parentPath??d.path,d.name)):[path];
  return importBoard(await Promise.all(files.map(async file=>new File([await readFile(file)],
    directory?relative(path,file).replaceAll('\\','/'):basename(file)))));
}

// Freeze a fit view, then replay exactly the same overview and detail requests.
// Include all layers when fitting, even hidden cutter paths used by the material mask.
function plan(board,step) {
  const layers=step.layers.map((l,index)=>({...l,index,color:'#999999',opacity:1,
    visible:!l.toolpath&&l.context!=='MISC'&&!['Components','Netlist','Other'].includes(l.kind)&&
      !['Bottom','Inner'].includes(l.side)}));
  if(!layers.some(l=>l.visible)) layers[0].visible=true;
  const state={board,layers,viewSide:'Top',realistic:true,solo:false,measure:[],units:'mm'};
  const canvas=Object.assign(surface(),{clientWidth:1440,clientHeight:900});
  const viewer=new Viewer(canvas,createCanvas(296,156),()=>state);
  viewer.reset(layers,board.backdrop);
  viewer.resize();
  viewer.fillTiles=()=>{};
  viewer.draw();
  const {camera,signature,options,anchor,tiles}=viewer.plan;
  const requests=[{camera,signature,options,overview:true},
    ...tiles.map(tile=>({camera:tileCamera(tile,anchor,false),signature,options}))];
  return {layers,requests,backdrop:board.backdrop};
}

function render({layers,requests,backdrop}) {
  let surfaces=0,paints=0,ms=0;
  const art=new Artwork(()=>{surfaces++;return surface();});
  art.configure(layers,backdrop);
  const paint=art.paint;
  art.paint=function(...args){paints++;return paint.apply(this,args);};
  const renderer=new TileRenderer(art,backdrop);
  const hash=createHash('sha256');
  for(const request of requests) {
    const start=performance.now();
    const job=renderer.render(request,layers,c=>c);
    let step;
    do {step=job.next();} while(!step.done);
    const img=step.value.image;
    // Force rasterization before stopping the timer. Keep hashing outside it.
    const bytes=img?.getContext('2d').getImageData(0,0,img.width,img.height).data;
    ms+=performance.now()-start;
    hash.update(bytes??'empty');
  }
  return {ms:+ms.toFixed(1),paints,surfaces,sha256:hash.digest('hex')};
}

for(const path of paths) {
  const board=await load(path);
  const step=board.boards.find(b=>b.name===board.initial);
  const view=plan(board,step);
  const runs=Array.from({length:3},()=>render(view)).sort((a,b)=>a.ms-b.ms);
  if(new Set(runs.map(r=>r.sha256)).size!==1) throw Error('Non-deterministic pixels for '+path);
  console.log(JSON.stringify({path,step:step.name,requests:view.requests.length,
    features:view.layers.reduce((n,l)=>n+(l.visible?l.features.length:0),0),...runs[1]}));
}
