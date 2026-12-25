import {createHash} from 'node:crypto';
import {mkdir,readFile,writeFile} from 'node:fs/promises';

const root=new URL('../src/',import.meta.url);
const output=new URL('../dist/',import.meta.url);
const read=async name=>(await readFile(new URL(name,root),'utf8')).replace(/\r\n/g,'\n');

async function bundle(entry) {
  const modules=new Map();
  const nameFor=file=>'module_'+file.replace(/[^a-z0-9]/gi,'_');
  async function visit(file) {
    if(modules.has(file)) return;
    let source=await read(file);
    const imports=[...source.matchAll(/^import \{([^}]+)\} from '\.\/([\w.-]+)';$/gm)];
    for(const imp of imports) {
      await visit(imp[2]);
      source=source.replace(imp[0],()=> 'const {'+imp[1]+'} = '+nameFor(imp[2])+';');
    }
    if(/^import\s/m.test(source)) throw Error('Unsupported import syntax in '+file);
    const exports=[];
    source=source.replace(/^export (class|(?:async )?function\*?|const|let) (\w+)/gm,(_,kind,name)=>{
      exports.push(name);
      return kind+' '+name;
    });
    if(/^export\s/m.test(source)) throw Error('Unsupported export syntax in '+file);
    modules.set(file,'const '+nameFor(file)+' = (()=>{\n'+source+'\nreturn {'+exports.join(',')+'};\n})();\n');
  }
  await visit(entry);
  return "'use strict';\n"+[...modules.values()].join('\n');
}

const hash=text=>"'sha256-"+createHash('sha256').update(text).digest('base64')+"'";
const [license,template,css,app,worker,renderWorker]=await Promise.all([
  read('../LICENSE'),read('index.html'),read('styles.css'),bundle('main.js'),bundle('worker.js'),bundle('render-worker.js')
]);
const safeCode=code=>code.replace(/<\/script/gi,'<\\/script');
const analysis=await bundle('analysis-worker.js');
const clipping=await read('../node_modules/clipper-lib/clipper.js');
const notices=await Promise.all(['../LICENSE-Boost.txt','../LICENSE-JSBN.txt'].map(read));
const analysisSource=notices.map(s=>s.split('\n').map(line=>'// '+line.trimEnd()).join('\n')).join('\n')+
  '\n'+clipping+'\n'+analysis;
const inlineApp=safeCode(app),inlineWorker=safeCode(worker);
const html=template
  .replace('<!doctype html>',()=> '<!doctype html>\n<!--\n'+license.trimEnd()+'\n-->')
  .replace("script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval';",()=> "script-src "+hash(inlineApp)+" 'wasm-unsafe-eval';")
  .replace('<link rel="stylesheet" href="./styles.css">',()=>'<style>\n'+css+'</style>')
  .replace('</body>',()=>'<script type="text/plain" id="analysis-source">'+safeCode(analysisSource).replace(/[ \t]+$/gm,'')+'</script>\n</body>')
  .replace('<script type="module" src="./main.js"></script>',()=>'<script type="text/plain" id="worker-source">'+inlineWorker+'</script>\n<script type="text/plain" id="render-worker-source">'+safeCode(renderWorker)+'</script>\n<script>'+inlineApp+'</script>');
await mkdir(output,{recursive:true});
await writeFile(new URL('index.html',output),html,'utf8');
console.log('Built dist/index.html ('+Math.round(Buffer.byteLength(html)/1024)+' KiB)');
