# Bareboard

Bareboard is an offline PCB manufacturing file viewer for **Windows and Linux**. Inspect Gerber and Excellon layers, ODB++ jobs and IPC-2581 exports. Measure features, trace copper connections and compare board revisions. Your files stay on your device.

You can also [open the standalone HTML viewer](#use-bareboard-in-a-browser) in a browser without installing the desktop app.

**1.1 development build** · Open the [standalone viewer](dist/index.html) from this branch or rebuild the desktop app to try [Signal integrity](#signal-integrity). The packaged downloads below are the 1.0 release.

## Download Bareboard 1.0

| Platform | Download | Also available |
| --- | --- | --- |
| **Windows x64** | [Download EXE](https://github.com/kesboh/bareboard/releases/download/v1.0/Bareboard.exe) | [ZIP with license notices](https://github.com/kesboh/bareboard/releases/download/v1.0/Bareboard-WebView2-win-x64.zip) |
| **Linux x86-64** | [Download Flatpak](https://github.com/kesboh/bareboard/releases/download/v1.0/Bareboard-x86_64.flatpak) | [SHA-256 checksum](https://github.com/kesboh/bareboard/releases/download/v1.0/Bareboard-x86_64.flatpak.sha256) |

[View the 1.0 release on GitHub](https://github.com/kesboh/bareboard/releases/tag/v1.0)

### Windows

Run `Bareboard.exe` directly. If you downloaded the ZIP, extract it first. Both downloads contain the same executable. The ZIP also includes a separate copy of the license notices.

Bareboard uses the [Microsoft Edge WebView2 Runtime](https://developer.microsoft.com/microsoft-edge/webview2/). Install it if Bareboard reports that it’s missing.

### Linux

Install Flatpak through your distribution, then download the bundle and checksum to the same directory. In that directory, verify the download, install Bareboard and launch it.

```sh
sha256sum -c Bareboard-x86_64.flatpak.sha256
flatpak install --user ./Bareboard-x86_64.flatpak
flatpak run io.github.kesboh.Bareboard
```

The first installation may download the GNOME runtime from Flathub. See the [Flatpak guide](desktop/flatpak/README.md) for updates and file associations.

## Use Bareboard in a browser

Open [the standalone HTML file for 1.0](https://github.com/kesboh/bareboard/blob/v1.0/dist/index.html) on GitHub, choose **Download raw file**, then open the saved `index.html` in your browser. It works offline.

## Open a board

Bareboard starts with the Atlas Controller demo. Choose **Open files** (`Ctrl+O`) to load your own board.

| Format | What to open |
| --- | --- |
| Gerber and Excellon | Select all artwork and drill files together, or open the fabrication ZIP. Include the IPC-D-356 netlist if available. |
| ODB++ | Open a ZIP, TGZ or TAR archive. For an unpacked job, choose **Layer actions → Open ODB++ folder** and select the folder containing `matrix` and `steps`. |
| IPC-2581 | Open the XML file or a ZIP containing it. |

Review any import warnings and check layer assignments in **Layer stack**. Scroll to zoom, drag to pan and press `F` to fit the board.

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

Open **Tools** in the inspector. Analysis uses the current board step, including hidden manufacturing layers. Snapping follows the visible layers.

- **Measurements** (`M`) lets you measure between centres or edges, constrain a dimension horizontally or vertically, or find the minimum distance between features. Hold Alt to bypass snapping. Esc cancels an unfinished measurement. Completed dimensions can be removed individually and last until you change boards or steps.
- **Components** and **Nets** let you search by reference, part number or net name. Choose a result to zoom in and open it in **Selection**. Use **Browse components** or **Browse nets** to return to your filtered results.
- **Trace copper islands** in Nets lists all estimated islands. **Browse nets** after an island pick also builds this list. Island numbers follow discovery order and can change when the analysis restarts. The tracer links layers at identified plated holes within their span. Missing plating data, small gaps, slots and incomplete geometry can affect the result. Inferred names come from matching net metadata at pads, drills and test points.
  - Numbered IPC-D-356 test points name copper only on the matching layer. Check inner layer numbers and the board's copper count if artwork is missing. For unnumbered bottom copper, Bareboard uses the declared copper count or estimates it from the loaded stack. Points with A00 or no access code can match multiple layers.
- **Drill table** groups holes and slots by size, type, plating and span. Isolate holes, colour by diameter or step through individual hits. **Export CSV** saves the selected group or the filtered list, with locations in mm.
- **Manufacturing checks** flag narrow traces, small holes, tight hole spacing, thin concentric rings, copper near the board edge and narrow mask webs. They also flag missing artwork and possible drill misalignment. Set limits in mm for your fabricator, or enter zero to disable a limit. Results list up to 1,000 locations per finding type. This screening cannot verify production readiness. For example, filled copper regions do not provide drawn trace widths.
- **Cross-section** takes a line between two points or a cut through a selected hole. Horizontal distances follow the cut. Vertical spacing is schematic. Layer names, reported thicknesses and drill spans depend on the source data.
- **Compare revisions** opens a separate file set or folder as B. Verify the suggested layer pairing and X/Y translation before comparing. There is no automatic rotation or mirroring. Green shows additions, red shows removals and grey shows unchanged artwork. Step through changes, switch A/B or flicker between revisions. Geometric comparison excludes text and approximates curves with a 0.002 mm target tolerance. Quick raster compares pixels at 1,800 pixels on the longer axis. Small changes may be missed. Drill moves within 1 mm are inferred from nearby unmatched hits.
- **Export image** renders visible artwork or one layer to PNG at a requested pixel width or DPI. Choose the board or current view, background, grid, scale and dimensions. Images are limited to 64 megapixels and 16,384 pixels per side. Use **Copy image** when clipboard access is available. The Linux Flatpak saves PNG and CSV exports to Downloads.

Polygon analysis runs on demand in a separate worker and can be cancelled. Curves and compound geometry are approximated for analysis. The viewer and PNG export render from the original artwork. The viewer includes Clipper and JSBN. See the [Boost license](LICENSE-Boost.txt) and [JSBN notice](LICENSE-JSBN.txt).

## Signal integrity

Choose **Tools → Signal integrity** or **Analyse signal · impedance map** from a selected net. Click a pad, via or trace to inspect a net without changing pan or zoom. Use **Browse nets** to search the same list as the net picker and fit a result. **Back to net** and the **Selection** tab both reopen the current net and its connections at the current zoom. Hold **Alt** while clicking the board for ordinary selection. On the Atlas demo try `GPIO_02`. Results use all copper layers, including hidden ones. The tool keeps its index in a cancellable worker while the panel is open.

- **Route** colours every supported trace on the net, including stubs, loops and disconnected draws. **Fit net** frames all branches. The range, tolerance summary and **Show worst** always cover the entire net. Hover over the board or profile to preview a section. Click to pin its details in the sidebar. Clicking the profile also zooms to the section. Press **Esc** to unpin.
- A single unambiguous two-endpoint route shows its length, delay and distance profile automatically. For a branched net, expand **Choose endpoints for delay and profile**, choose **From** and **To**, then click **Trace selected path**. A coordinate labelled **Trace end** has no matching named pin. The profile follows the selected path. Other branches stay coloured at reduced brightness. The profile arrows step along the path. **Clear path** restores the full-net overview. Try `CLK_RSTB` in `examples/ODB++/allegro-pc069c.tgz`.
- **Skew** suggests groups from names such as `CLK_P1` and `CLK_N1`. Use **Edit group** to compare up to 128 paths. Filter the list and choose **Add matches** to select a bus. The board shows earlier channels in lavender and later channels in mint against a white timing reference. Hover over a row to isolate that channel with the reference. Click to open its route. For groups exceeding 8,192 centreline points, the tool skips the board preview and keeps the timing results. Spread is the maximum minus minimum estimated delay among resolved routes. Pair skew is the absolute difference within an inferred pair. Pair-to-pair spread uses the mean delay of each pair. Check inferred names and unresolved routes before interpreting the results.
- **Risks** lists the longest individual near-parallel overlap per named neighbour on the same layer, within 5° and the chosen edge clearance. Hover over a finding to highlight the overlap in orange and the neighbour in lavender. Click to zoom in. A nearby pair mate may be intentional. Switch to **Ref. gaps** to see missing copper in centreline samples on adjacent layers, normally spaced at most 0.1 mm apart, up to 4,096 samples per section. Narrow gaps can be missed. Copper coverage alone cannot verify a continuous ground return.

### Read the impedance map

The route and profile share one colour scale. Expand **Target** to change the target impedance and tolerance. Green falls within tolerance, cyan and blue are below, and amber and red are above. Blue and red start beyond twice the tolerance. Grey marks unsupported sections such as vias. The default targets are 50 Ω single-ended and 100 Ω differential, both ±10%. These are display settings, independent of the board data. The overlay keeps thin routes at least four device pixels wide for visibility. The shaded band shows the target tolerance. The length outside tolerance counts only measured spans, excluding vias and unmatched portions in differential mode. **Show worst** jumps to the section furthest outside the target band.

Bareboard automatically uses the **2D field solver** to estimate local characteristic impedance. When an inferred pair has equal-width parallel runs on the same layer within 1 mm, choose **Differential** in the impedance map. Both conductors are coloured over the matched length. Sections outside that length are grey. Gaps are rounded to 1 µm for caching. Select a paired section to see odd- and even-mode impedances and capacitive coupling. Differential impedance is twice the odd-mode value. Skew and delay continue to use isolated-trace propagation.

### Check the physical assumptions

Route highlights assumptions used by the net’s traces and vias. Expand **Model inputs** for the source of every stackup value. **Stackup → Edit stackup** shows the board from top to bottom. Each dielectric row sets the thickness and relative permittivity (Dk) between two copper layers. For an asymmetric stripline, edit the rows immediately above and below the signal layer independently. Each row combines the dielectric plies in that gap, including coverlay. The model uses one nominal stack across rigid and flexible areas. Set solder mask thickness to zero for bare copper. Settings, groups and paths stay in memory until the board, step or layer assignments change.

- The importer prefers explicit dielectric rows. Legacy [ODB++ v7](https://odbplusplus.com/wp-content/uploads/sites/2/2020/03/ODB_Format_Description_v7.pdf#page=264) jobs can carry the gap below each foil on the copper layer itself. For [metric ODB++](https://odbplusplus.com/wp-content/uploads/sites/2/2021/02/odb_spec_user.pdf#page=24), copper weight represents thickness in µm. For imperial ODB++ files, Bareboard converts copper weight to nominal thickness during import. The stackup and cross-section mark these values with ≈ and the editor labels them **Converted**.
- Missing values default to 35 µm copper, Dk 4.2 and no mask. A mask with known thickness but missing Dk uses 3.5. An explicit ODB++ mask Dk of 1 is retained. Verify it if the exporter uses placeholders. Missing gaps share the remaining reported board thickness, assuming 1.6 mm overall if absent. An inconsistent stack with no remaining thickness uses 0.1 mm for each missing gap. Verify the physical stack, especially on flex and mixed-material boards.
- For example, on the Parallella carrier, check `CLK_P1`. The imported gaps on either side of layer 3 are 127 and 86.36 µm. Copper thickness and Dk remain assumptions.

Use exports with **named trace strokes**. ODB++ EDA records, IPC-2581 sets and Gerber net attributes can supply these names. Test points, pads or pours alone cannot reconstruct a centreline. Routing follows matching draw endpoints, T-junctions and plated contacts within the drill span. Unspecified spans may be assumed through. Curves are approximated. The graph skips clearance draws, filled areas and complex apertures. It cannot verify final connectivity after copper clearances or bridge series components. Loops and disconnected paths can prevent end-to-end timing. Local impedance estimates exclude junction reflections and loading.

### Model and limits

The [Rust solver](rust/field.rs) uses a graded 2D finite-volume mesh with rectangular conductors. It solves for capacitance in the dielectric stack and in vacuum and uses the [quasi-TEM capacitance relation](https://eng.libretexts.org/Bookshelves/Electrical_Engineering/Electronics/Fundamentals_of_Microwave_and_RF_Design_%28Steer%29/04%3A_Planar_Transmission_Lines/4.04%3A_Microstrip_Transmission_Lines) to estimate impedance, effective Dk and delay. Inner traces may have different gaps and dielectric constants above and below. Multiple dielectric plies within one gap use a series-equivalent Dk. Outer traces see air or a uniform mask. A mirror boundary between matched traces models odd and even excitations.

Impedance estimates assume solid adjacent reference planes. Sampled gaps are reported separately. The field model excludes arbitrary side pours, unrelated neighbours, bends, pad and via impedance, losses, dispersion and driver behaviour. Via delay uses foil centre distances and dielectric Dk. If WebAssembly is unavailable, the solver cannot handle a cross-section or the calculation reaches its mode limit, Bareboard uses a single-ended formula estimate for the affected sections. These estimates assume centred stripline on inner layers and omit solder mask and coupling. Use these estimates for layout screening and verify critical results with simulation or measurement.

[Field tests](tests/field.test.js) compare five thin homogeneous striplines against the [analytical stripline benchmark](https://www.sonnetsoftware.com/support/downloads/publications/transnov94_striplinestandard.pdf). The 2% test threshold is specific to those geometries.

## Build from source

On pushes to `main` and `linux-dev`, [GitHub Actions](https://github.com/kesboh/bareboard/actions/workflows/ci.yml) builds both desktop packages after the tests pass. Each package is available as a separate workflow artifact.

### Standalone viewer

The repository includes a [prebuilt HTML viewer](dist/index.html). After changing viewer sources, rebuild it from the repository root with Node.js 20 or newer.

```sh
npm ci
npm run build
```

Open the rebuilt `dist/index.html` in a browser, or run `npm start` to serve it on `http://127.0.0.1:4173`.

### Signal screening kernel

The offline worker embeds Rust/WebAssembly for field calculations and parallel-run screening. It caches up to 256 cross-sections and limits each request to 96 distinct modes. The panel shows a **Formula fallback** count and the reason on each affected route section. An amber line marks those spans above the single-ended profile. Skew flags affected channels. Unsolved pairs have no differential estimate. Both desktop apps and the standalone viewer use the same generated [module](src/signals-wasm.js). Ordinary builds need only Node.js and the existing dependencies. If WebAssembly is disabled, the panel falls back to formulas and skips parallel screening.

After changing [rust/signals.rs](rust/signals.rs) or [rust/field.rs](rust/field.rs), regenerate the module from the repository root. The checked-in version was built with Rust 1.90.0. Commit the generated module and rebuilt HTML together.

```sh
rustup target add wasm32-unknown-unknown
npm run build:signals
npm test
```

### Windows build

To build locally, use Node.js 20 or newer and Visual Studio 2022 or newer with the Desktop development with C++ workload and Windows SDK. Build Tools also works. Run the script in an x64 developer PowerShell or let it locate Visual Studio.

```powershell
npm ci
.\desktop\build.ps1
```

The first build downloads and verifies the pinned WebView2 SDK in `desktop/.build`. The build regenerates `dist/index.html`, links the WebView2 loader and C++ runtime statically, and writes the EXE and ZIP to `desktop/dist`.

With Node.js 22 or newer, run `node scripts/smoke-desktop.mjs` to test the EXE alone in a fresh directory with a temporary WebView2 profile. It checks the embedded viewer, imports a Gerber file and tests zoom. Pass an ODB++ archive path as an optional argument to check that import as well.

### Linux build

For a native build, install a C++17 compiler, pkg-config and the WebKitGTK 6.0 development files. The build script copies `dist/index.html` beside the executable. Rebuild the HTML first if you changed the viewer.

```sh
desktop/linux/build.sh
desktop/.build/linux/bareboard
```

Keep the executable and `index.html` together. See [Linux build and testing](desktop/linux/README.md) for rendering options, sample boards and parity checks.

For a distributable bundle, follow the [Flatpak build instructions](desktop/flatpak/README.md#build-the-release-files-locally).

## Tests and benchmarks

Run `npm ci` once to install the polygon library and test-only Canvas implementation, then `npm test` to build and test the viewer. Commit the regenerated `dist/index.html` with source changes that affect the build. CI rebuilds it and checks that it matches the committed file.

Run `node scripts/bench-signals.mjs` on the demo, or pass a board and a signal name, for example `node scripts/bench-signals.mjs examples/ODB++/allegro-parallella-meta-carrier.zip CLK_P1`. It times indexing, the first route and group analysis, and the median of seven repeated checks, excluding import, worker messaging and rendering. The desktop parity harness and Windows smoke test share [the same signal controls probe](scripts/smoke-signals.js).

Run `node scripts/bench-connectivity.mjs` for median timings over three runs on synthetic two-layer pad arrays. It measures the first pick, repeat picks and total time through listing all islands in the analysis engine. It excludes file import, worker messaging and the UI.

`npm run bench` renders a synthetic IPC-2581 board with 1,000 identical pads. Pass file or directory paths to measure your own boards. Use `--loose` to skip subdirectories and archives inside a Gerber directory.

```sh
npm run bench
npm run bench -- path/to/job.tgz
npm run bench -- --loose path/to/gerbers
```

The benchmark reports the median of three renders of the fitted Top view at 1440 × 900 and 2× pixel density. It times preview and tile rendering through pixel readback, excluding import, worker messaging and browser compositing. Compare the SHA-256 digests to check the raw preview and tile pixels. The command `node scripts/bench-viewer.mjs path/to/job.tgz` exercises worker messaging and panning with stubbed Canvas calls.
