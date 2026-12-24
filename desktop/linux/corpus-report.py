"""Create a local HTML comparison beside the original captures."""
from pathlib import Path
import json,statistics as stats
import cairo

root=Path(__file__).resolve().parent.parent/'.build/linux/results/desktop'
titles={'ucamco':'Ucamco 2 · Gerber','beaglebone':'BeagleBone Black · IPC-2581','parallella':'Parallella carrier · ODB++','rigidflex':'Rigid-flex · ODB++'}
baseline=root.parent/'prezoom/summary.json'
previous=json.loads(baseline.read_text()) if baseline.exists() else {}
data={}
for name,title in titles.items():
    path=root/name
    if not all((path/(e+'.json')).exists() for e in ('webkit','chromium')): continue
    record=data[name]=dict(title=title)
    boards=[]
    for engine in ('webkit','chromium'):
        b=json.loads((path/(engine+'.json')).read_text())['board']
        boards.append(b)
        assert b['worker'] and (b['width'],b['height'])==(1516,1362)
        if engine=='webkit':
            record['transfer']='RGBA' if b.get('pixelTransfer') else 'Bitmap'
        rows=b['rows']
        metrics=record[engine]={k:round(stats.median(row[k] for row in rows)) for k in ['fit','zoom','pan']}
        frames=sum((row['frames'] for row in rows),[])
        metrics['hz']=round(1000/stats.mean(frames),1)
        metrics['p95']=round(stats.quantiles(frames,n=20,method='inclusive')[18],1)
        metrics['ranges']={k:[round(row[k]) for row in rows] for k in ['fit','zoom','pan']}
    for k in ('layers','bounds','warnings'):
        if boards[0][k]!=boards[1][k]: raise ValueError((name,k))
    record['features']=sum(n for _,n in b['layers'])
    if name in previous:
        record['baseline']=previous[name]['webkit']
    for view in ('fit','pan'):
        def pixels(e):
            img=cairo.ImageSurface.create_from_png(str(path/f'{e}-board-{view}.png'))
            assert (img.get_width(),img.get_height())==(1516,1362)
            return bytes(img.get_data())
        x,y=pixels('webkit'),pixels('chromium')
        count=sum(abs(x[i]-y[i])>32 or abs(x[i+1]-y[i+1])>32 or abs(x[i+2]-y[i+2])>32 for i in range(0,len(x),4))
        record[view]=round(count*100/(1516*1362),4)
    print(name,record,flush=True)

html="""<!doctype html><meta charset=utf-8><meta name=viewport content="width=device-width,initial-scale=1">
<title>Bareboard · Desktop results</title>
<style>
body{background:#101819;color:#ebf5f4;font:16px/1.55 system-ui;max-width:1000px;margin:40px auto;padding:0 16px}
small,th,a{color:#7dd9bc} h1{font-size:clamp(28px,4vw,46px);line-height:1.15;margin:10px 0}
p{color:#c1cecd}table{width:100%;border-collapse:collapse;font-variant-numeric:tabular-nums}
td,th{padding:7px;text-align:right;white-space:nowrap}td:first-child,th:first-child{text-align:left}
tbody{border-top:1px solid #496060}tbody tr:nth-child(2){color:#fec579}select{font:inherit;background:#253434;color:white;border:1px solid #56756b;border-radius:6px;padding:6px;margin:4px 0}
figure{margin:8px 0;position:relative}img{width:100%;display:block}#wk{position:absolute;inset:0}
input{width:100%;accent-color:#79d5b7}.right{float:right}#line{position:absolute;top:0;bottom:0;border-left:1px solid #7dd9bc}details{margin:20px 0}summary{cursor:pointer}
</style><small>BAREBOARD &nbsp; / &nbsp; WAYLAND &nbsp; / &nbsp; 2× SCALE</small>
<h1>Linux desktop rendering</h1>
<p>WebKitGTK uses larger tiles for RGBA transfers with 2D canvas acceleration enabled. Chromium uses its default GPU settings and transferable bitmaps. Both use the render worker. Prior rows use the earlier accelerated WebKitGTK build with 512-pixel tiles. <a href="../prezoom/index.html">Previous run with Chromium</a> Each board runs once to warm up, then three times for measurement.</p>
<h2>Time to finish a 175% zoom</h2><div id="zoom"></div>
<div style="overflow:auto"><table id="results"><thead><tr><th>Board · engine</th><th>Open & fit</th><th>Zoom</th><th>Pan</th><th>Updates/s ↑</th><th>p95 interval</th></tr></thead></table></div>
<p>Times are milliseconds. Open, zoom and pan show median time until all visible tiles finish. Updates/s measures animation callbacks during a scripted drag. The p95 interval shows how long the slower updates take.</p>
<details><summary>Individual runs and raw data</summary><div id="raw"></div></details>
<h2>Compare captures</h2><select id="board"></select> <select id="view"><option value="fit">Fit</option><option value="pan">175% after pan</option></select>
<p id="caption"></p><a id="right" class="right">Chromium ↗</a><a id="left">WebKitGTK ↗</a>
<input id="slider" type="range" value="50" aria-label="WebKitGTK share">
<figure><img id="cr" alt="Chromium"><img id="wk" alt="WebKitGTK"><div id="line"></div></figure>
<h2>Method</h2><p>Both canvases are 758 × 681 CSS pixels, or 1516 × 1362 physical pixels. Open includes import from an in-memory file through the initial fitted view. Zoom is centred at 1.75× and pan moves 217 CSS pixels right and 83 up. The drag then moves 12 pixels horizontally and 5 vertically each animation frame for 15 frames and reverses for 15, giving 90 intervals per engine per board. Captures are taken after all timed operations. The fit capture follows a return to fit.</p>
<p>The first engine alternates between boards. Browser startup, disk reads, screenshots and final monitor presentation are outside the measurements. Desktop activity and thermal conditions can affect results. Different tile sizes round scaled edges at different points, so small differences can appear around features. The pixel check compares engines and cannot detect errors common to both.</p>
<script>const data=DATA;
const el=id=>document.getElementById(id);
const maxZoom=Math.max(...Object.values(data).flatMap(b=>[b.webkit.zoom,b.chromium.zoom,b.baseline?.zoom||0]));
for(const [id,b] of Object.entries(data)){
 const group=document.createElement('div');group.style.marginBottom='22px';
 const title=document.createElement('strong');title.textContent=b.title;group.append(title);
 for(const [key,label,color] of [['baseline','Previous','#8a9da5'],['webkit','WebKitGTK','#7dd9bc'],['chromium','Chromium','#fec579']]){
   if(!b[key])continue;
   const line=document.createElement('div');line.style.cssText='display:grid;grid-template-columns:95px 1fr 70px;align-items:center';
   const bar=document.createElement('div');bar.style.cssText='height:10px;border-radius:2px;background:'+color+';width:'+b[key].zoom/maxZoom*100+'%';
   line.append(label,bar,b[key].zoom+' ms'); group.append(line);
 }
 el('zoom').append(group);
 el('board').add(new Option(b.title,id));
 const body=el('results').createTBody();
 for(const [e,label] of [['webkit','WebKitGTK '+b.transfer],['chromium','Chromium'],['baseline','WebKitGTK 512 px (prior)']]){
 if(!b[e])continue;
 const v=b[e];const row=body.insertRow();for(const val of [(e==='webkit'?b.title+' · ':'')+label,v.fit,v.zoom,v.pan,v.hz,v.p95])row.insertCell().textContent=val;
 const raw=document.createElement('p');const a=document.createElement('a');a.href=e==='baseline'?'../prezoom/'+id+'/webkit.json':id+'/'+e+'.json';a.textContent=b.title+' · '+label;raw.append(a,' — '+Object.entries(v.ranges).map(([k,t])=>k+' '+t.join(' / ')).join(', '));el('raw').append(raw);
 }}
function show(){const id=el('board').value,v=el('view').value,b=data[id];
 el('wk').src=el('left').href=id+'/webkit-board-'+v+'.png';el('cr').src=el('right').href=id+'/chromium-board-'+v+'.png';
 el('caption').textContent=b.features.toLocaleString()+' features · '+b[v]+'% of pixels differ by more than 32 of 255 in any RGB channel. Drag to compare.'}
function split(){const x=el('slider').value;el('wk').style.clipPath='inset(0 '+(100-x)+'% 0 0)';el('line').style.left=x+'%'}
el('slider').oninput=split;el('board').onchange=el('view').onchange=show;show();split()</script>"""
if not previous:
    html=html.replace('Prior rows use the earlier accelerated WebKitGTK build with 512-pixel tiles. <a href="../prezoom/index.html">Previous run with Chromium</a>', '')
(root/'index.html').write_text(html.replace('const data=DATA;', 'const data='+json.dumps(data)+';'))
(root/'summary.json').write_text(json.dumps(data,indent=2))
