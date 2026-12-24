import test from 'node:test';
import assert from 'node:assert/strict';
import {pickFolder} from '../src/controls.js';
import {unpack,decode} from '../src/archive.js';

function picker(t,native=true) {
  if(native) globalThis.bareboardFolderType='application/x-bareboard-directory';
  t.after(()=>{
    delete globalThis.bareboardFolderType;
    delete globalThis.bareboardFolderReady;
  });
  const input={click(){this.clicked=true;},files:[]};
  const calls=[],errors=[];
  pickFolder(input,files=>calls.push(files),(...args)=>errors.push(args));
  assert.ok(input.webkitdirectory&&input.clicked);
  return {input,calls,errors};
}

test('folder selection preserves normal browser inputs',t=>{
  const {input,calls}=picker(t,false);
  assert.equal(input.accept,undefined);
  input.files=[new File(['x'],'matrix')];
  input.onchange();
  assert.equal(calls[0][0],input.files[0]);
});

test('folder paths distinguish repeated basenames during unpacking',async t=>{
  const {input,calls}=picker(t);
  const names=['top','bottom'].map(l=>'Test Ω/steps/pcb/layers/'+l+'/features');
  assert.equal(globalThis.bareboardFolderReady(input.accept,names,''),true);
  input.files=['a','b'].map(x=>new File([x],'features'));
  input.onchange();
  const entries=await unpack(calls[0]);
  assert.deepEqual(entries.map(e=>[e.name,decode(e.data)]),[[names[0],'a'],[names[1],'b']]);
  assert.equal(input.value,'');
});

test('late, invalid and failed selections never start an import',t=>{
  const first=picker(t);
  const second=picker(t);
  assert.equal(globalThis.bareboardFolderReady(first.input.accept,['a/b'],''),false);
  assert.equal(globalThis.bareboardFolderReady(second.input.accept,[],'Empty folder'),false);
  assert.equal(second.errors[0][1],'Empty folder');
  const third=picker(t);
  globalThis.bareboardFolderReady(third.input.accept,['a/b'],'');
  third.input.files=[new File([],'c')];
  third.input.onchange();
  assert.equal(third.errors.length,1);
  for(const p of [first,second,third]) assert.equal(p.calls.length,0);
});
