"""Run after build.sh, on a 1x display. Requires Chromium and pycairo."""
import base64, hashlib, json, os, re, secrets, shutil, signal, statistics, subprocess, tempfile
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path
import cairo, sys

here = Path(__file__).resolve().parent
build = here.parent / '.build/linux'
out = build / 'results'
out.mkdir(exist_ok=True)
token = '/' + secrets.token_hex(16)

class Handler(BaseHTTPRequestHandler):
    def do_POST(self):
        if self.path != token:
            return self.send_error(404)
        self.server.data = json.loads(self.rfile.read(int(self.headers['Content-Length'])))
        self.send_response(200)
        self.send_header('Access-Control-Allow-Origin','*')
        self.end_headers()

def run(engine, script=None, *, desktop=False, timeout=60, viewer_path=None):
    with tempfile.TemporaryDirectory() as tmp, HTTPServer(('127.0.0.1',0),Handler) as server:
        folder = Path(tmp)
        html = (viewer_path or build/'index.html').read_text()
        endpoint = f'http://127.0.0.1:{server.server_port}'
        probe = f"function sendResult(x){{console.log(x.error||'Finished');fetch('{endpoint}{token}',{{method:'POST',mode:'no-cors',body:JSON.stringify(x)}})}}\n"
        if engine=='webkit':
            probe = 'function sendResult(x){window.webkit.messageHandlers.report.postMessage(JSON.stringify(x))}\n'
        marker = 'installBoard(demo);\nviewer.resize();refreshStatus();'
        assert html.count(marker)==1
        html = html.replace(marker,marker+'\n'+probe+(script or (here/'probe.js').read_text()))
        inline, = re.findall(r'<script>(.*?)</script>',html,re.S)
        digest = base64.b64encode(hashlib.sha256(inline.encode()).digest()).decode()
        html = re.sub("script-src 'sha256-[^']+'",f"script-src 'sha256-{digest}'",html,count=1)
        page = folder/'index.html'
        page.write_text(html.replace("connect-src 'none'",'connect-src '+endpoint,1))
        if engine=='webkit':
            cmd=[shutil.copy2(build/'bareboard',folder)]
            if (build/'bareboard').read_bytes().startswith(b'#!'):
                shutil.copy2(build/'bareboard.bin',folder)
                (folder/'sdk').symlink_to(build/'sdk',target_is_directory=True)
        else:
            cmd=[os.getenv('CHROMIUM','chromium'),'--disable-gpu','--no-first-run','--disable-background-networking',
                 '--user-data-dir='+tmp+'/profile','--window-size=1280,900','--app='+page.as_uri()]
            if desktop:
                cmd.remove('--disable-gpu')
                cmd.extend(['--ozone-platform=wayland','--force-device-scale-factor=2','--password-store=basic'])
            elif os.getenv('GDK_BACKEND')=='x11': cmd.append('--ozone-platform=x11')
        proc=subprocess.Popen(cmd,start_new_session=True,stdout=subprocess.PIPE,env=dict(os.environ,BAREBOARD_PROBE="1"))
        try:
            server.timeout=timeout
            if engine=='webkit':
                import select
                if select.select([proc.stdout],[],[],timeout)[0]:
                    server.data=json.loads(proc.stdout.readline())
            else:
                server.handle_request()
            if not hasattr(server,'data'): raise RuntimeError(engine+' timed out')
            results=server.data
            if 'error' in results: raise RuntimeError(results['error'])
        finally:
            if proc.poll() is None:
                os.killpg(proc.pid,signal.SIGTERM)
                proc.wait(timeout=10)
        for name,case in results.items():
            for view,url in case.pop('images').items():
                (out/f'{engine}-{name}-{view}.png').write_bytes(base64.b64decode(url.split(',')[1]))
            if script: continue
            print(engine,name,case['layers'],case['worker'],{k:round(statistics.median(r[k] for r in case['rows']),2) for k in case['rows'][0]},flush=True)
        (out/f'{engine}.json').write_text(json.dumps(results,indent=2))
        return results

def rgb(path):
    p=cairo.ImageSurface.create_from_png(str(path))
    assert (p.get_width(),p.get_height(),p.get_stride())==(1024,720,4096)
    assert sys.byteorder=='little'
    return bytes(p.get_data()),4

def check_features(engine):
    # Check copper at known world coordinates independently of the other engine.
    for name,scale,cx,cy in [('pads',824/124.6,62,39.5),('polarity',824/20,6,0)]:
        data,_=rgb(out/f'{engine}-{name}-fit.png')
        def copper(x,y):
            i=4*(int(360-(y-cy)*scale)*1024+int(512+(x-cx)*scale))
            return data[i+2]>140
        if name=='pads':
            assert all(copper(x,y) for x in range(125) for y in range(80)),engine
            assert all(not copper(x+.5,y) for x in range(124) for y in range(80)),engine
        else:
            assert not copper(0,0) and copper(0,3) and copper(12,0),engine
            assert copper(6,0) and not copper(6,1),engine
    print(engine,'passed pad, gap, polarity and trace checks')

if __name__=='__main__':
    if sys.argv[1:2] in (['--tiles'],['--tiles-tolerant']):
        tolerance=1 if sys.argv[1]=='--tiles-tolerant' else 0
        board=None
        if len(sys.argv)>2:
            file=Path(sys.argv[2])
            board=dict(name=file.name,data=base64.b64encode(file.read_bytes()).decode())
        script=(here/'tiles.js').read_text().replace('__BOARD_FILE__',json.dumps(board).replace('<',r'\u003c'))
        out=out/'tiles'/(file.stem if board else 'demo')
        out.mkdir(parents=True,exist_ok=True)
        results=run('webkit',script)
        print(results['worker'])
        failed=[]
        for view in ['fit','zoom0.66','pan0.66','zoom1.28','pan1.28','zoom1','pan1']:
            worker,local=[cairo.ImageSurface.create_from_png(str(out/f'webkit-{mode}-{view}.png'))
                          for mode in ['worker','local']]
            if worker.get_data()!=local.get_data():
                x,y=worker.get_data(),local.get_data()
                if len(x)!=len(y): raise SystemExit('Capture size mismatch')
                count=peak=0
                for a,b in zip(x,y):
                    if a!=b:
                        count+=1
                        peak=max(peak,abs(a-b))
                print(f'{view}: {count} channel differences, max delta {peak}/255')
                if peak>tolerance: failed.append(view)
        if failed: raise SystemExit(f'Tile mismatch at {failed}. See {out}')
        print(f'All seven worker and local captures match within {tolerance}/255.')
        sys.exit(0)
    if '--saved' in sys.argv:
        a,b=[json.loads((out/f'{e}.json').read_text()) for e in ('webkit','chromium')]
    else:
        a,b=run('webkit'),run('chromium')
    for engine in ['webkit','chromium']:
        check_features(engine)
    for name in a:
        for key in ['bounds','layers']:
            assert a[name][key]==b[name][key],(name,key)
        for view in ['fit','zoom']:
            (x,n),(y,m)=[rgb(out/f'{engine}-{name}-{view}.png') for engine in ['webkit','chromium']]
            diff=[max(abs(x[i*n+j]-y[i*m+j]) for j in range(3)) for i in range(1024*720)]
            print(name,view,'RGB max-channel delta: mean, nonzero count, >32 count, max',
                  round(statistics.mean(diff),4),sum(bool(d) for d in diff),sum(d>32 for d in diff),max(diff))
