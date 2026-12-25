"""Compare the Windows package's viewer in Chromium with the built GTK app."""
import argparse
import base64
import json
from pathlib import Path
import compare

parser = argparse.ArgumentParser()
parser.add_argument('windows_html', type=Path, help='dist/index.html matching Bareboard.exe')
parser.add_argument('--desktop', action='store_true')
args = parser.parse_args()
root = compare.here.parents[1]
exe = root / 'desktop/dist/Bareboard.exe'
if args.windows_html.read_bytes() not in exe.read_bytes():
    parser.error('Windows HTML does not match the executable')
compare.out /= 'parity'
compare.out.mkdir(exist_ok=True)
inputs = []
for name in ['Gerber/x3-stickhub.zip','ODB++/kicad-ir-thermometer.tgz','IPC-2581/switch.xml']:
    path = root / 'examples' / name
    inputs.append([path.name, base64.b64encode(path.read_bytes()).decode()])
script = (compare.here/'parity.js').read_text().replace('__FILES__',json.dumps(inputs))
script = script.replace('__SIGNAL_PROBE__',(root/'scripts/smoke-signals.js').read_text())
results = []
for engine, path in [('chromium', args.windows_html), ('webkit', None)]:
    data = compare.run(engine, script, desktop=args.desktop, timeout=120, viewer_path=path)['audit']
    print(engine, data, flush=True)
    results.append(data)
if results[0] != results[1] or any(d['failures'] for d in results):
    raise SystemExit('Check results in '+str(compare.out))
