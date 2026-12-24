import {readFile} from 'node:fs/promises';
import {basename} from 'node:path';
import {importBoard} from '../src/importer.js';

const manifest=JSON.parse(await readFile(new URL('./examples.json',import.meta.url)));
for(const path of manifest.flatMap(item=>Object.keys(item.files)).sort()){
  if(path.startsWith('import-issues/')) continue;
  if(process.argv[2] && !path.startsWith(process.argv[2])) continue;
  try {
    const data=await readFile(new URL('../examples/'+path,import.meta.url));
    const board=await importBoard([new File([data],basename(path))]);
    const step=board.boards.find(b=>b.name===board.initial);
    const features=step.layers.reduce((n,l)=>n+l.features.length,0);
    if(!features || board.format.split(' Rev ')[0]!==path.split('/')[0]) throw Error('Unexpected '+board.format+' with '+features+' features');
    console.log(JSON.stringify({path,format:board.format,steps:board.boards.length,layers:step.layers.length,features,warnings:board.warnings}));
  } catch(e) {
    console.error(path,e.message);
    process.exitCode=1;
  }
}
