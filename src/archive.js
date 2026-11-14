const decoder=new TextDecoder();
export const decode = data => decoder.decode(data);
const LIMIT=400*1024*1024;
const FILES=12000;
const assert=(condition,message)=>{ if(!condition) throw Error(message); };
const pathName = name => name.replaceAll('\\','/').replace(/^\.\//,'').replace(/^\/+/,'');

async function inflate(bytes, format, maximum) {
  const reader=new Blob([bytes]).stream().pipeThrough(new DecompressionStream(format)).getReader();
  const chunks=[];
  let length=0;
  try {
    while(true) {
      const {done,value}=await reader.read();
      if(done) break;
      length+=value.length;
      assert(length<=maximum,'Archive exceeds the local decompression limit');
      chunks.push(value);
    }
  } catch(error) { await reader.cancel().catch(()=>{}); throw error; }
  const result=new Uint8Array(length);
  let offset=0;
  for(const chunk of chunks) { result.set(chunk,offset); offset+=chunk.length; }
  return result;
}

async function zipEntries(bytes) {
  const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
  const u32=i=>view.getUint32(i,true),u16=i=>view.getUint16(i,true);
  let eocd=bytes.length-22;
  for(;eocd>=Math.max(0,bytes.length-65557);eocd--) {
    if(u32(eocd)===0x06054b50 && eocd+22+u16(eocd+20)===bytes.length) break;
  }
  assert(eocd>=0 && u32(eocd)===0x06054b50,'ZIP central directory is missing');
  const count=u16(eocd+10), directorySize=u32(eocd+12);
  let ptr=u32(eocd+16);
  assert(count<=FILES && u16(eocd+4)===0 && u16(eocd+6)===0 && count===u16(eocd+8) && ptr+directorySize<=eocd,'Unsupported ZIP directory or too many entries');
  const entries=[];
  let total=0;
  for(let i=0;i<count;i++) {
    assert(ptr+46<=eocd && u32(ptr)===0x02014b50,'Invalid ZIP central directory entry');
    const flags=u16(ptr+8), method=u16(ptr+10), compressed=u32(ptr+20), size=u32(ptr+24);
    const nl=u16(ptr+28), xl=u16(ptr+30), cl=u16(ptr+32), offset=u32(ptr+42);
    assert(ptr+46+nl+xl+cl<=eocd,'Truncated ZIP entry name');
    const name=pathName(decode(bytes.subarray(ptr+46,ptr+46+nl)));
    ptr+=46+nl+xl+cl;
    if (!name || name.endsWith('/')) continue;
    total+=size;
    assert(total<=LIMIT,'ZIP exceeds the 400 MiB unpacked size limit');
    assert(!(flags&1),'Encrypted ZIP archives are unsupported');
    assert(offset+30<=bytes.length && u32(offset)===0x04034b50,'Invalid ZIP local header');
    const start=offset+30+u16(offset+26)+u16(offset+28);
    assert(start+compressed<=bytes.length,'Truncated ZIP data');
    const body=bytes.subarray(start,start+compressed);
    const data=method===0 ? body : method===8 ? await inflate(body,'deflate-raw',size) : null;
    assert(data && data.length===size,'Unsupported ZIP compression or invalid size');
    entries.push({name,data});
  }
  return entries;
}

function tarEntries(bytes) {
  const entries=[];
  let offset=0, longName='', paxPath='';
  const read=(begin,end)=>decode(bytes.subarray(begin,end)).split('\0')[0];
  while (offset+512<=bytes.length) {
    const name=read(offset,offset+100);
    if(!name) break;
    const prefix=read(offset+345,offset+500);
    const sizeText=read(offset+124,offset+136).trim();
    assert(/^[0-7]+$/.test(sizeText),'Unsupported TAR size encoding');
    const size=parseInt(sizeText,8),type=bytes[offset+156];
    const start=offset+512;
    assert(start+size<=bytes.length && entries.length<FILES,'Truncated TAR or too many entries');
    const data=bytes.subarray(start,start+size);
    if(type===76) longName=read(start,start+size);
    else if(type===120) paxPath=/\bpath=([^\n]+)/.exec(decode(data))?.[1]||'';
    else {
      if (type===0||type===48||type===55) entries.push({name:pathName(paxPath||longName||(prefix?prefix+'/'+name:name)),data});
      longName=''; paxPath='';
    }
    offset=start+Math.ceil(size/512)*512;
  }
  return entries;
}

export async function unpack(files) {
  const entries=[];
  let total=0;
  for(const file of files) {
    assert(file.size<=LIMIT,'Input exceeds the 400 MiB file size limit');
    const name=file.webkitRelativePath || file.name;
    const data=new Uint8Array(await file.arrayBuffer());
    let extracted;
    if(data[0]===80 && data[1]===75 && ((data[2]===3&&data[3]===4)||(data[2]===5&&data[3]===6))) {
      extracted=await zipEntries(data);
    } else if(data[0]===31 && data[1]===139) {
      const decoded=await inflate(data,'gzip',LIMIT);
      extracted=/\.(tgz|tar\.gz)$/i.test(name)||decode(decoded.subarray(257,262))==='ustar'
        ? tarEntries(decoded) : [{name:name.replace(/\.gz$/i,''),data:decoded}];
    } else if(/\.tar$/i.test(name) || decode(data.subarray(257,262))==='ustar') extracted=tarEntries(data);
    else extracted=[{name:pathName(name),data}];
    for(const entry of extracted) {
      if (/(?:^|\/)__MACOSX\/|(?:^|\/)\._/.test(entry.name)) continue;
      total+=entry.data.length;
      assert(total<=LIMIT && entries.length<FILES,'Selection exceeds the local import limit');
      entries.push(entry);
    }
  }
  return entries;
}
