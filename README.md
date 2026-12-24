# Bareboard

Bareboard is a viewer for PCB manufacturing files. Open Gerber and Excellon files, ODB++ jobs, or IPC-2581 exports to inspect the artwork, measure features, and review the stackup and drill spans. Files are processed locally.

## Download Bareboard 1.0

| Platform | Download | Also available |
| --- | --- | --- |
| **Windows x64** | [Windows executable (.exe)](https://github.com/kesboh/bareboard/releases/download/v1.0/Bareboard.exe) | [ZIP with license notices](https://github.com/kesboh/bareboard/releases/download/v1.0/Bareboard-WebView2-win-x64.zip) |
| **Linux x86-64** | [Linux Flatpak (.flatpak)](https://github.com/kesboh/bareboard/releases/download/v1.0/Bareboard-x86_64.flatpak) | [SHA-256 checksum](https://github.com/kesboh/bareboard/releases/download/v1.0/Bareboard-x86_64.flatpak.sha256) |

[View the 1.0 release on GitHub](https://github.com/kesboh/bareboard/releases/tag/v1.0)

### Windows

Run `Bareboard.exe` directly. It includes the viewer, the WebView2 loader and the license notices. If the app needs a runtime, install the [Microsoft Edge WebView2 Runtime](https://developer.microsoft.com/microsoft-edge/webview2/).

### Linux

With Flatpak installed, download the bundle and checksum to the same directory. Open a terminal there and run the following commands.

```sh
sha256sum -c Bareboard-x86_64.flatpak.sha256
flatpak install --user ./Bareboard-x86_64.flatpak
flatpak run io.github.kesboh.Bareboard
```

The first installation may download the GNOME runtime from Flathub. See the [Flatpak guide](desktop/flatpak/README.md) for updates and file associations.

## Browser viewer

Download the checked-in [standalone viewer](dist/index.html) and open it directly in a browser. On GitHub, use **Download raw file** to save the HTML.

## Selection

Use the arrow beside the first button on the left toolbar to choose a selection mode. Clicking the main button resumes that mode after panning or measuring. The **Selection** tab shows the current item. Click empty space or press Esc to clear it while keeping the mode.

| Key | Mode | What to click |
| --- | --- | --- |
| V | Inspect feature | A pad, trace, hole or other feature to see its geometry and source information |
| N | Select net | A pad, via, trace or copper fill to highlight its net on visible layers |
| C | Select component | A pad or the space between pads to inspect a footprint |

In **Selection**, follow a net name in a component's pin list or a component reference in a net's connection list. The toolbar mode follows the link. Use the target button beside a row to zoom to that pin. Long lists have a filter. **Fit net** shows the full net across layers, and **Fit component** centres the footprint.

Component picking requires reference data. An identified feature takes priority over estimated footprint bounds. Clicking unnamed copper traces the estimated island from that point. The tracer follows plated connections and reuses resolved copper until you change the board, step or layer assignments. Continuous pours can require processing a whole layer. Press Esc or choose **Cancel** to stop a trace and discard its cache.

## Inspection tools

Open **Tools** in the inspector. Check layer assignments and import warnings first. Analysis uses the current board step, including hidden manufacturing layers. Snapping follows the visible layers.

- **Measurements** (`M`) snaps to centres, edges, corners and intersections. Choose a mode for horizontal, vertical, centre-to-edge or minimum feature distance. Hold Alt for a free point. Esc cancels a pick. Completed dimensions can be removed individually and last until you change boards or steps.
- **Components** and **Nets** let you search by reference, part number or net name. Choose a result to zoom in and open it in **Selection**. Use **Browse components** or **Browse nets** to return to your filtered results.
- **Trace copper islands** in Nets lists all estimated islands. **Browse nets** after an island pick also builds this list. Island numbers follow discovery order and can change when the analysis restarts. The tracer links layers at identified plated holes within their span. Missing plating data, small gaps, slots and incomplete geometry can affect the result. Inferred names come from matching net metadata at pads, drills and test points.
  - Numbered IPC-D-356 test points name copper only on the matching layer. Check inner layer numbers and the board's copper count if artwork is missing. For unnumbered bottom copper, Bareboard uses the declared copper count or estimates it from the loaded stack. Points with A00 or no access code can match multiple layers.
- **Drill table** groups holes and slots by size, type, plating and span. Isolate holes, colour by diameter or step through individual hits. **Export CSV** saves the selected group or the filtered list, with locations in mm.
- **Manufacturing checks** screens drawn trace widths, hole sizes and spacing, concentric rings, copper edge margins and mask webs. It also flags missing artwork and possible drill misalignment. Set limits in mm for your fabricator, or enter zero to disable a limit. Results list up to 1,000 locations per finding type. This screening cannot verify production readiness. For example, filled copper regions do not provide drawn trace widths.
- **Cross-section** takes a line between two points or a cut through a selected hole. Horizontal distances follow the cut. Vertical spacing is schematic. Layer names, reported thicknesses and drill spans depend on the source data.
- **Compare revisions** opens a separate file set or folder as B. Verify the suggested layer pairing and X/Y translation before comparing. There is no automatic rotation or mirroring. Green shows additions, red shows removals and grey shows unchanged artwork. Step through changes, switch A/B or flicker between revisions. Geometric comparison excludes text and approximates curves with a 0.002 mm target tolerance. Quick raster compares pixels at 1,800 pixels on the longer axis. Small changes may be missed. Drill moves within 1 mm are inferred from nearby unmatched hits.
- **Export image** renders visible artwork or one layer to PNG at a requested pixel width or DPI. Choose the board or current view, background, grid, scale and dimensions. Images are limited to 64 megapixels and 16,384 pixels per side. Clipboard copying depends on browser permissions.

Polygon analysis runs on demand in a separate worker and can be cancelled. Curves and compound geometry are approximated for analysis. The viewer and PNG export render from the original artwork. The offline bundle includes [Clipper](LICENSE-Boost.txt) and its [JSBN notice](LICENSE-JSBN.txt).

## Build from source

On pushes to `main` and `linux-dev`, [GitHub Actions](https://github.com/kesboh/bareboard/actions/workflows/ci.yml) builds both desktop packages after the tests pass. Each package is available as a separate workflow artifact.

### Standalone viewer

To rebuild after changing the source, use Node.js 20 or newer and run the following commands.

```sh
npm ci
npm run build
```

Open the rebuilt `dist/index.html` in a browser, or run `npm start` to serve it on `http://127.0.0.1:4173`.

### Windows build

To build locally, use Node.js 20 or newer and Visual Studio 2022 or newer with the Desktop development with C++ workload and Windows SDK. Build Tools also works. Run the script in an x64 developer PowerShell or let it locate Visual Studio.

```powershell
npm ci
.\desktop\build.ps1
```

The first build downloads and verifies the pinned WebView2 SDK in `desktop/.build`. The build regenerates `dist/index.html`, links the WebView2 loader and C++ runtime statically, and writes the EXE and ZIP to `desktop/dist`.

With Node.js 22 or newer, run `node scripts/smoke-desktop.mjs` to test the EXE alone in a fresh directory with a temporary WebView2 profile. It checks the embedded viewer, imports a Gerber file and tests zoom. Pass an ODB++ archive path as an optional argument to check that import as well.

### Linux build

Build with a C++17 compiler, pkg-config and WebKitGTK 6.0 development files. Run `desktop/linux/build.sh` and launch `desktop/.build/linux/bareboard`. Keep the generated HTML beside the executable. See [Linux development and testing](desktop/linux/README.md) for rendering options, sample boards and parity checks.

For a distributable bundle, follow the [Flatpak build instructions](desktop/flatpak/README.md#build-the-release-files-locally).

## Tests and benchmarks

Run `npm ci` once to install the polygon library and test-only Canvas implementation, then `npm test` to build and test the viewer. Commit the regenerated `dist/index.html` with source changes that affect the build. CI rebuilds it and checks that it matches the committed file.

Run `node scripts/bench-connectivity.mjs` for median timings over three runs on synthetic two-layer pad arrays. It measures the first pick, repeat picks and total time through listing all islands in the analysis engine. It excludes file import, worker messaging and the UI.

`npm run bench` renders a synthetic IPC-2581 board with 1,000 identical pads. Pass file or directory paths to measure your own boards. Use `--loose` to skip subdirectories and archives inside a Gerber directory.

```sh
npm run bench
npm run bench -- path/to/job.tgz
npm run bench -- --loose path/to/gerbers
```

The benchmark reports the median of three renders of the fitted Top view at 1440 × 900 and 2× pixel density. It times preview and tile rendering through pixel readback, excluding import, worker messaging and browser compositing. Compare the SHA-256 digests to check the raw preview and tile pixels. The existing `node scripts/bench-viewer.mjs path/to/job.tgz` exercises worker messaging and panning with stubbed Canvas calls.
