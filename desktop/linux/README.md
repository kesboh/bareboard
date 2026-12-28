# Bareboard for Linux — building and testing

To install the released app, download the [latest Bareboard Flatpak and checksum](https://github.com/kesboh/bareboard/releases/latest) and follow the [installation guide](../flatpak/README.md#install-a-github-release).

## Build the native app

Build from the repository root with a C++17 compiler, pkg-config and WebKitGTK 6.0 development files (GTK4). On Arch/CachyOS the WebKit package is `webkitgtk-6.0`. The build script copies `dist/index.html` beside the executable. If you change the viewer sources, [rebuild the HTML](../../README.md#standalone-viewer) before running the native build script.

```sh
desktop/linux/build.sh
desktop/.build/linux/bareboard
```

The base URI gives the in-memory page a stable origin. The page comes from disk and needs no server. Using a file URI instead caused I/O errors when the worker read synthetic File objects on WebKitGTK 2.54.5.

## Compare the engines

Requires Python 3, pycairo, Chromium (or set CHROMIUM to its executable) and a visible 1× display. For a software run on a virtual display with Xvfb and xauth installed:

```sh
GDK_BACKEND=x11 GSK_RENDERER=cairo LIBGL_ALWAYS_SOFTWARE=1 WEBKIT_DISABLE_DMABUF_RENDERER=1 \
  xvfb-run -a -s '-screen 0 1600x1050x24' python3 desktop/linux/compare.py
```

The harness inserts probe.js into disposable copies of the standalone HTML, updates the script hash and reports results via WebKit script messages or a random loopback endpoint for Chromium. The regular build keeps the original HTML. Results go to desktop/.build/linux/results. Use the same bundled viewer revision for both engines. The injection point depends on the bundler and main.js startup sequence.

Timing starts before board installation or import, zoom or pan. Each sample waits for visible tiles and a canvas pixel readback. This includes event loop and animation frame waits, excludes PNG encoding, and does not measure monitor presentation or continuous pan FPS. The demo resets in memory. The other cases import generated files through the normal worker. Captures use the warm-up pass. Seven subsequent passes give the medians.

The build script can also use a manually prepared Arch SDK under `desktop/.build/linux/sdk`. When the system package is absent, the build and launcher use bubblewrap to expose those extracted Arch packages to the process. Keep the build directory together. The local SDK is ignored by Git and does not receive system updates. Install the system package and rebuild for ongoing use.

## Worker tile regression

On Wayland with WebKitGTK 2.54.5 at 2× display scale, accelerated 2D canvas produced repeated or missing tile images when displaying bitmaps transferred from a worker. A fresh worker canvas per tile still reproduced it. The Linux shell enables 2D canvas acceleration and requests pixel transfer at document start. The worker snapshots each completed tile into RGBA bytes and transfers ownership of its buffer. The page uploads the pixels to an independent canvas. This adds one readback and upload per new tile. Cached tiles stay on the page. Chromium and other hosts keep the existing ImageBitmap path.

To use the previous accelerated-compositing, software-canvas mode, launch with `BAREBOARD_RENDERER=software desktop/.build/linux/bareboard`.  WebKitGTK versions before 2.46 lack the per-canvas setting, so the shell disables WebKit hardware acceleration there.

Run these on the desktop display where corruption occurred. Each test compares seven full-resolution canvas captures from the worker and the local rendering path. The default comparison requires exact equality. Use `--tiles-tolerant` instead of `--tiles` to allow a one-level rounding difference per channel while reporting every non-identical view. The second command uses an optional downloaded board. Captures go to `desktop/.build/linux/results/tiles/`.

```sh
python3 desktop/linux/compare.py --tiles
python3 desktop/linux/compare.py --tiles examples/ODB++/case-3.zip
```

## Desktop corpus benchmark

Use a 2× Wayland session and the [public samples](../../scripts/examples.md). Keep the benchmark window visible throughout. The two commands below run the tests and generate a report. Set `CHROMIUM` to a Chromium executable path if it isn't on PATH. Python needs pycairo.

```sh
python3 desktop/linux/corpus.py
python3 desktop/linux/corpus-report.py
```

Open `desktop/.build/linux/results/desktop/index.html`. The report uses PNGs and JSON files beside it. To rerun a subset, pass one or more of `ucamco beaglebone parallella rigidflex` to corpus.py. The report includes every available completed pair, including previously saved runs.

The desktop benchmark leaves Chromium GPU settings at their defaults and forces Wayland and 2× scale. WebKitGTK uses its current shell settings. Each result records whether pixel transfer was requested. Each engine gets a fresh window for each board. Files are read from memory and timing includes worker startup, parsing and the initial fitted tiles. Both engines draw to 1516 × 1362 pixels with the grid on. After each import the test zooms by 1.75, pans by (217, -83) CSS pixels, then moves back and forth over 30 animation callbacks. There is one warm-up and three measured passes. Captures follow all timing to avoid triggering a different canvas backend. The measured animation callbacks can include previews and do not count physical display presentations. Frame-paced timings depend on refresh rate and desktop load.

## Zoom and tile transfer

The WebKitGTK RGBA path uses a larger tile edge at high pixel counts. Rendering at the existing half-octave scale steps requires up to √2 times the visible width in raster pixels. The grid targets two tiles across the long side of a centred viewport, rounds the edge up in 64-pixel increments and caps it at 1152. A 1516 × 1362 canvas uses 1088-pixel tiles. The cache limit scales inversely with tile area. The original 512-pixel size is used for bitmap transfers and whenever the shorter board dimension occupies at most two 512-pixel tiles at the current raster scale.

The first view at a resolution sets the grid anchor on the original raster lattice. Panning and revisiting that resolution reuse the anchor. When the viewer scales older tiles during a zoom, it projects them using their own anchor. The final tile edges round to integer screen coordinates. Changing edge length can shift antialiasing on thin features even when the world geometry is identical.

For a before/after comparison, preserve the previous desktop result directory as `desktop/.build/linux/results/prezoom` before running the new corpus benchmark. The report uses its summary and links to its raw data if present.

## Mouse wheel zoom

On GTK 4.8 and newer, the shell accumulates fractional vertical wheel units over the board. It rounds cumulative movement to the nearest whole notch and resets after 300 ms of inactivity or leaving the board. One notch uses the viewer's normal wheel formula with 84 CSS pixels, the measured size of one full notch on the test Wayland desktop. GTK surface scrolling (touchpads), other controls and non-Linux builds keep their existing handlers.

Replay the recorded fractional wheel input with:

```sh
c++ -std=c++17 desktop/linux/wheel-test.cpp -o desktop/.build/linux/wheel-test
desktop/.build/linux/wheel-test
```

See [the functional parity audit](PARITY.md) for the Windows viewer comparison, native Linux results and reproduction steps.

## Folder selection

Open ODB++ folder and Compare revisions → Folder use the same helper in src/controls.js. The WebKitGTK host advertises a private accept type because WebKitFileChooserRequest has no directory flag. Only marked folder requests use the directory dialog. Revision B has a separate title and keeps its input attached while the dialog is open. Ordinary file inputs still use the default picker. Browsers and Windows keep their existing webkitdirectory behavior.

The Linux host scans a local folder off the UI thread, skipping symlinks and special files. The selection limit is 12,000 files and 400 MiB before unpacking. The host passes relative names alongside the WebKit file selection so duplicate names such as steps/pcb/layers/f.cu/features and steps/pcb/layers/b.cu/features survive the worker handoff. Keep the Linux binary and viewer HTML from the same build.

To repeat the desktop check, extract examples/ODB++/kicad-ir-thermometer.tgz into a temporary directory. Open the folder picker, cancel and verify the existing board stays open. Reopen and choose the odb folder containing matrix and steps. Expect 18 layers. In Compare revisions choose Folder, select the same odb folder and compare a matching layer. Expect no changes. Test a known change by editing a separate copy and selecting it as revision B.

## Native file drop

WebKitGTK can deliver a trusted drop as a URI list with no DOM files. The GTK drop target accepts a list of local regular files and passes those paths directly to WebKit's file chooser request for the main input. It never accepts paths supplied by page scripts. For unpacked jobs, choose **Layer actions → Open ODB++ folder**.

Run `python3 -B desktop/linux/test-drop.py` after building and downloading [the public samples](../../scripts/examples.md). This check needs GTK 4.8 or newer with PyGObject, pycairo, Xvfb, xauth, dbus-run-session, libX11 and libXtst. It launches its own X server and temporary home. A second GTK process drags 13 loose LibrePCB files into the viewer. Expect 12 layers, both Excellon files and a dismissed drop overlay. The empty bottom paste file has no artwork.
