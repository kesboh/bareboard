"""Exercise a real GTK drag into WebKit on a private Xvfb display."""
import ctypes as ct
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import time
from concurrent.futures import ThreadPoolExecutor
from zipfile import ZipFile

import compare

# Run the virtual server before loading GTK. Never inject events on the user's display.
if __name__ == '__main__':
    with tempfile.TemporaryDirectory() as home:
        env = dict(os.environ, HOME=home, XDG_RUNTIME_DIR=home, GDK_BACKEND='x11')
        for name in ('WAYLAND_DISPLAY', 'DISPLAY', 'DBUS_SESSION_BUS_ADDRESS',
                     'XDG_CONFIG_HOME', 'XDG_CACHE_HOME', 'XDG_DATA_HOME'):
            env.pop(name, None)
        subprocess.run(['xvfb-run', '-a', '-s', '-screen 0 1600x1050x24',
                        'dbus-run-session', '--', sys.executable, '-B', '-c',
                        'import runpy; runpy.run_path("test-drop.py", run_name="virtual")'],
                       env=env, cwd=compare.here, check=True)
    sys.exit()

if __name__ != 'virtual':
    raise RuntimeError('Run test-drop.py as a script')

import gi
gi.require_version('Gtk', '4.0')
gi.require_version('GdkX11', '4.0')
from gi.repository import Gtk, Gdk, GdkX11, GLib, Gio

probe = """
let received=0;
$('files').addEventListener('change',event=>{
  if(event.isTrusted) received=event.target.files.length;
},true);
const timer=setInterval(()=>{
  if(importing||state.board===demo) return;
  clearInterval(timer);
  const drills=state.layers.filter(l=>l.format==='Excellon').map(l=>l.features.length);
  sendResult({drop:{images:{},received,layers:state.layers.length,drills:drills.sort(),
    overlayHidden:$('drop-overlay').hidden}});
},150);
setTimeout(()=>sendResult({error:'No native file drop received'}),20000);
"""

def drag(xid):
    x = ct.CDLL('libX11.so.6')
    xt = ct.CDLL('libXtst.so.6')
    x.XOpenDisplay.restype = ct.c_void_p
    display = ct.c_void_p(x.XOpenDisplay(None))
    if not display:
        raise RuntimeError('No virtual display')
    def move(a, b):
        xt.XTestFakeMotionEvent(display, 0, a, b, ct.c_ulong(0))
        x.XFlush(display)
        time.sleep(.07)
    time.sleep(3)
    x.XRaiseWindow(display, xid)
    x.XMoveResizeWindow(display, xid, 30, 100, 220, 200)
    x.XSetInputFocus(display, xid, 2, 0)
    move(110, 180)
    xt.XTestFakeButtonEvent(display, 1, 1, ct.c_ulong(0))
    for a in range(120, 750, 20):
        move(a, 180+(a-120)//3)
    time.sleep(.5)
    xt.XTestFakeButtonEvent(display, 1, 0, ct.c_ulong(0))
    x.XCloseDisplay(display)

fixture = compare.here.parents[1]/'examples/Gerber/x3-librepcb-sample-1.zip'
with ZipFile(fixture) as archive:
    files = [Gio.File.new_for_path(archive.extract(name, Path.home()/'job'))
             for name in archive.namelist() if name.endswith(('.gbr','.drl'))]
window = Gtk.Window(title='LibrePCB files')
window.set_default_size(220, 200)
source = Gtk.DragSource()
source.set_actions(Gdk.DragAction.COPY)
source.set_content(Gdk.ContentProvider.new_for_value(Gdk.FileList.new_from_array(files)))
label = Gtk.Label(label='Drag files')
label.add_controller(source)
window.set_child(label)
window.present()
loop = GLib.MainLoop()
compare.out /= 'functional'
compare.out.mkdir(exist_ok=True)
with ThreadPoolExecutor(2) as pool:
    app = pool.submit(compare.run, 'webkit', probe, timeout=30)
    app.add_done_callback(lambda _: GLib.idle_add(loop.quit))
    pointer = pool.submit(drag, ct.c_ulong(window.get_surface().get_xid()))
    loop.run()
    pointer.result()
    result = app.result()['drop']
expected = dict(received=13, layers=12, drills=[2,69], overlayHidden=True)
if result != expected:
    raise SystemExit(f'Drop mismatch: {result}')
print('Native drop passed', result)
