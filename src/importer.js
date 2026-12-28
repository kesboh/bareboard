import {decode,unpack} from './archive.js';
import {parseGerber} from './gerber.js';
import {parseDrill,parseNetlist} from './drill.js';
import {parseODB} from './odb.js';
import {parseIPC} from './ipc.js';
import {alignNetlist} from './netlist-alignment.js';
import {recoverGerberOutline} from './gerber-profile.js';

const basename=name=>name.split('/').at(-1);
const clean=name=>name.replace(/\.(?:tar\.gz|zip|tgz|tar|xml)$/i,'');
const rank=l=>l.kind==='Copper' ? (l.side==='Top'?10:l.side==='Bottom'?30:20) :
  ({'Solder mask':40,Silkscreen:50,Paste:60,Drill:70,Outline:80,Components:90,Netlist:91})[l.kind]??100;

export async function importBoard(files,drillOverrides=new Map()) {
  const entries=await unpack(files);
  const matrix=entries.find(e=>/(?:^|\/)matrix\/matrix$/i.test(e.name));
  const step=entries.find(e=>/(?:^|\/)steps\/[^/]+\/layers\/[^/]+\/features(?:\.z)?$/i.test(e.name));
  const odbRoot=matrix?matrix.name.toLowerCase().slice(0,-'matrix/matrix'.length):
    step?.name.toLowerCase().replace(/(^|\/)steps\/.*/,'$1');
  const imports=[], failures=[];
  const record=read=>{try { const board=read(); if(board) imports.push(board); } catch(error) { failures.push(error.message); }};
  if(odbRoot!==undefined) record(()=>parseODB(entries,odbRoot));
  const loose=entries.filter(e=>odbRoot===undefined||!e.name.toLowerCase().startsWith(odbRoot)||
    !odbRoot&&!/^(matrix|steps|misc|fonts|symbols|input)\//i.test(e.name));
  const xml=loose.find(e=>/<(?:[\w.-]+:)?IPC-2581(?:\s|>)/i.test(decode(e.data.subarray(0,4096))));
  if(xml) record(()=>parseIPC(decode(xml.data),clean(basename(xml.name))));
  const sourceName=files.length===1?clean(basename(files[0].name)):'';
  record(()=>importArtwork(loose.filter(e=>e!==xml),sourceName,imports.length>0,drillOverrides));
  if(!imports.length) throw Error(failures[0]||'No supported board geometry found. Choose a Gerber set, ODB++ archive, or IPC-2581 XML.');
  const [first]=imports;
  if(imports.length===1) return {...first,warnings:[...first.warnings,...failures]};
  const boards=imports.flatMap(b=>b.boards.map(step=>({...step,name:b.format+' · '+step.name,format:step.format||b.format,
    warnings:b.warnings})));
  return {name:sourceName||first.name,format:first.format,boards,initial:first.format+' · '+first.initial,
    warnings:[...imports.flatMap(b=>b.warnings),...failures]};
}

// Bare L1.gbr names are ambiguous on their own. Infer a stack only for
// a complete, unique sequence with no competing copper declarations.
function inferStack(layers,declared) {
  if(layers.some(l=>l.kind==='Copper')) return;
  const numbered=layers.filter(l=>l.assignmentUnassigned&&!l.fileFunction&&/^L\d+\.gbr$/i.test(l.name));
  numbered.sort((a,b)=>parseInt(a.name.slice(1))-parseInt(b.name.slice(1)));
  if(numbered.length<2||declared&&declared!==numbered.length||numbered.some((l,i)=>parseInt(l.name.slice(1))!==i+1)) return;
  function infer(l,kind,side) {
    Object.assign(l,{kind,side,assignmentUnassigned:false,assignmentSource:'Filename sequence'});
    l.assignmentIssues.push('Inferred from filenames. Verify the layer order and board side.');
  }
  numbered.forEach((l,i)=>{
    infer(l,'Copper',i===0?'Top':i===numbered.length-1?'Bottom':'Inner');
    l.copperNumber=i+1;
  });
  for(const l of layers) {
    const match=/^(Resist|Silk|Paste)(A|B)\.gbr$/i.exec(l.name);
    if(!match||l.fileFunction) continue;
    infer(l,({resist:'Solder mask',silk:'Silkscreen',paste:'Paste'})[match[1].toLowerCase()],match[2].toUpperCase()==='A'?'Top':'Bottom');
  }
}

function importArtwork(entries,sourceName,hasPrimary,drillOverrides) {
  const layers=[],warnings=[],job=new Map(),manifests=[];
  for(const e of entries.filter(e=>/\.gbrjob$/i.test(e.name))) {
    try {
      const metadata=JSON.parse(decode(e.data));
      for(const f of metadata.FilesAttributes||[]) if(f.Path) job.set(basename(f.Path).toLowerCase(),f);
      manifests.push(metadata);
    } catch { warnings.push('Could not read the Gerber job manifest'); }
  }
  const errors=[];
  for(const [entryIndex,e] of entries.entries()) {
    const name=basename(e.name);
    if(!name||/\.(?:apr_lib|apr|pdf|drr|extrep|rep|ldp|rul|zip|tgz|tar|gbrjob)$/i.test(name)||e.data.subarray(0,400).includes(0)) continue;
    const text=decode(e.data);
    let layer;
    try {
      if(/%\s*(?:FS|MO|AD)|^G04[^\n]*\*|\.ger$|\.(?:gbr|pho|art|gtl|gbl|gto|gbo|gts|gbs|gtp|gbp|gko|gm1|gml|gp?\d+)$/im.test(text.slice(0,12000)+'\n'+name) &&
        !/^\s*M48\b/m.test(text)) layer=parseGerber(text,name,job.get(name.toLowerCase()));
      else if(/^\s*M48\b|^\s*(?:INCH|METRIC)(?:,|$)|\.(?:drl|xln|exc|drd|tap)$/im.test(text.slice(0,12000)+'\n'+name)) {
        layer=parseDrill(text,name,drillOverrides.get(entryIndex));
      }
      else if(/\.(?:d356|ipc|net)$/i.test(name)||/^(?:317|327|367).{17,}X[+\- ]\d{6}Y[+\- ]\d{6}/m.test(text)) layer=parseNetlist(text,name);
    } catch(error) { errors.push(name+' — '+error.message); }
    if(layer) {
      layer.entryIndex=entryIndex;
      const empty=layer.format==='Gerber'&&['Solder mask','Drill'].includes(layer.kind)&&layer.finished&&!layer.warnings.length;
      if(layer.features.length||empty&&layer.kind==='Solder mask') layers.push(layer);
      else if(!empty) warnings.push(name+' — no supported geometry found');
      for(const message of layer.warnings) warnings.push(name+' — '+message);
    }
  }
  if(!layers.length) {
    if(hasPrimary&&!errors.length&&!warnings.length) return;
    throw Error('No supported board geometry found. '+(errors[0] || warnings[0] || 'Choose a Gerber set, ODB++ archive, or IPC-2581 XML.'));
  }
  const format=layers.some(l=>l.format==='Gerber')?'Gerber':layers[0].format;
  const name=sourceName||basename(entries.find(e=>/\.gbrjob$/i.test(e.name))?.name||'').replace(/\.gbrjob$/i,'')||'Imported board';
  const manifest=manifests.length===1?manifests[0]:undefined;
  inferStack(layers,manifest?.GeneralSpecs?.LayerNumber);
  recoverGerberOutline(layers);
  layers.sort((a,b)=>rank(a)-rank(b)||a.name.localeCompare(b.name,undefined,{numeric:true}));
  const artwork=layers.filter(l=>l.kind!=='Netlist');
  const netlists=layers.filter(l=>l.kind==='Netlist');
  const materials=Array.isArray(manifest?.MaterialStackup)?manifest.MaterialStackup:[];
  const rules=Array.isArray(manifest?.DesignRules)?manifest.DesignRules:[];
  const declaredCopperCount=manifest?.GeneralSpecs?.LayerNumber;
  const materialCopperCount=materials.filter(m=>typeof m?.Type==='string'&&m.Type.toLowerCase()==='copper').length;
  const stackup=manifest?{source:'Gerber job file',thickness:manifest.GeneralSpecs?.BoardThickness,
    copperCount:Number.isSafeInteger(declaredCopperCount)&&declaredCopperCount>0?declaredCopperCount:materialCopperCount||undefined,
    finish:manifest.GeneralSpecs?.Finish,
    rows:materials.filter(m=>typeof m?.Type==='string').map((m,i)=>({
      name:m.Name||m.Type,kind:m.Type,material:m.Material,...(m.DielectricConstant>1?{dk:+m.DielectricConstant}:{}),order:i+1,thickness:m.Thickness
    })),
    rules:rules.filter(r=>r?.MinLineWidth>0).map(r=>({name:r.Layers||'All layers',width:r.MinLineWidth}))
  }:undefined;
  const copperNumbers=layers.filter(l=>l.kind==='Copper')
    .map(l=>({n:/^Copper,L(\d+),/i.exec(l.fileFunction)?.[1],side:l.side}));
  const first=copperNumbers.find(l=>l.side==='Top'&&l.n)?.n||'1';
  const last=copperNumbers.find(l=>l.side==='Bottom'&&l.n)?.n;
  for(const layer of layers.filter(l=>l.kind==='Drill')) {
    const span=/^(?:NonPlated|Plated),(\d+),(\d+),([^,]+)/i.exec(layer.fileFunction);
    if(!span) continue;
    const [,from,to,kind]=span;
    layer.from='L'+from;layer.to='L'+to;
    if(/^buried$/i.test(kind)) layer.span='Inner';
    else if(/^blind$/i.test(kind)) layer.span=[from,to].includes(first)?'Top':[from,to].includes(last)?'Bottom':'Blind';
    else if(/^(?:PTH|NPTH)$/i.test(kind)) layer.span='Through';
    if(['Top','Bottom','Inner'].includes(layer.span)) layer.side=layer.span;
  }
  const boards=[{name:'PCB',layers:artwork.length?artwork:netlists,stackup}];
  if(artwork.length) for(const l of netlists) {
    const aligned=alignNetlist(l,artwork);
    if(aligned) artwork.push(aligned);
    else boards.push({name:l.name,format:l.format,layers:[l]});
  }
  return {name,format,boards,initial:'PCB',warnings:[...errors,...warnings].slice(0,200)};
}
