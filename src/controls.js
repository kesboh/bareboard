export function element(tag,cls,text) {
  const e=document.createElement(tag);
  if(cls) e.className=cls;
  if(text!==undefined) e.textContent=text;
  return e;
}
export const note=text=>element('p','inspection-note',text);
export function row(...children) {
  const r=element('div','tools-row');r.append(...children);return r;
}
export function button(text,click,cls='secondary') {
  const b=element('button','button '+cls,text);b.type='button';b.onclick=click;return b;
}
export function choice(values,selected,onchange) {
  const e=element('select');
  for(const entry of values) {
    const [id,text]=Array.isArray(entry)?entry:[entry,entry];
    e.append(new Option(text,id));
  }
  if(selected!==undefined) e.value=selected;
  e.onchange=()=>onchange?.(e.value);
  return e;
}
export function field(name,control) {
  const label=element('label','assignment-field',name);label.append(control);return label;
}
export function number(value,min=0,step='any') {
  const e=element('input');e.type='number';e.value=value;e.step=step;
  if(min!==null) e.min=min;
  return e;
}
export function toggle(name,checked,change) {
  const e=element('input');e.type='checkbox';e.checked=checked;e.onchange=()=>change(e.checked);
  const label=element('label','tools-check');label.append(e,name);return label;
}
export function result(name,description,click,color) {
  const b=button('',click,'tool-result');
  b.append(element('strong',null,name));
  if(description) b.append(element('small',null,description));
  if(color) b.style.borderLeft='3px solid '+color;
  return b;
}
export function list(container,rows,make,empty='No matches') {
  container.replaceChildren();
  let start=0;
  function more(){
    const end=Math.min(start+60,rows.length);
    for(;start<end;start++) container.append(make(rows[start],start));
    if(start<rows.length) {
      const b=button('Show more · '+(rows.length-start),()=>{b.remove();more();});
      container.append(b);
    }
  }
  if(!rows.length) container.append(note(empty));
  more();
}

// WebKitGTK provides the selected files and their relative names separately.
let folderRequest=0;
export function pickFolder(input,load,showToast,purpose='board') {
  input.webkitdirectory=true;
  let paths;
  const fail=message=>showToast('Could not open folder',message,'warning',0);
  if(globalThis.bareboardFolderType) {
    const type=globalThis.bareboardFolderType+'-'+purpose+'-'+(++folderRequest);
    input.accept=type;
    globalThis.bareboardFolderReady=(request,names,error)=>{
      if(request!==type) return false;
      delete globalThis.bareboardFolderReady;
      if(error) {fail(error);return false;}
      paths=names;
      return true;
    };
  }
  input.onchange=()=>{
    const files=[...input.files];
    input.value='';
    if(!paths) return load(files);
    if(paths.length!==files.length||files.some((f,i)=>paths[i].split('/').pop()!==f.name))
      return fail('The selected files do not match the folder listing.');
    load(files.map((file,i)=>new File([file],paths[i])));
  };
  input.click();
}
