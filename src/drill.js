import {circle, diagnostics, flash, layerType, sheet, stroke} from './model.js';

export function parseDrill(source,name,override={}) {
  const messages=diagnostics(), warn=messages.warn, tools=new Map(), features=[];
  let unit=25.4, digits=[2,4], zero='L', tool, current=[0,0], mode=5, relative=false, down=false;
  let explicitFormat=false, explicitUnits=false;
  let plating=/npth|non.?plated/i.test(name)?'Non-plated':/pth|plated/i.test(name)?'Plated':undefined;
  const legacyTools=new Map();
  // Allegro can describe numbered tools only in comments. The Holesize
  // ordinal can differ from the actual T number, especially for NPTH.
  const headerUnits=new Set();
  for(const [,id,size,type,units,count] of source.matchAll(/^;\s*T(\d+)\s+Holesize\s+\d+\.?\s*=\s*([\d.]+).*?\b(NON[_ -]?PLATED|PLATED)\s+(MILS|MM)\b(?:\s+Quantity\s*=\s*(\d+))?/gim)) {
    const metric=units.toUpperCase()==='MM';
    headerUnits.add(metric?1:25.4);
    if(+size>0) legacyTools.set(+id,{width:+size*(metric?1:.0254),
      plating:type.toUpperCase()==='PLATED'?'Plated':'Non-plated',count:count===undefined?undefined:+count});
  }
  const numbered=legacyTools.size>0;
  if(headerUnits.size===1) unit=[...headerUnits][0];
  const legacyGroups=/^\s*M00\s*$/mi.test(source)&&
    !/^\s*T\d+/mi.test(source);
  if(legacyGroups) {
    for(const [,id,size,type,units,count] of source.matchAll(/^;\s*Holesize\s+(\d+)\.?\s*=\s*([\d.]+).*?\b(NON[_ -]?PLATED|PLATED)\s+(MILS|MM)\b(?:\s+Quantity\s*=\s*(\d+))?/gim)) {
      legacyTools.set(+id,{width:+size*(units.toUpperCase()==='MILS'?.0254:1),
        plating:type.toUpperCase()==='PLATED'?'Plated':'Non-plated',count:count===undefined?undefined:+count});
    }
  }
  const toolOrder=legacyGroups?[...legacyTools.keys()]:[];
  for(const [id,definition] of legacyTools) tools.set(id,definition);
  function applyOverrides() {
    if(override.units) unit=override.units==='mm'?1:25.4;
    if(override.format) {digits=override.format.split(':').map(Number);explicitFormat=true;}
    if(override.zero) zero=override.zero;
  }
  applyOverrides();
  const groupCounts=new Map();
  let groupIndex=0, checkedFormat=false;
  function implicitFormat(line) {
    // Allegro's legacy tape can omit FILE_FORMAT while retaining the leading zeros.
    const coordinate=/^X([+-]?0\d{4,8})Y([+-]?0\d{4,8})$/.exec(line);
    if(!coordinate) return;
    const size=coordinate[1].replace(/^[+-]/,'').length;
    if(coordinate[2].replace(/^[+-]/,'').length!==size) return;
    const whole=unit===25.4?2:numbered&&size===8?5:3;
    digits=[whole,size-whole];
    explicitFormat=true;
    warn('Drill coordinate format inferred as '+digits.join(':')+' from fixed-width fields. Verify hole alignment.');
  }
  function position(line,start) {
    const p=[...start];
    for(const [,axis,value] of line.matchAll(/([XY])([+-]?(?:\d+(?:\.\d*)?|\.\d+))/g)) {
      const i=axis==='X'?0:1;
      const raw=value.replace(/^[+-]/,'');
      if (!value.includes('.') && !explicitFormat) warn('Drill coordinate format inferred. Verify hole alignment.');
      const n=value.includes('.') ? Number(value) : Math.sign(Number(value))*Number(zero==='T'?raw.padEnd(digits[0]+digits[1],'0'):raw)/10**digits[1];
      p[i]=(relative ? start[i] : 0)+n*unit;
    }
    return p;
  }
  const toolData=()=>({tool:'T'+tool,plating:tools.get(tool)?.plating});
  for (const raw of source.split(/\r?\n/)) {
    const line=raw.trim().toUpperCase();
    let m;
    if (!override.format&&(m=/FILE_FORMAT\s*=\s*(\d)\s*:\s*(\d)/.exec(line))) { digits=[+m[1],+m[2]]; explicitFormat=true; }
    if ((m=/^;\s*TYPE\s*=\s*(NON[_ -]?PLATED|PLATED)\b/.exec(line))) plating=m[1]==='PLATED'?'Plated':'Non-plated';
    if (!line || line.startsWith(';')) continue;
    if(line==='%'&&toolOrder.length) {
      tool=toolOrder[groupIndex];
      continue;
    }
    if ((m=/^(METRIC|INCH|M71|M72)(?:,(LZ|TZ))?(?:,(0+)\.(0+))?$/.exec(line))) {
      unit=m[1]==='METRIC'||m[1]==='M71'?1:25.4; explicitUnits=true;
      if (!explicitFormat) digits=unit===1?[3,3]:[2,4];
      if (m[3]) { digits=[m[3].length,m[4].length]; explicitFormat=true; }
      // Excellon LZ/TZ describe the zeros retained in the file.
      zero=m[2]==='LZ'?'T':'L';
      applyOverrides();
      continue;
    }
    if ((m=/^T(\d+)(?:[^C]*C([\d.]+))?/.exec(line))) {
      tool=+m[1];
      if (m[2]) tools.set(tool,{width:+m[2]*unit,plating:plating??legacyTools.get(tool)?.plating});
      if (!/[XY]/.test(line)) continue;
    }
    if (line==='M00'&&toolOrder.length) { tool=toolOrder[++groupIndex];continue; }
    if (/^(M30|M00)$/.test(line)) break;
    if (/^M15/.test(line)) { down=true; continue; }
    if (/^M1[67]/.test(line)) { down=false; continue; }
    if (/^G9[01]/.test(line)) relative=line.startsWith('G91');
    if (/^ICI,(ON|OFF)/.test(line)) { relative=line.endsWith('ON'); continue; }
    if ((m=/^G0?([01235])(?!\d)/.exec(line))) mode=+m[1];
    if(legacyTools.size&&!explicitFormat&&!checkedFormat&&/^[XY]/.test(line)) {
      checkedFormat=true;
      implicitFormat(line);
    }
    const w=tools.get(tool)?.width;
    if (line.includes('G85')) {
      const [from,to]=line.split('G85'), start=position(from,current), end=position(to,start);
      if(w) features.push(stroke([start,end],w,toolData())); else warn('Slot references an undefined tool');
      current=end;
      continue;
    }
    if ((m=/^R(\d+)/.exec(line))) {
      const count=+m[1];
      const old=relative; relative=true;
      if (count<=10000 && w) for(let i=0;i<count;i++) { current=position(line,current); features.push(flash(...current,circle(w),toolData())); }
      else warn('Oversized drill repeat or undefined repeat tool');
      relative=old;
      continue;
    }
    if (!/[XY][+\-\d.]/.test(line)) continue;
    const next=position(line,current);
    if (w && mode===5) features.push(flash(...next,circle(w),toolData()));
    else if (w && mode===1 && down) features.push(stroke([current,next],w,toolData()));
    else if (w && (mode===2||mode===3) && down) {
      const i=/I([+-]?[\d.]+)/.exec(line)?.[1], j=/J([+-]?[\d.]+)/.exec(line)?.[1];
      if (i || j) {
        const old=relative; relative=true;
        const center=position((i?'X'+i:'')+(j?'Y'+j:''),current);
        relative=old;
        features.push(stroke([current,[...next,...center,mode===2]],w,toolData()));
      } else warn('Drill arc with no I/J center was skipped');
    } else if (!w && mode!==0) warn('Coordinate references an undefined drill tool');
    current=next;
  }
  if(legacyTools.size) {
    for(const f of features) groupCounts.set(f.tool,(groupCounts.get(f.tool)||0)+1);
    for(const [id,{count}] of legacyTools) {
      if(count!==undefined&&count!==(groupCounts.get('T'+id)||0)) warn('Drill group T'+id+' count differs from its header');
    }
  }
  if (!explicitUnits&&!override.units) warn(headerUnits.size===1?
    'Drill units inferred from tool sizes. Verify hole alignment.':'Drill units missing. Assuming inches.');
  const edgeRout=/board[_. -]*edge[_. -]*rout(?:e|ing)?\.[^.]+$/i.test(name)&&
    features.length>0&&features.every(f=>f.type==='stroke')&&/^\s*M15\b/m.test(source)&&/^\s*M1[67]\b/m.test(source);
  return sheet(name,edgeRout?'Outline':'Drill',layerType(name).side,features,'Excellon',{
    assignmentSource:edgeRout?'Excellon route and filename':'Excellon records',assignmentSideSource:'Filename',
    warnings:messages.list(),toolCount:tools.size,toolpath:edgeRout,
    drillFormat:{units:unit===1?'mm':'in',format:digits.join(':'),zero,override}
  });
}

export function parseNetlist(source,name) {
  const features=[], warnings=diagnostics();
  const metric=/^P[ \t]+UNITS[ \t]+(?:CUST[ \t]+1|SI)\b/im.test(source);
  const scale=metric?.001:.00254;
  const revisionA=/^P[ \t]+VER[ \t]+IPC-D-356A\b/im.test(source);
  const names=new Map([...source.matchAll(/^P[ \t]+NNAME(\d+)[ \t]+([^\r\n]+)/gm)].map(([,id,net])=>[id,net.trim()]));
  for(const line of source.split(/\r?\n/)) {
    if (!/^(317|327|367)/.test(line)) continue;
    // Read the position fields before the pad dimensions, which also use X and Y.
    const position=/(?:A(\d{2})\s*)?X([+\- ]\d{6})Y([+\- ]\d{6})/.exec(line.slice(31));
    if(!position) {warnings.warn('Skipped test records with missing or unsupported coordinates');continue;}
    const [,access,x,y]=position;
    const net=line.slice(3,17).trim();
    const drill=/D(\d{4})([PU])/.exec(line.slice(31,39));
    features.push(flash(+x*scale,+y*scale,circle(.24),{
      net:names.get(net)||net,component:line.slice(20,26).trim(),pin:line.slice(27,31).trim(),
      ...(access!==undefined?{accessLayer:+access}:{}),
      ...(drill?{holeDiameter:+drill[1]*scale,plating:drill[2]==='P'?'Plated':'Non-plated'}:{})
    }));
  }
  return sheet(name,'Netlist','',features,revisionA?'IPC-D-356A':'IPC-D-356',{assignmentSource:'Netlist records',warnings:warnings.list()});
}
