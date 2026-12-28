import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {gzipSync,deflateRawSync} from 'node:zlib';
import vm from 'node:vm';
import {parseGerber} from '../src/gerber.js';
import {parseDrill,parseNetlist} from '../src/drill.js';
import {importBoard} from '../src/importer.js';
import {registration} from '../src/import-review.js';
import {boardBounds} from '../src/model.js';
import {layerThickness, materialInverted, profileBounds, profileRegion} from '../src/materials.js';
import {Artwork} from '../src/artwork.js';
import {summarizeBoard} from '../src/board-details.js';

const gerber=`%FSLAX26Y26*%
%MOMM*%
%TF.FileFunction,Copper,L1,Top*%
%AMTHERM*7,0,0,2,1,0.3,45*%
%ADD10C,0.25*%
%ADD11THERM*%
%TO.N,GND*%
D10*
X1000000Y1000000D02*
G75*
G03X3000000Y1000000I1000000J0D01*
D11*
X5000000Y2000000D03*
%SRX2Y1I10J0*%
D10*
X1000000Y5000000D03*
%SR*%
M02*`;
const drill=`M48
;FILE_FORMAT=3:3
METRIC,TZ
T01C0.80
%
T01
X01000Y02000
X3.0Y4.0G85X5.0Y4.0
M30`;
const boardFiles={
  'job/matrix/matrix':'STEP {\nNAME=pcb\n}\nLAYER {\nROW=1\nTYPE=SIGNAL\nNAME=top\n}',
  'job/misc/info':'UNITS=MM\nJOB_NAME=CamTest',
  'job/steps/pcb/layers/top/features':'UNITS=MM\n$0 r500 M\n$1 rect1000x2000 M\nP 2 2 1 P 0 8 30\nL 2 2 5 2 0 P 0\nS P 0\nOB 1 3 I\nOS 6 3\nOS 6 5\nOS 1 5\nOE\nSE',
  'job/steps/panel/stephdr':'UNITS=MM\nSTEP-REPEAT {\nNAME=pcb\nX=10\nY=0\nDX=12\nNX=2\nNY=1\n}'
};
const ipc=`<?xml version="1.0"?>
<ipc:IPC-2581 xmlns:ipc="urn:ipc" revision="C">
<Content><DictionaryStandard units="MILLIMETER"><EntryStandard id="pad"><RectCenter width="2" height="1"/></EntryStandard></DictionaryStandard></Content>
<Ecad><CadHeader units="MILLIMETER"/><CadData>
<Layer name="F.Cu" layerFunction="CONDUCTOR" side="TOP"/>
<Step name="board"><LayerFeature layerRef="F.Cu"><Set net="GND &amp; SHIELD"><Pad><Location x="4" y="5"/><StandardPrimitiveRef id="pad"/></Pad></Set></LayerFeature>
<Profile><Polygon><PolyBegin x="0" y="0"/><PolyStepSegment x="10" y="0"/><PolyStepSegment x="10" y="10"/><PolyStepSegment x="0" y="0"/></Polygon></Profile>
</Step></CadData></Ecad></ipc:IPC-2581>`;
function tar(files) {
  const entries=[];
  for(const [name,text] of Object.entries(files)) {
    const header=Buffer.alloc(512), data=Buffer.from(text);
    header.write(name);header.write(data.length.toString(8).padStart(11,'0'),124);
    header.write('0',156);header.write('ustar',257);
    const padding=Buffer.alloc((512-data.length%512)%512);
    entries.push(header,data,padding);
  }
  return Buffer.concat([...entries,Buffer.alloc(1024)]);
}
function zip(name,text) {
  const label=Buffer.from(name),data=Buffer.from(text),packed=deflateRawSync(data);
  const header=Buffer.alloc(30),directory=Buffer.alloc(46),end=Buffer.alloc(22);
  header.writeUInt32LE(0x04034b50);header.writeUInt16LE(8,8);
  header.writeUInt16LE(label.length,26);
  directory.writeUInt32LE(0x02014b50);directory.writeUInt16LE(8,10);
  directory.writeUInt32LE(packed.length,20);directory.writeUInt32LE(data.length,24);
  directory.writeUInt16LE(label.length,28);
  end.writeUInt32LE(0x06054b50);end.writeUInt16LE(1,8);end.writeUInt16LE(1,10);
  end.writeUInt32LE(directory.length+label.length,12);end.writeUInt32LE(header.length+label.length+packed.length,16);
  return Buffer.concat([header,label,packed,directory,label,end]);
}

test('Gerber X2 attributes, interpolation, thermal aperture and repeat',()=>{
  const layer=parseGerber(gerber,'test.gbr');
  assert.equal(layer.kind,'Copper');
  assert.equal(layer.side,'Top');
  assert.deepEqual(layer.warnings,[]);
  assert.deepEqual(layer.features[0].path,[[1,1],[3,1,2,1,false]]);
  assert.equal(layer.features[1].ap.id,'D11');
  assert.equal(layer.features[1].net,'GND');
  assert.equal(layer.features.length,4);
  assert.ok(boardBounds([layer])[2]>11);
});
test('Gerber layer assignments report their source and flag ambiguous or conflicting names',async()=>{
  const artwork=gerber.replace('%TF.FileFunction,Copper,L1,Top*%','');
  const manifest={FilesAttributes:[{Path:'job.gbr',FileFunction:'Soldermask,Bot'},
    {Path:'conflict.gbl',FileFunction:'Copper,L4,Bot'}]};
  const board=await importBoard([
    new File([artwork],'unknown.gbr'),new File([artwork],'named.gtl'),new File([artwork],'job.gbr'),
    new File([gerber],'conflict.gbl'),new File([artwork],'mechanical.gm1'),
    new File([artwork.replace('%MOMM*%','%MOMM*%\n%TF.FileFunction,Drillmap*%')],'map.gbr'),
    new File([artwork.replace('%MOMM*%','%MOMM*%\n%TF.FileFunction,Other,Drill notes*%')],'notes.gbr'),
    new File([JSON.stringify(manifest)],'example.gbrjob')
  ]);
  const layers=Object.fromEntries(board.boards[0].layers.map(l=>[l.name,l]));
  assert.equal(layers['unknown.gbr'].assignmentUnassigned,true);
  assert.equal(layers['named.gtl'].assignmentSource,'Filename');
  assert.equal(layers['job.gbr'].assignmentSource,'Gerber job file');
  assert.equal(layers['job.gbr'].side,'Bottom');
  assert.equal(layers['conflict.gbl'].assignmentSource,'Gerber attribute');
  assert.equal(layers['conflict.gbl'].side,'Top');
  assert.equal(layers['conflict.gbl'].assignmentIssues.length,2);
  assert.equal(layers['mechanical.gm1'].assignmentIssues.length,1);
  for(const name of ['map.gbr','notes.gbr']) {
    assert.equal(layers[name].kind,'Other');
    assert.equal(layers[name].assignmentUnassigned,false);
  }
  const allegro=parseGerber('G04 File Origin: Cadence Allegro*\nG04 Layer: ETCH/TOP*\n'+artwork,'film.art');
  assert.equal(allegro.assignmentSource,'Allegro header');
  assert.equal(allegro.side,'Top');
});
test('Excellon round hits and G85 slots share millimetres',()=>{
  const layer=parseDrill(drill,'board-PTH.drl');
  assert.deepEqual(layer.warnings,[]);
  assert.equal(layer.features[0].ap.w,.8);
  assert.equal(layer.features[0].x,1);
  assert.deepEqual(layer.features[1].path,[[3,4],[5,4]]);
});
test('Gerber nested block flashes replay dark and clear objects in image order',()=>{
  const commands=['%FSLAX26Y26*%','%MOMM*%','%ADD10C,1*%','%ADD11C,0*%',
    '%ABD21*%','%ABD20*%','D10*','X0Y0D03*','%LPC*%','X1000000Y0D03*','%LPD*%','%AB*%',
    'D20*','X0Y0D03*','%AB*%','D21*','%LPC*%','X10000000Y0D03*','%LPD*%','D11*','X0Y0D02*','X1000000D01*','M02*'];
  const layer=parseGerber(commands.join('\n'),'blocks.gbr');
  assert.deepEqual(layer.warnings,[]);
  assert.equal(layer.features[0].children[0].tool,'D20');
  const operations=[];
  const canvas={
    save(){},restore(){},translate(){},rotate(){},scale(){},beginPath(){},moveTo(){},arc(){},
    fill(){operations.push(this.globalCompositeOperation);}
  };
  const artwork=new Artwork(()=>{throw Error('No temporary surface expected');});
  for(const feature of layer.features) artwork.paint(canvas,feature,1);
  assert.deepEqual(operations,['destination-out','source-over']);
});
test('IPC-D-356 test points expose net and metric coordinates',()=>{
  const layer=parseNetlist('P  UNITS CUST 1\n317GND                U1    -1    X+012345Y-023456','board.d356');
  assert.equal(layer.features[0].net,'GND');
  assert.equal(layer.features[0].accessLayer,undefined);
  assert.ok(Math.abs(layer.features[0].x-12.345)<1e-9);
});
test('Mixed fabrication packages retain both views and verify IPC-D-356A offsets against drills',async ()=>{
  const points=[[1,2],[4,9],[5,1],[8,12]];
  const nc=['M48','METRIC',';TYPE=PLATED','T01C0.800','%','T01',
    ...points.map(([x,y])=>'X'+(x+17).toFixed(3)+'Y'+(y+31).toFixed(3)),'M30'].join('\n');
  const net=['P  VER IPC-D-356A','P  UNITS CUST 1','P  NNAME1     LONG_SIGNAL_NAME',
    ...points.map(([x,y])=>'3171                J1    -1    D0800PA00X '+String(x*1000).padStart(6,'0')+
      'Y '+String(y*1000).padStart(6,'0')+'X0000          S0')].join('\n');
  const files=Object.entries({...boardFiles,'artwork/top.gtl':gerber,'artwork/round.txt':nc,'artwork/board.ipc':net});
  const opened=await importBoard([new File([tar(Object.fromEntries(files))],'mixed.tar')]);
  const board=opened.boards.find(b=>b.format==='Gerber');
  assert.ok(opened.boards.some(b=>b.format==='ODB++'));
  const drillLayer=board.layers.find(l=>l.kind==='Drill');
  const netlist=board.layers.find(l=>l.format==='IPC-D-356A');
  assert.equal(drillLayer.features[0].plating,'Plated');
  assert.deepEqual(netlist.offset,[17,31]);
  assert.equal(netlist.features[0].net,'LONG_SIGNAL_NAME');
  assert.equal(netlist.features[0].accessLayer,0);
  assert.equal(netlist.features[0].pin,'1');
  assert.deepEqual([netlist.features[0].x,netlist.features[0].y],[18,33]);
  const mismatched=await importBoard([new File([nc.replace('C0.800','C1.200')],'round.txt'),new File([net],'board.ipc')]);
  assert.ok(mismatched.boards.some(b=>b.format==='IPC-D-356A'&&b.layers[0].features[0].x===1));
});
test('ZIP and loose files combine into a Gerber job',async ()=>{
  const board=await importBoard([new File([zip('cam/top.gbr',gerber)],'atlas.zip'),new File([drill],'atlas-pth.drl')]);
  assert.equal(board.format,'Gerber');
  assert.equal(board.boards[0].layers.length,2);
});
test('Material preview respects Gerber mask polarity, including a fully tented side',async ()=>{
  const mask='%FSLAX26Y26*%\n%MOMM*%\n%ADD10C,1*%\nD10*\nX1000000Y1000000D03*\nM02*';
  const job=JSON.stringify({FilesAttributes:[{Path:'bottom.gbs',FilePolarity:'Positive'}]});
  const board=await importBoard([
    new File([mask],'bottom.gbs'),new File([job],'test.gbrjob'),
    new File(['%FSLAX26Y26*%\n%MOMM*%\nM02*'],'top.gts')
  ]);
  const [bottom,top]=board.boards[0].layers;
  assert.equal(bottom.side,'Bottom');
  assert.equal(materialInverted(bottom),false);
  assert.equal(top.features.length,0);
  assert.equal(materialInverted(top),true);
  assert.equal(materialInverted(parseGerber('%TF.FilePolarity,Negative*%\n'+mask,'bottom.gbs')),true);
  assert.equal(materialInverted(parseGerber('%IPNEG*%\n'+mask,'bottom.gbs')),true);
  assert.equal(materialInverted({format:'ODB++',kind:'Solder mask',negative:false}),true);
});
test('Board material follows unordered profile strokes and interior cutouts',()=>{
  const path=(...points)=>({type:'stroke',path:points,w:.05});
  const outline={kind:'Outline',features:[
    path([4,0],[4,4]),path([0,0],[0,4]),path([4,4],[0,4]),path([0,0],[4,0]),
    path([2.5,2],[2.5,2,2,2,false]),path([4,4],[6,6])
  ]};
  const profile=profileRegion([outline]);
  assert.equal(profile.paths.length,2);
  assert.equal(profile.paths[0][1].length,5);
  assert.deepEqual(profile.paths[1][0],profile.paths[1].at(-1));
  assert.equal(profileRegion([{...outline,features:outline.features.slice(0,3)}]),undefined);
});
test('Altium board-edge routing supplies a profile and GP files display as inner copper planes',async ()=>{
  const nc=['M48','METRIC','T01C0.50','%','G90','T01','G00X-0.25Y-0.25','M15',
    'G01X10.25','Y5.25','X-0.25','Y-0.25','M16','M30'].join('\n');
  const plane='%FSLAX26Y26*%\n%MOMM*%\n%ADD10C,0.25*%\nD10*\nX1000000Y1000000D03*\nM02*';
  const imported=await importBoard([new File([nc],'board-BoardEdgeRout.TXT'),new File([plane],'board.GP1')]);
  const {layers}=imported.boards[0];
  const copper=layers.find(l=>l.kind==='Copper');
  assert.equal(copper.side,'Inner');
  assert.equal(materialInverted(copper),true);
  assert.equal(materialInverted(parseGerber('%TF.FilePolarity,Positive*%'+plane,'board.GP1')),false);
  assert.equal(layers.some(l=>l.kind==='Drill'),false);
  const profile=profileRegion(layers);
  assert.equal(profile.paths.length,1);
  assert.equal(profile.toolpath.length,4);
  assert.deepEqual(profileBounds(profile),[0,0,10,5]);
});
test('Allegro films share a recoverable outline and stopped drill groups retain their tools',async ()=>{
  const allegroFilm=subclass=>[
    'G04 File Origin:  Cadence Allegro 17.4*','G04 Layer:  BOARD GEOMETRY/OUTLINE*','G04 Layer:  '+subclass+'*',
    '%FSLAX55Y55*MOIN*%','%IR0*IPPOS*OFA0.00000B0.00000*MIA0B0*SFA1.00000B1.00000*%',
    '%ADD10C,.008*%','D10*','X0Y0D02*','X100000D01*','Y100000D01*','X0D01*','Y0D01*',
    'X0Y-100000D02*','X100000D01*','Y-50000D01*','X0D01*','Y-100000D01*','M02*'
  ].join('\n');
  const legacy=['M48','INCH','; Holesize 1. = 8.000 PLATED MILS Quantity = 3',
    '; Holesize 2. = 40.000 NON_PLATED MILS Quantity = 1','%','G90','X0010000Y0010000',
    'R02X0015000','M00','X0090000Y0090000','M30'].join('\n');
  const imported=await importBoard([
    new File([allegroFilm('ETCH/TOP')],'top.art'),
    new File([allegroFilm('VIA CLASS/SOLDERMASK_TOP')],'psm.art'),
    new File([legacy],'ncdrill.drl')
  ]);
  const {layers}=imported.boards[0];
  assert.equal(layers.find(l=>l.kind==='Copper').side,'Top');
  assert.equal(layers.find(l=>l.kind==='Solder mask').side,'Top');
  assert.deepEqual(profileBounds(profileRegion(layers)),[0,0,25.4,25.4]);
  const holes=layers.find(l=>l.kind==='Drill').features;
  assert.equal(holes.length,4);
  assert.ok(Math.abs(holes[2].x-10.16)<1e-9);
  assert.equal(holes[3].ap.w,1.016);
  assert.equal(holes[3].plating,'Non-plated');
  assert.deepEqual(imported.warnings,['ncdrill.drl — Drill coordinate format inferred as 2:5 from fixed-width fields. Verify hole alignment.']);
});
test('ODB++ gzip TAR includes a board step and repeated panel',async ()=>{
  const board=await importBoard([new File([gzipSync(tar(boardFiles))],'board.tgz')]);
  assert.equal(board.format,'ODB++');
  assert.equal(board.initial,'panel');
  assert.equal(board.boards[0].layers[0].features.length,3);
  assert.equal(board.boards[1].layers[0].features.length,2);
  assert.equal(board.boards[0].layers[0].features[0].ap.w,1);
  assert.deepEqual(board.warnings,[]);
});
test('ODB++ layer profiles, drill spans and rounded rectangular rings survive import',async ()=>{
  const layer=(row,name,type,extra='')=>'LAYER {\nROW='+row+'\nTYPE='+type+'\nNAME='+name+'\n'+extra+'\n}';
  const files={
    'job/matrix/matrix':[layer(1,'top','SIGNAL'),layer(2,'core','DIELECTRIC'),layer(3,'mid','SIGNAL'),
      layer(4,'bottom','SIGNAL'),layer(5,'blind','DRILL','START_NAME=top\nEND_NAME=mid'),layer(6,'bend_area','MASK')].join('\n'),
    'job/steps/pcb/attrlist':'UNITS=INCH\n.board_thickness=0.05',
    'job/steps/pcb/layers/top/attrlist':'UNITS=INCH\n.copper_weight=0.875563',
    'job/steps/pcb/layers/core/attrlist':'UNITS=MM\n.layer_dielectric=0.2',
    'job/steps/pcb/layers/top/features':'UNITS=MM\n$0 donut_rc4000x3000x250xr500\n$1 r125\nP 2 2 0 P 0 0\nL 1 1 3 4 1 P 0',
    'job/steps/pcb/layers/top/profile':'UNITS=MM\nS P 0\nOB 0 0 I\nOS 8 0\nOS 8 6\nOS 0 6\nOS 0 0\nOE\nSE',
    'job/steps/pcb/layers/blind/features':'UNITS=MM\n$0 r500\n@2 .geometry\n&0 MICROVIA0.4\nP 2 2 0 P 3 0;2=0',
    'job/steps/pcb/layers/blind/tools':'UNITS=MM\nTOOLS {\nNUM=3\nTYPE=VIA\nTYPE2=LASER\nFINISH_SIZE=400\nDRILL_SIZE=500\n}',
    'job/steps/pcb/layers/bend_area/features':'UNITS=MM\n$0 r500\nP 2 2 0 P 0 0',
  };
  const {boards,warnings}=await importBoard([new File([tar(files)],'flex.tar')]);
  assert.deepEqual(warnings,[]);
  const [top,blind,bend]=boards[0].layers;
  assert.deepEqual(profileBounds(top.layerProfile),[0,0,8,6]);
  assert.equal(top.features[0].ap.rectHole.w,3.5);
  assert.equal(top.features[0].ap.rectHole.r,.25);
  assert.equal(blind.span,'Top');
  assert.equal(blind.features[0].plating,'Plated');
  assert.equal(blind.features[0].tool,'T3');
  assert.equal(blind.features[0].ap.id,'r500');
  assert.equal(bend.kind,'Other');
  assert.equal(boards[0].stackup.thickness,1.27);
  assert.equal(boards[0].stackup.copperCount,3);
  const foil=boards[0].stackup.rows[0];
  assert.ok(Math.abs(foil.thickness-.0304695924)<1e-12);
  assert.equal(layerThickness(foil.thickness,foil.fromWeight),'≈ 30.47 µm');
  assert.equal(layerThickness(boards[0].stackup.rows[1].thickness),'200 µm');
  assert.equal(boards[0].stackup.rows[1].kind,'Dielectric');
  assert.equal(boards[0].stackup.rows[1].thickness,.2);
  const {widths,drills}=summarizeBoard(boards[0].layers);
  assert.deepEqual(widths,[{layer:'top',width:.125}]);
  assert.deepEqual(drills,[{type:'Microvia',span:'top → mid',plating:'Plated',technology:'LASER',
    finished:.4,nominal:.5,tool:.5,count:1}]);
});
test('Gerber job metadata keeps declared widths separate from copper and identifies via drills',async ()=>{
  const manifest={GeneralSpecs:{BoardThickness:1.2,Finish:'ENIG'},MaterialStackup:[
    {Type:'Copper',Thickness:.035},{Type:'Dielectric',Thickness:1.13},{Type:'Copper',Thickness:.035}
  ],DesignRules:[{Layers:'Outer',MinLineWidth:.15}]};
  const holes='%FSLAX26Y26*%\n%MOMM*%\n%TF.FileFunction,Plated,1,2,PTH*%\n%TA.AperFunction,ViaDrill*%\n%ADD10C,0.25*%\nD10*\nX2000000Y2000000D03*\nM02*';
  const board=await importBoard([new File([gerber],'top.gbr'),new File([holes],'holes.gbr'),
    new File([JSON.stringify(manifest)],'board.gbrjob')]);
  const step=board.boards[0],{drills}=summarizeBoard(step.layers);
  assert.equal(step.stackup.thickness,1.2);
  assert.equal(step.stackup.rows[1].kind,'Dielectric');
  assert.deepEqual(step.stackup.rules,[{name:'Outer',width:.15}]);
  assert.equal(drills[0].type,'Through via');
  assert.equal(drills[0].finished,.25);
});
test('Gerber job copper count is available even when some artwork is missing',async()=>{
  const manifest={GeneralSpecs:{LayerNumber:6}};
  const {boards}=await importBoard([new File([gerber],'top.gbr'),
    new File([JSON.stringify(manifest)],'board.gbrjob')]);
  assert.equal(boards[0].layers.length,1);
  assert.equal(boards[0].stackup.copperCount,6);
});
test('IPC-2581 XML maps namespaces, dictionary pads, net names and profile',async ()=>{
  const board=await importBoard([new File([ipc],'board.xml')]);
  assert.equal(board.format,'IPC-2581 Rev C');
  const [copper,profile]=board.boards[0].layers;
  assert.equal(copper.kind,'Copper');
  assert.equal(copper.features[0].net,'GND & SHIELD');
  assert.equal(copper.features[0].children[0].ap.features[0].ap.w,2);
  assert.equal(profile.kind,'Outline');
});
test('IPC-2581 step pad stacks expose named pins and do not duplicate drill guide holes',async()=>{
  const xml=ipc.replace('<Step name="board">',`
    <Layer name="Drill" layerFunction="DRILL"/>
    <Step name="board">
      <Component refDes="U1" part="TPS62160" layerRef="F.Cu"/>
      <PadStack net="+5V">
        <LayerPad layerRef="F.Cu"><Location x="2" y="3"/><StandardPrimitiveRef id="pad"/>
          <PinRef componentRef="U1" pin="VOUT"/></LayerPad>
        <LayerHole diameter=".3" platingStatus="VIA" x="2" y="3"/>
      </PadStack>
      <PadStack net="+5V">
        <LayerHole diameter=".3" platingStatus="VIA" x="6" y="3"><Span fromLayer="F.Cu" toLayer="B.Cu"/></LayerHole>
      </PadStack>
      <LayerFeature layerRef="Drill"><Set><Hole diameter=".3" platingStatus="VIA" x="2" y="3"/></Set></LayerFeature>`);
  const {boards:[{layers}]}=await importBoard([new File([xml],'rail.xml')]);
  const pads=layers.find(l=>l.kind==='Copper').features;
  const pad=pads.find(f=>f.net==='+5V');
  assert.deepEqual([pad.x,pad.y,pad.component,pad.pin],[2,3,'U1','VOUT']);
  assert.equal(layers.find(l=>l.kind==='Components').features[0].part,'TPS62160');
  const drills=layers.filter(l=>l.kind==='Drill');
  assert.equal(drills.flatMap(l=>l.features).length,2);
  assert.equal(drills[1].to,'B.Cu');
});
test('IPC-2581 stackup dimensions and drill span follow the CAD definitions',async ()=>{
  const xml=ipc.replace('<Step name="board">',
    '<Layer name="B.Cu" layerFunction="CONDUCTOR" side="BOTTOM"/>'+
    '<Layer name="Drill" layerFunction="DRILL" side="ALL"><Span fromLayer="F.Cu" toLayer="B.Cu"/></Layer>'+
    '<Stackup name="main" overallThickness="1.2"><StackupGroup name="main-group">'+
    '<StackupLayer layerOrGroupRef="B.Cu" sequence="2" thickness="0.035"/>'+
    '<StackupLayer layerOrGroupRef="F.Cu" sequence="1" thickness="0.035"/>'+
    '</StackupGroup></Stackup><Step name="board"><LayerFeature layerRef="Drill"><Set>'+
    '<Hole name="H1" diameter="0.3" platingStatus="VIA" x="4" y="5"/></Set></LayerFeature>');
  const {boards}=await importBoard([new File([xml],'board.xml')]);
  const {stackup,layers}=boards[0];
  assert.equal(stackup.thickness,1.2);
  assert.equal(stackup.copperCount,2);
  assert.deepEqual(stackup.rows.map(row=>row.name),['F.Cu','B.Cu']);
  assert.equal(stackup.rows[0].thickness,.035);
  const {drills}=summarizeBoard(layers);
  assert.equal(drills[0].type,'Through via');
  assert.equal(drills[0].span,'F.Cu → B.Cu');
  assert.equal(drills[0].nominal,.3);
});
test('Rejects non-board inputs and XML DTDs',async ()=>{
  await assert.rejects(importBoard([new File(['Hello'],'notes.txt')]),/No supported/);
  await assert.rejects(importBoard([new File(['<!DOCTYPE IPC-2581>\n',ipc],'board.xml')]),/DTDs/);
});
test('Standalone HTML embeds executable worker and authorizes the app by hash',async ()=>{
  const html=await readFile(new URL('../dist/index.html',import.meta.url),'utf8');
  const worker=/<script type="text\/plain" id="worker-source">([\s\S]*?)<\/script>/.exec(html)[1];
  const renderer=/<script type="text\/plain" id="render-worker-source">([\s\S]*?)<\/script>/.exec(html)[1];
  const app=/<script>([\s\S]*?)<\/script>/.exec(html)[1];
  assert.ok(html.includes('sha256-'+createHash('sha256').update(app).digest('base64')));
  assert.ok(html.includes("connect-src 'none'"));
  assert.ok(!/<(?:script|link)\b[^>]+(?:src|href)\s*=/.test(html));
  new vm.Script(app);
  new vm.Script(renderer);
  const imported=await new Promise(resolve=>{
    const self={postMessage:resolve};
    vm.runInNewContext(worker,{self,Blob,TextDecoder,DecompressionStream});
    self.onmessage({data:{files:[new File([gerber],'top.gbr')]}});
  });
  assert.equal(imported.board.format,'Gerber',imported.error);
  assert.equal(imported.board.boards[0].summary.widths[0].width,.25);
});

test('numbered Allegro tool comments preserve metric and imperial sizes, repeats and plating',()=>{
  const metric=parseDrill([';T06 Holesize 1. = 1.600000 Tolerance = +0.0/-0.0 NON_PLATED MM Quantity = 2',
    '%','G90','T06','X-00048260Y00117500','R1X00001000Y00000000','M30'].join('\r\n'),'mechanical.drl');
  assert.equal(metric.features.length,2);
  assert.equal(metric.features[0].plating,'Non-plated');
  assert.equal(metric.features[0].ap.w,1.6);
  assert.equal(metric.features[1].x,-47.26);
  assert.equal(metric.features[1].y,117.5);
  assert.equal(metric.drillFormat.format,'5:3');
  assert.ok(metric.warnings.every(w=>w.includes('inferred')));
  const imperial=parseDrill(';T01 Holesize 1. = 24.000 PLATED MILS Quantity = 1\n%\nT01\nX00950Y00400\nM30','test.drl');
  assert.equal(imperial.features[0].plating,'Plated');
  assert.equal(imperial.features[0].ap.w,24*.0254);
  assert.equal(imperial.features[0].x,.95*25.4);
  assert.equal(imperial.drillFormat.format,'2:3');
});

test('drill interpretation overrides apply to individual entries and can be reset',async()=>{
  const source='M48\n;FILE_FORMAT=2:4\nINCH,LZ\nT01C0.25\n%\nT01\nX010Y025\nM30';
  const files=['first.drl','second.drl'].map(name=>new File([source],name));
  const parsed=await importBoard(files,new Map([[1,{units:'mm',format:'3:3',zero:'L'}]]));
  const [first,second]=parsed.boards[0].layers;
  assert.equal(first.features[0].x,25.4);
  assert.equal(second.features[0].x,.01);
  assert.equal(second.features[0].ap.w,.25);
  assert.equal(second.entryIndex,1);
  assert.equal((await importBoard(files)).boards[0].layers[1].features[0].x,25.4);
});

test('registration compares eligible drill hits against pad centres with coordinate rounding',()=>{
  const holes=parseDrill('M48\nMETRIC\nT01C0.3\n%\nT01\nX1.002Y2.0\nX1.1Y2.0\nM30','holes.drl');
  const pads=parseGerber('%FSLAX33Y33*%\n%MOMM*%\n%ADD10C,1*%\nD10*\nX1000Y2000D03*M02*','pads.gtl');
  assert.deepEqual(registration([holes,pads]).get(holes),{matched:1,total:2});
  holes.features[1].plating='Non-plated';
  assert.deepEqual(registration([holes,pads]).get(holes),{matched:1,total:1});
});

test('numbered Gerbers infer a reviewable stack only for contiguous unambiguous sets',async()=>{
  const artwork='%FSLAX33Y33*%\n%MOMM*%\n%ADD10C,1*%\nD10*\nX1000Y2000D03*M02*';
  const load=async names=>(await importBoard(names.map(n=>new File([artwork],n)))).boards[0].layers;
  const layers=await load(['L3.gbr','L1.gbr','L2.gbr','ResistB.gbr','SilkA.gbr']);
  assert.deepEqual(layers.map(l=>l.side),['Top','Inner','Bottom','Bottom','Top']);
  assert.deepEqual(layers.slice(0,3).map(l=>l.copperNumber),[1,2,3]);
  assert.ok(layers.every(l=>l.assignmentIssues.length));
  assert.equal(layers[3].kind,'Solder mask');
  for(const names of [['L1.gbr'],['L1.gbr','L3.gbr'],['L1.gbr','L2.gbr','L2.gbr'],['L1.gbr','L2.gbr','top.gtl']]) {
    assert.ok((await load(names)).find(l=>l.name==='L1.gbr').assignmentUnassigned);
  }
});
