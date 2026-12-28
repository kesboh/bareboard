import {TAU, arcAngles, circle, diagnostics, flash, layerType, rectangle, region, sheet, stroke} from './model.js';

function expression(source, values) {
  const tokens = source.match(/\$\d+|(?:\d+(?:\.\d*)?|\.\d+)|[()+\-xX/]/g) || [];
  let i = 0;
  function factor() {
    const token=tokens[i++];
    if (token==='-') return -factor();
    if (token==='+') return factor();
    if (token==='(') {
      const v=sum();
      if (tokens[i++]!==')') throw Error('Invalid aperture macro expression');
      return v;
    }
    if (!token) return NaN;
    return token.startsWith('$') ? values[+token.slice(1)] ?? 0 : Number(token);
  }
  function product() {
    let v=factor();
    while (/[xX/]/.test(tokens[i] || '')) {
      const operator=tokens[i++], rhs=factor();
      v=operator==='/' ? v/rhs : v*rhs;
    }
    return v;
  }
  function sum() {
    let v=product();
    while (tokens[i]==='+' || tokens[i]==='-') {
      const operator=tokens[i++], rhs=product();
      v=operator==='+' ? v+rhs : v-rhs;
    }
    return v;
  }
  if (tokens.length>512) throw Error('Aperture macro expression is too long');
  const value=sum();
  if (!Number.isFinite(value) || i!==tokens.length) throw Error('Invalid aperture macro expression');
  return value;
}

const group = (children,x=0,y=0,extra={}) => ({type:'group',children,x,y,...extra});
const polygon = (x,y,w,n,angle=0) => flash(x,y,{shape:'poly',w,h:w,n,angle});
function macroFeatures(lines, args, unit, warn) {
  const values = [0,...args];
  const result=[];
  for (const line of lines) {
    if (!line || /^0(?:\s|$)/.test(line)) continue;
    const assignment=/^\$(\d+)=(.*)$/.exec(line);
    try {
      if (assignment) {
        values[+assignment[1]]=expression(assignment[2],values);
        continue;
      }
      const [type,...p]=line.split(',').map(field=>expression(field,values));
      const mm=i=>p[i]*unit;
      let children, angle, clear=p[0]===0;
      if (type===1) { children=[flash(mm(2),mm(3),circle(mm(1)))]; angle=p[4]; }
      else if (type===20 || type===2) {
        children=[stroke([[mm(2),mm(3)],[mm(4),mm(5)]],mm(1),{cap:'butt'})]; angle=p[6];
      } else if (type===21 || type===22) {
        const x=mm(3)+(type===22 ? mm(1)/2 : 0), y=mm(4)+(type===22 ? mm(2)/2 : 0);
        children=[flash(x,y,rectangle(mm(1),mm(2)))]; angle=p[5];
      } else if (type===4 && p[1]>=3 && p[1]<=5000 && p.length>=2*p[1]+5) {
        const path=[];
        for(let i=0;i<=p[1];i++) path.push([mm(2+2*i),mm(3+2*i)]);
        children=[region([path])]; angle=p[4+2*p[1]];
      } else if (type===5 && p[1]>=3 && p[1]<=5000) {
        children=[polygon(mm(2),mm(3),mm(4),p[1])]; angle=p[5];
      } else if (type===7) {
        const [x,y,outer,inner,gap]=p.slice(0,5).map(v=>v*unit);
        children=[flash(x,y,circle(outer,inner)),flash(x,y,rectangle(outer,gap),{clear:true}),flash(x,y,rectangle(gap,outer),{clear:true})];
        angle=p[5]; clear=false;
      } else if (type===6) {
        const [x,y,outer,thickness,gap]=p.slice(0,5).map(v=>v*unit);
        children=[];
        for(let i=0;i<Math.min(200,p[5]);i++) {
          const width=outer-2*i*(thickness+gap);
          if(width<=0) break;
          children.push(flash(x,y,circle(width,Math.max(0,width-2*thickness))));
        }
        children.push(flash(x,y,rectangle(mm(7),mm(6))),flash(x,y,rectangle(mm(6),mm(7))));
        angle=p[8]; clear=false;
      } else { warn('Unsupported aperture macro primitive ' + type); continue; }
      if (type===6 || type===7) children=[flash(0,0,{features:children})];
      result.push(group(children,0,0,{angle,clear}));
    } catch (error) { warn(error.message); }
  }
  return result;
}

function gerberTokens(source) {
  const result=[];
  const parts=source.replace(/[\r\n]/g,'').split('%');
  for (let i=0;i<parts.length;i++) {
    const parameter=i%2===1;
    if (parameter && parts[i].startsWith('AM')) result.push([true,parts[i].trim()]);
    else for (const token of parts[i].split('*')) if (token.trim()) result.push([parameter,token.trim()]);
  }
  return result;
}

function getArc(start,end,i,j,clockwise,multi,warn) {
  if (!i && !j) { warn('Arc with zero center offset rendered as a line'); return end; }
  if (multi) {
    if (Math.abs(Math.hypot(i,j)-Math.hypot(end[0]-start[0]-i,end[1]-start[1]-j))>.025) warn('Arc endpoints disagree on radius');
    return [...end,start[0]+i,start[1]+j,clockwise];
  }
  let best, error=Infinity;
  for (const x of new Set([Math.abs(i),-Math.abs(i)])) for (const y of new Set([Math.abs(j),-Math.abs(j)])) {
    const candidate=[...end,start[0]+x,start[1]+y,clockwise];
    const [a,b]=arcAngles(start,candidate);
    const delta=Math.abs(Math.hypot(x,y)-Math.hypot(end[0]-candidate[2],end[1]-candidate[3]));
    if (Math.abs(b-a)<=Math.PI/2+0.001 && delta<error) { best=candidate; error=delta; }
  }
  if (!best) warn('Invalid single-quadrant arc rendered as a line');
  return best || end;
}

export function parseGerber(source,name,jobAttributes={}) {
  const messages=diagnostics(), warn=messages.warn;
  const features=[], apertures=new Map(), macros=new Map(), attributes={};
  let unit=1, format=[2,4,2,4], zero='L', relative=false, definedUnits=false, definedFormat=false;
  let current=[0,0], aperture=0, operation=2, mode=1, multi=true, clear=false;
  let mx=false,my=false,angle=0,scale=1, repeat=null;
  const blocks=[];
  const jobFunction=typeof jobAttributes.FileFunction==='string'?jobAttributes.FileFunction.trim():'';
  let paths=null,path=null,negative=false,embeddedFunction='',finished=false;
  let apertureFunction='';
  const fileAttributes=Object.create(null);
  if(typeof jobAttributes.FilePolarity==='string') fileAttributes.FilePolarity=jobAttributes.FilePolarity;
  const header=source.slice(0,12000);
  const allegro=/^G04\s+File Origin:\s+Cadence Allegro\b/im.test(header);
  const embeddedOutline=allegro&&/^G04\s+Layer:\s+BOARD GEOMETRY\/(?:DESIGN_)?OUTLINE\s*\*/im.test(header);
  let filmFunction='';
  if(allegro) {
    const etch=/^G04\s+Layer:\s+ETCH\/([^*]+)\*/im.exec(header)?.[1].trim();
    const surface=/^G04\s+Layer:\s+[^*\/]+\/(SOLDERMASK|PASTEMASK|SILKSCREEN|AUTOSILK)_(TOP|BOTTOM)\s*\*/im.exec(header);
    if(etch) filmFunction='Copper,'+(/^(TOP|BOTTOM)$/i.test(etch)?etch:'Inner');
    else if(surface) {
      const [,,side]=surface;
      const kind={SOLDERMASK:'Soldermask',PASTEMASK:'Paste',SILKSCREEN:'Legend',AUTOSILK:'Legend'}[surface[1].toUpperCase()];
      filmFunction=kind+','+side;
    }
  }

  function coord(value, axis) {
    if (value===undefined) return undefined;
    if (value.includes('.')) return Number(value)*unit;
    if (!definedFormat) warn('Coordinate format missing. Using 2 integer and 4 decimal digits');
    const digits=value.replace(/^[+-]/,'');
    const pair=axis==='Y'||axis==='J' ? 2 : 0;
    return Math.sign(Number(value))*Number(zero==='T' ? digits.padEnd(format[pair]+format[pair+1],'0') : digits)*10**-format[pair+1]*unit;
  }
  function emit(item) {
    item.clear=clear;
    if (attributes.N) item.net=attributes.N[0];
    if (attributes.C) item.component=attributes.C[0];
    if (attributes.P) { item.component=attributes.P[0]; item.pin=attributes.P[1]; }
    if (attributes.P?.[2]) item.pinName=attributes.P[2];
    if (attributes.CMPN?.[0]||attributes.CVal?.[0]) item.part=attributes.CMPN?.[0]||attributes.CVal[0];
    (blocks.at(-1)?.features || repeat?.features || features).push(item);
  }
  function endRepeat() {
    if (!repeat) return;
    for(let x=0;x<repeat.x;x++) for(let y=0;y<repeat.y;y++) {
      features.push(group(repeat.features,x*repeat.i,y*repeat.j,{repeat:true}));
    }
    repeat=null;
  }
  function defineAperture(token) {
    const d=/^ADD(\d+)([^,]+)(?:,(.*))?$/.exec(token);
    if (!d) { warn('Malformed aperture definition'); return; }
    const args=d[3]?.split('X').map(Number) || [];
    const [a,b,c]=args.map(v=>v*unit);
    let ap;
    if (d[2]==='C') ap=circle(a,b);
    else if (d[2]==='R') ap=rectangle(a,b,c);
    else if (d[2]==='O') ap=rectangle(a,b,c,Math.min(a,b)/2);
    else if (d[2]==='P' && args[1]>=3 && args[1]<=5000) ap={shape:'poly',w:a,h:a,n:args[1],angle:args[2]||0,hole:(args[3]||0)*unit};
    else if (macros.has(d[2])) ap={features:macroFeatures(macros.get(d[2]),args,unit,warn)};
    else { warn('Undefined or unsupported aperture ' + d[2]); return; }
    if (!ap.features && !(ap.shape==='circle'&&ap.w===0) && (!(ap.w>0) || !(ap.h>0))) {
      warn('Invalid aperture size'); return;
    }
    apertures.set(+d[1],{...ap,id:'D'+d[1],...(apertureFunction?{function:apertureFunction}:{})});
  }

  for (const [parameter,token] of gerberTokens(source)) {
    if (finished) break;
    if (parameter) {
      let m;
      if ((m=/^FS([LT])?([AI])?X(\d)(\d)Y(\d)(\d)$/.exec(token))) {
        zero=m[1]||'L'; relative=m[2]==='I'; format=m.slice(3).map(Number); definedFormat=true;
      } else if (token==='MOMM'||token==='MOIN') { unit=token==='MOMM'?1:25.4; definedUnits=true; }
      else if (token.startsWith('AM')) { const [key,...lines]=token.slice(2).split('*'); macros.set(key,lines); }
      else if (token.startsWith('ADD')) defineAperture(token);
      else if (token==='LPD'||token==='LPC') clear=token==='LPC';
      else if (token.startsWith('LM')) { mx=token.includes('X'); my=token.includes('Y'); }
      else if (token.startsWith('LR')) angle=Number(token.slice(2))||0;
      else if (token.startsWith('LS')) scale=Number(token.slice(2))>0 ? Number(token.slice(2)) : 1;
      else if (token==='IPNEG'||token==='IPPOS') negative=token==='IPNEG';
      else if ((m=/^TF\.?([^,]+)(?:,(.*))?$/.exec(token))) {
        fileAttributes[m[1]]=m[2] || '';
        if(m[1]==='FileFunction') embeddedFunction=m[2]?.trim()||embeddedFunction;
      } else if ((m=/^TA\.AperFunction,([^,]+)/.exec(token))) apertureFunction=m[1];
      else if ((m=/^TO\.?([^,]+)(?:,(.*))?$/.exec(token))) attributes[m[1]]=(m[2]||'').split(',');
      else if (token.startsWith('TD')) {
        const key=token.slice(2).replace(/^\./,'');
        if(!key||key==='AperFunction') apertureFunction='';
        if (key) delete attributes[key];
        else for (const attr of Object.keys(attributes)) delete attributes[attr];
      } else if (token==='AB' && blocks.length) {
        const block=blocks.pop();
        apertures.set(block.id,{block:true,features:block.features,id:'D'+block.id});
        current=[0,0];
      } else if ((m=/^ABD(\d+)$/.exec(token))) {
        if(blocks.length>=64) throw Error('Gerber aperture blocks exceed the nesting limit');
        blocks.push({id:+m[1],features:[]});
        current=[0,0];
      } else if (token.startsWith('SR')) {
        if(blocks.length) {warn('Step-and-repeat inside an aperture block is unsupported');continue;}
        endRepeat();
        if (token!=='SR') {
          const p=Object.fromEntries([...token.matchAll(/([XYIJ])([+-]?[\d.]+)/g)].map(m=>[m[1],Number(m[2])]));
          const x=p.X||1,y=p.Y||1;
          if (Number.isInteger(x)&&Number.isInteger(y)&&x>0&&y>0&&x*y<=10000) repeat={x,y,i:(p.I||0)*unit,j:(p.J||0)*unit,features:[]};
          else warn('Invalid or oversized step-and-repeat');
        }
      } else if (!/^(TA|LN|IN|IP)/.test(token)&&
        !/^(?:IR0|OFA[+-]?0(?:\.0+)?B[+-]?0(?:\.0+)?|MIA0B0|SFA1(?:\.0+)?B1(?:\.0+)?)$/.test(token)) {
        warn('Unsupported parameter: '+token.slice(0,28));
      }
      continue;
    }
    if (/^G0?4(?!\d)/.test(token)) {
      const legacy=/^G0?4\s+#@!\s*TF\.(FileFunction|FilePolarity),(.*)$/.exec(token);
      if(legacy) {
        fileAttributes[legacy[1]]=legacy[2];
        if(legacy[1]==='FileFunction') embeddedFunction=legacy[2].trim()||embeddedFunction;
      }
      continue;
    }
    if (/^M0?2$/.test(token)) { finished=true; continue; }
    const words=Array.from(token.matchAll(/([A-Z])([+-]?(?:\d+(?:\.\d*)?|\.\d+))/g));
    const fields={};
    for (const [,key,value] of words) {
      if (key==='G') {
        const code=+value;
        if ([1,2,3].includes(code)) mode=code;
        else if (code===36) { paths=[]; path=null; }
        else if (code===37) { if (paths?.length) emit(region(paths)); paths=null; path=null; }
        else if (code===74||code===75) multi=code===75;
        else if (code===70||code===71) { unit=code===70?25.4:1; definedUnits=true; }
        else if (code===90||code===91) relative=code===91;
        else if (code!==54 && code!==55) warn('Unsupported Gerber G code '+code);
      } else fields[key]=value;
    }
    const d=fields.D===undefined ? undefined : Number(fields.D);
    if (d>=10) { aperture=d; continue; }
    if ([1,2,3].includes(d)) operation=d;
    if (!('X' in fields || 'Y' in fields || 'I' in fields || 'J' in fields || d===3)) continue;
    const x=coord(fields.X,'X'),y=coord(fields.Y,'Y');
    const next=relative ? [current[0]+(x??0),current[1]+(y??0)] : [x??current[0],y??current[1]];
    if (!next.every(Number.isFinite)) { warn('Invalid Gerber coordinate'); continue; }
    const ap=apertures.get(aperture);
    const transform={mx,my,angle,scale};
    if (operation===3) {
      if (ap?.block) emit(group(ap.features,...next,{...transform,block:true,tool:ap.id}));
      else if (ap) emit(flash(...next,ap,/^Via(?:Pad|Drill)$/i.test(ap.function||'')?{...transform,via:true}:transform));
      else warn('Missing aperture D'+aperture);
    } else if (operation===2 && paths) {
      path=null;
    } else if (operation===1) {
      const end=mode===1 ? next : getArc(current,next,coord(fields.I,'I')||0,coord(fields.J,'J')||0,mode===2,multi,warn);
      if (paths) {
        if (!path) { path=[current]; paths.push(path); }
        path.push(end);
      } else if (!ap) warn('Missing aperture D'+aperture);
      else if (ap.shape==='circle') emit(stroke([current,end],ap.w*scale,{tool:ap.id}));
      else if (ap.shape==='rect' && end.length===2) emit(stroke([current,end],0,{ap,angle,mx,my,scale,tool:ap.id}));
      else warn('Unsupported aperture for interpolation: '+ap.id);
    }
    current=next;
  }
  endRepeat();
  if (paths) warn('Unterminated Gerber region');
  if (blocks.length) warn('Unterminated Gerber aperture block');
  if (!definedUnits) warn('Units missing. Assuming millimetres');
  const fileFunction=embeddedFunction||jobFunction||filmFunction;
  const isAuxiliary=value=>/^(?:Other(?:Drawing)?|Drillmap|FabricationDrawing|Vcutmap|ArrayDrawing|Vcut|Depthrout|Viafill|Pads|Keep[ -]?out|(?:Heatsink|Peelable|Silver|Tin|Carbon|Gold)mask)(?:,|$)/i.test(value);
  function classifyFunction(filename,value) {
    const type=layerType(filename,value);
    if(isAuxiliary(value)) type.kind='Other';
    return type;
  }
  const classified=classifyFunction(name,fileFunction);
  const filename=layerType(name);
  const declaredSide=fileFunction?layerType('',fileFunction).side:'';
  const assignmentSource=embeddedFunction?'Gerber attribute':jobFunction?'Gerber job file':filmFunction?'Allegro header':
    classified.kind!=='Other'?'Filename':'';
  const assignmentUnassigned=classified.kind==='Other'&&!isAuxiliary(fileFunction);
  const assignmentSideSource=fileFunction&&classified.side&&!declaredSide?'Filename':'';
  const assignmentIssues=[];
  const differs=(a,b)=>a.kind!==b.kind||Boolean(a.side&&b.side&&a.side!==b.side);
  if(embeddedFunction&&jobFunction&&differs(classifyFunction('',embeddedFunction),classifyFunction('',jobFunction))) {
    assignmentIssues.push('The Gerber attribute and job file disagree.');
  }
  if(fileFunction&&filename.kind!=='Other'&&differs(classified,filename)) {
    assignmentIssues.push('The filename suggests a different assignment.');
  }
  if(!fileFunction&&/\.gm1$/i.test(name)) assignmentIssues.push('A .GM1 file can contain mechanical artwork or a board outline.');
  if(classified.kind==='Drill') {
    const plating=/^NonPlated(?:,|$)/i.test(fileFunction)?'Non-plated':/^Plated(?:,|$)/i.test(fileFunction)?'Plated':undefined;
    if(plating) for(const feature of features) feature.plating=plating;
  }
  return sheet(name,classified.kind,classified.side,features,'Gerber',{negative,fileFunction,fileAttributes,finished,embeddedOutline,
    assignmentSource,assignmentUnassigned,assignmentSideSource,assignmentIssues,warnings:messages.list()});
}
