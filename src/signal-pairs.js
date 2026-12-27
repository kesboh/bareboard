import {pairName} from './signal-stack.js';
import {matchingRuns} from './signal-field.js';
import {parallelRuns,signalKernel} from './signal-screen.js';

const opposites=new Map([['P','N'],['N','P'],['POS','NEG'],['NEG','POS'],
  ['PLUS','MINUS'],['MINUS','PLUS'],['POSITIVE','NEGATIVE'],['NEGATIVE','POSITIVE']]);

// Try one polarity substitution at a time, preserving lane numbers and
// suffixes. Do not treat arbitrary punctuation in component pin IDs as polarity.
function* alternatives(name) {
  for(const m of name.matchAll(/POSITIVE|NEGATIVE|PLUS|MINUS|POS|NEG|[PN]/g)) {
    const end=m.index+m[0].length;
    if(!/^\d*(?:[_.\/-]|$)/.test(name.slice(end))) continue;
    yield name.slice(0,m.index)+opposites.get(m[0])+name.slice(end);
  }
}

function length(s) {return Math.hypot(s.b[0]-s.a[0],s.b[1]-s.a[1]);}
function total(net) {return net.segments.reduce((n,s)=>n+length(s),0);}

// A short coincidence near the pins is weak evidence. Require at least
// 1 mm and a quarter of the longer trace before accepting a loose name match.
function routedTogether(a,b) {
  // Some hosts expose WebAssembly but disallow module compilation.
  try {signalKernel();} catch {return false;}
  const threshold=Math.max(1,.25*Math.max(total(a),total(b)));
  b.scan??=parallelRuns(b.segments);
  let matched=0;
  for(const segment of a.segments) {
    const s={...segment,length:length(segment)};
    for(const run of matchingRuns(s,b.scan(s,1))) matched+=run.end-run.start;
    if(matched>=threshold) return true;
  }
  return false;
}

export function pairIndex(names,nets,declared=[]) {
  const available=new Set(names),pairs=new Map();
  // Accept one-sided declarations, but never pick a winner by file order.
  function register(edges,source) {
    const choices=new Map();
    function add(a,b) {
      if(!choices.has(a)) choices.set(a,b);
      else if(choices.get(a)!==b) choices.set(a,null);
    }
    for(const [a,b] of edges) {
      if(a===b||!available.has(a)||!available.has(b)||pairs.has(a)||pairs.has(b)) continue;
      add(a,b);add(b,a);
    }
    for(const [a,b] of choices) if(b&&choices.get(b)===a&&a<b) {
      const pair={a,b,source};
      pairs.set(a,pair);pairs.set(b,pair);
    }
  }
  register(declared,'declared');
  const conventional=[];
  for(const n of names) {
    const mate=pairName(n);
    if(mate&&n<mate) conventional.push([n,mate]);
  }
  register(conventional,'name');
  const folded=new Map();
  for(const n of names) {
    const key=n.toUpperCase();
    folded.set(key,folded.has(key)?null:n);
  }
  const candidates=[];
  for(const [key,n] of folded) if(n&&!pairs.has(n)) {
    for(const alt of alternatives(key)) {
      const other=folded.get(alt);
      if(other) candidates.push([n,other]);
    }
  }
  register(candidates,'geometry');

  return (name,manual)=>{
    if(manual?.has(name)) return {mate:manual.get(name),source:'manual'};
    const pair=pairs.get(name);
    if(!pair) return;
    const {a,b,source}=pair,mate=name===a?b:a;
    if(manual?.has(mate)) return;
    // Screen only requested candidates, once per board, never during import.
    if(source==='geometry') {
      pair.confirmed??=routedTogether(nets.get(a),nets.get(b));
      if(!pair.confirmed) return;
    }
    return {mate,source};
  };
}
