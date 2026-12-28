import {loadClipper} from './clipper-wasm.js';

// Use Clipper's packed path interface. Coordinates stay in the same integer
// units as the JS polygon engine. Each worker owns its module and heap.
function withPaths(lib,paths,use) {
  if(!paths.length) return;
  let size=1;
  for(const path of paths) size+=1+2*path.length;
  const ptr=lib._malloc(size*8);
  if(!ptr) throw Error('Could not allocate polygon input.');
  const input=new lib.Paths();
  try {
    const data=new Float64Array(lib.HEAPF64.buffer,ptr,size);
    let i=0;
    data[i++]=paths.length;
    for(const path of paths) {
      data[i++]=path.length;
      for(const point of path) {data[i++]=point.X;data[i++]=point.Y;}
    }
    lib.toPaths(input,ptr);
    use(input);
  } finally {
    input.delete();lib._free(ptr);
  }
}

function readPaths(lib,data,single=false) {
  let i=0;
  const paths=[];
  const count=single?1:data[i++];
  for(let j=0;j<count;j++) {
    const path=[],length=data[i++];
    for(let k=0;k<length;k++) path.push({X:data[i++],Y:data[i++]});
    paths.push(path);
  }
  lib._free(data.byteOffset);
  return paths;
}

function readTree(lib,tree) {
  const groups=[];
  function visit(node,parent) {
    const children=node.childs;
    try {
      for(let i=0,n=children.size();i<n;i++) {
        const child=children.get(i);
        const contour=child.contour;
        const [path]=readPaths(lib,lib.fromPath(contour),true);
        contour.delete();
        if(parent) {
          parent.push(path);
          visit(child,null);
        } else {
          const group=[path];
          groups.push(group);
          visit(child,group);
        }
      }
    } finally {children.delete();}
  }
  visit(tree,null);
  return groups;
}

function execute(lib,op,tree,even,add,consume) {
  const clipper=new lib.Clipper(0);
  const output=tree?new lib.PolyTree():new lib.Paths();
  try {
    if(!add(clipper)) return [];
    const type=lib.ClipType[op],fill=even?lib.PolyFillType.EvenOdd:lib.PolyFillType.NonZero;
    const ok=tree?clipper.executePolyTree(type,output,fill):clipper.executePaths(type,output,fill);
    if(!ok) throw Error('Could not resolve polygon geometry.');
    if(consume) return consume(output);
    return tree?readTree(lib,output):readPaths(lib,lib.fromPaths(output));
  } finally {
    output.delete();clipper.delete();
  }
}

function engine(lib) {
  function resolve(a,b=[],op='Union',tree=false,even=false,consume) {
    if(!a.length&&!b.length) return [];
    return execute(lib,op,tree,even,c=>{
      withPaths(lib,a,input=>c.addPaths(input,lib.PolyType.Subject,true));
      withPaths(lib,b,input=>c.addPaths(input,lib.PolyType.Clip,true));
      return true;
    },consume);
  }
  // Clipper copies the paths when they are added. Hand each native batch
  // straight to the final operation before releasing its output vector.
  function batches(parts,area,invert) {
    const inverse=area&&invert;
    return execute(lib,area?(inverse?'Difference':'Intersection'):'Union',true,false,c=>{
      let added=false;
      const add=paths=>{
        added=c.addPaths(paths,inverse?lib.PolyType.Clip:lib.PolyType.Subject,true)||added;
      };
      if(area&&inverse) withPaths(lib,area,p=>{added=c.addPaths(p,lib.PolyType.Subject,true);});
      for(const {paths,separate} of parts) {
        if(separate) withPaths(lib,paths,add);
        else resolve(paths,[],'Union',false,false,add);
      }
      if(area&&!inverse) withPaths(lib,area,p=>{added=c.addPaths(p,lib.PolyType.Clip,true)||added;});
      return added;
    });
  }
  function stroke(paths,radius,tolerance,butt) {
    const offset=new lib.ClipperOffset(2,tolerance),output=new lib.Paths();
    try {
      withPaths(lib,paths,p=>offset.addPaths(p,lib.JoinType.Round,butt?lib.EndType.OpenButt:lib.EndType.OpenRound));
      offset.executePaths(output,radius);
      return readPaths(lib,lib.fromPaths(output));
    } finally {
      output.delete();offset.delete();
    }
  }
  return {resolve,batches,stroke};
}

let loading;
export function measurementClipper() {
  return loading??=loadClipper().then(engine);
}
