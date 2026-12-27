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

Pause over the board in any selection mode for a small tooltip. It shows available net, pin, layer and size details without changing the selection. In **Impedance** it can show the local impedance. In **Skew** it shows whether clicking adds or removes the net.

In **Selection**, follow a net name in a component's pin list or a component reference in a net's connection list. The toolbar mode follows the link. Use the target button beside a row to zoom to that pin. Long lists have a filter. **Fit net** shows the full net across layers, and **Fit component** centres the footprint.

Component picking requires reference data. An identified feature takes priority over estimated footprint bounds. Clicking unnamed copper traces the estimated island from that point. The tracer follows plated connections and reuses resolved copper until you change the board, step or layer assignments. Continuous pours can require processing a whole layer. Press Esc or choose **Cancel** to stop a trace and discard its cache.

## Inspection tools

Open **Tools** in the inspector. Analysis uses the current board step, including hidden manufacturing layers. Snapping follows the visible layers.

- **Measurements** (`M`) lets you measure between centres or edges, constrain a dimension horizontally or vertically, or find the minimum distance between features. Hold Alt to bypass snapping. Esc cancels an unfinished measurement. Completed dimensions can be removed individually and last until you change boards or steps.
- **Components** and **Nets** let you search by reference, part number or net name. A component result zooms to its footprint. A net result opens in **Selection** at the current pan and zoom. Use **Fit net** to frame it. Use **Browse components** or **Browse nets** to return to your filtered results.
- **Trace copper islands** in Nets lists all estimated islands. **Browse nets** after an island pick also builds this list. Island numbers follow discovery order and can change when the analysis restarts. The tracer links layers at identified plated holes within their span. Missing plating data, small gaps, slots and incomplete geometry can affect the result. Inferred names come from matching net metadata at pads, drills and test points.
  - Numbered IPC-D-356 test points name copper only on the matching layer. Check inner layer numbers and the board's copper count if artwork is missing. For unnumbered bottom copper, Bareboard uses the declared copper count or estimates it from the loaded stack. Points with A00 or no access code can match multiple layers.
- **Drill table** groups holes and slots by size, type, plating and span. Isolate holes, colour by diameter or step through individual hits. **Export CSV** saves the selected group or the filtered list, with locations in mm.
- **Manufacturing checks** flag narrow traces, small holes, tight hole spacing, thin concentric rings, copper near the board edge and narrow mask webs. They also flag missing artwork and possible drill misalignment. Set limits in mm for your fabricator, or enter zero to disable a limit. Results list up to 1,000 locations per finding type. This screening cannot verify production readiness. For example, filled copper regions do not provide drawn trace widths.
- **Cross-section** takes a line between two points or a cut through a selected hole. Horizontal distances follow the cut. Vertical spacing is schematic. Layer names, reported thicknesses and drill spans depend on the source data.
- **Compare revisions** opens a separate file set or folder as B. Verify the suggested layer pairing and X/Y translation before comparing. There is no automatic rotation or mirroring. Green shows additions, red shows removals and grey shows unchanged artwork. Step through changes, switch A/B or flicker between revisions. Geometric comparison excludes text and approximates curves with a 0.002 mm target tolerance. Quick raster compares pixels at 1,800 pixels on the longer axis. Small changes may be missed. Drill moves within 1 mm are inferred from nearby unmatched hits.
- **Export image** renders visible artwork or one layer to PNG at a requested pixel width or DPI. Choose the board or current view, background, grid, scale and dimensions. Images are limited to 64 megapixels and 16,384 pixels per side. Use **Copy image** when clipboard access is available. The Linux Flatpak saves PNG and CSV exports to Downloads.

Polygon analysis runs on demand in a separate worker and can be cancelled. Curves and compound geometry are approximated for analysis. The viewer and PNG export render from the original artwork. The viewer includes Clipper and JSBN. See the [Boost license](LICENSE-Boost.txt) and [JSBN notice](LICENSE-JSBN.txt).

## Signal integrity

Press **N** and click a named pad, via or trace, or search **Tools → Nets**. The **Selection** inspector remembers your tab as you switch nets, keeping the board at the same pan and zoom. **Browse nets** returns to the same search. Press **Esc** in the search box to resume the current inspection. On the Atlas demo try `GPIO_02`.

- **Overview** highlights the net on visible layers and lists its layers and connections. Opening **Impedance** or **Skew** starts analysis on demand. Both tabs share results across all copper layers, including hidden ones.
- **Impedance** colours every supported trace on the net, including stubs, loops and disconnected draws. **Fit net** frames all branches. The impedance range includes all branches with a local reference. Hover over a trace on the board to preview a section. Click to pin its details in the sidebar. Press **Esc** to unpin.
- A single unambiguous two-endpoint route shows its length, delay and via count automatically. To measure a path, choose **Pick on board** and click the start and end pads or points along the highlighted traces. Press **Esc** to cancel. You can also expand **Endpoints** or the current endpoint names, choose **From** and **To**, then click **Trace selected path**. A **Trace end** has no matching named pin. Other branches stay coloured at reduced brightness. **Clear path** restores the full-net overview. Try `CLK_RSTB` in `examples/ODB++/allegro-pc069c.tgz`.
- **Skew** suggests groups from names such as `CLK_P1` and `CLK_N1`. Click a trace, pad or via on the board to add its net to the comparison. Click it again to remove it. Timing updates immediately and the board stays in place. Choose **Clear group** to remove all channels and start picking from scratch. The board shows earlier channels in lavender and later channels in mint against a white timing reference. Hover over a row to isolate that channel with the reference. Click a row to open that channel in **Impedance**. For bulk changes, choose **Edit group**. Click nets on the board, filter the list, choose **Add matches** to select a bus or **Show selected** to review the group. Choose **Compare** to apply up to 128 nets or press **Esc** to discard edits. For groups exceeding 8,192 centreline points, the tool skips the board preview and keeps the timing results. Spread is the maximum minus minimum estimated delay among resolved routes. Pair skew is the absolute difference within a pair. Pair-to-pair spread uses the mean delay of each pair. Check inferred names and unresolved routes before interpreting the results.

### Differential pairs

In **Impedance**, choose **Pick partner** or **Change partner**, then click a pad, via or trace on the other net. Both nets need named trace strokes. **Esc** cancels the pick. A manual choice applies in both directions for the current board step, including in **Skew**. **Reset** restores automatic detection. Picking a partner leaves any custom skew group intact.

Bareboard tries these sources in order.

1. **Board data** uses unambiguous ODB++ `.diff_pair` assignments or IPC-2581 `netPair` references.
2. **Net names** recognises conventional pairs such as `CLK_P1` and `CLK_N1`, or `D+` and `D-`.
3. **Names + routing** checks additional candidates such as `PHY_MDI0P` and `PHY_MDI0N`, or `CLKREF_P_CLOCK` and `CLKREF_N_CLOCK`. The traces must run together for at least 1 mm and at least 25% of the longer trace. Treat these suggestions as estimates of design intent.

A pair can be known even if its geometry does not support differential impedance. Try `RTIP1` and `RRING1` in `examples/ODB++/case-6.zip` to see a pair declared by the board.

### Read the impedance map

The colour scale stays fixed as you switch nets. Blue marks the lowest impedance band and red the highest. The numbers below the bar show the boundaries in ohms. Grey marks vias and unmatched runs. **Purple** marks sections without a reliable local reference. These are excluded from the range. Hover to see the reference layers above (↑) and below (↓) or a nominal estimate. If the entire net lacks a reference, the sidebar labels the range **Nominal**. The overlay keeps thin routes at least four device pixels wide for visibility.

Bareboard automatically uses the **2D field solver** to estimate local characteristic impedance. When a pair has equal-width parallel runs on the same layer within 1 mm, choose **Differential** in the impedance map. Both conductors are coloured over the matched length. Sections outside that length are grey. Gaps are rounded to 1 µm for caching. Select a paired section to see odd- and even-mode impedances and capacitive coupling. Differential impedance is twice the odd-mode value. Skew and delay continue to use isolated-trace propagation.

### Check the physical assumptions

**Impedance** highlights assumptions used by the net’s traces and vias. Expand **Model inputs** for the source of every stackup value. **Stackup → Edit stackup** shows the board from top to bottom. Each dielectric row sets the thickness and relative permittivity (Dk) between two copper layers. For an asymmetric stripline, edit the rows immediately above and below the signal layer independently. Each row combines the dielectric plies in that gap, including coverlay. The model uses one nominal stack across rigid and flexible areas. Set solder mask thickness to zero for bare copper. Settings, groups and paths stay in memory until the board, step or layer assignments change.

- The importer prefers explicit dielectric rows. Legacy [ODB++ v7](https://odbplusplus.com/wp-content/uploads/sites/2/2020/03/ODB_Format_Description_v7.pdf#page=264) jobs can carry the gap below each foil on the copper layer itself. For [metric ODB++](https://odbplusplus.com/wp-content/uploads/sites/2/2021/02/odb_spec_user.pdf#page=24), copper weight represents thickness in µm. For imperial ODB++ files, Bareboard converts copper weight to nominal thickness during import. Both use the same **Imported** label in the editor and Model inputs.
- Missing values default to 35 µm copper, Dk 4.2 and no mask. A mask with known thickness but missing Dk uses 3.5. An explicit ODB++ mask Dk of 1 is retained. Verify it if the exporter uses placeholders. Missing gaps share the remaining reported board thickness, assuming 1.6 mm overall if absent. An inconsistent stack with no remaining thickness uses 0.1 mm for each missing gap. Verify the physical stack, especially on flex and mixed-material boards.
- For example, on the Parallella carrier, check `CLK_P1`. The imported gaps on either side of layer 3 are 127 and 86.36 µm. Copper thickness and Dk remain assumptions.

Use exports with **named trace strokes**. ODB++ EDA records, IPC-2581 sets and Gerber net attributes can supply these names. Test points, pads or pours alone cannot reconstruct a centreline. Routing follows matching draw endpoints, T-junctions and plated contacts within the drill span. Unspecified spans may be assumed through. Curves are approximated. The graph skips clearance draws, filled areas and complex apertures. It cannot verify final connectivity after copper clearances or bridge series components. Loops and disconnected paths can prevent end-to-end timing. Local impedance estimates exclude junction reflections and loading.

### Model and limits

The [Rust solver](rust/field.rs) uses a graded 2D finite-volume mesh with rectangular conductors. It solves for capacitance in the dielectric stack and in vacuum and uses the [quasi-TEM capacitance relation](https://eng.libretexts.org/Bookshelves/Electrical_Engineering/Electronics/Fundamentals_of_Microwave_and_RF_Design_%28Steer%29/04%3A_Planar_Transmission_Lines/4.04%3A_Microstrip_Transmission_Lines) to estimate impedance, effective Dk and delay. Inner traces may have different gaps and dielectric constants above and below. Multiple dielectric plies within one gap use a series-equivalent Dk. Outer traces see air or a uniform mask. A mirror boundary between matched traces models odd and even excitations.

### How Bareboard chooses references

For each trace, Bareboard checks successively more distant copper above and below. It tests a strip spanning the trace (both traces for a pair) plus one local dielectric gap on each side. Projecting the copper boundaries onto the trace finds changes along a draw, including narrow slots, antipads and drill openings. The check uses the artwork and drill spans even on hidden layers. A negative plane needs a known profile.

This is a geometric screening rule. Candidates include pours at least 0.5 mm across, strokes at least 0.5 mm wide and large non-circular flashes at least 1 mm across. Ordinary pads, identified vias and copper assigned to the signal or its partner are skipped. Adjacent shapes that only cover the strip together can be missed. A qualifying shape can still be a floating island or an unrelated net. Bareboard does not verify ground connectivity or model current flowing around a split.

- Each change of reference starts a new local cross-section. The field solver treats each selected reference as solid within that section. It includes the depth of skipped foils as resin and combines the dielectric layers using a series-equivalent Dk.
- An inner trace with copper on just one side uses a covered microstrip model with dielectric extending to the opposite surface. A trace with no qualifying copper keeps a **nominal** estimate based on solid adjacent planes. Skew marks channels that include this assumption.
- Reference changes affect both impedance and delay. A local estimate near an edge or a void does not predict the 3D discontinuity, reflections or return path inductance.

The field model excludes arbitrary side pours, unrelated neighbours, bends, pad and via impedance, losses, dispersion and driver behaviour. Via delay uses foil centre distances and dielectric Dk. If WebAssembly is unavailable, the solver cannot handle a cross-section or the calculation reaches its mode limit, Bareboard uses a single-ended formula estimate for the affected sections. The formula uses centred stripline with two references and bare microstrip with one. It omits coupling. Use these estimates for layout screening and verify critical results with simulation or measurement.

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

The offline worker embeds Rust/WebAssembly for field calculations and differential pair matching. It caches up to 256 cross-sections and limits each request to 96 distinct modes. The panel shows a **Formula fallback** count. Hover over an affected section on the board to see the reason. Skew flags affected channels. Unsolved pairs have no differential estimate. Both desktop apps and the standalone viewer use the same generated [module](src/signals-wasm.js). Ordinary builds need only Node.js and the existing dependencies. If WebAssembly is disabled, the panel falls back to formulas and skips routing-based pair detection and differential impedance.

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

Run `node scripts/check-pairs.mjs` with the example files installed to check reciprocal partners and differential coverage on each initial step. It prints one JSON record per sample. Pass a path prefix such as `ODB++/` to limit the run.

Run `node scripts/bench-signals.mjs` on the demo, or pass a board and a signal name, for example `node scripts/bench-signals.mjs examples/ODB++/allegro-parallella-meta-carrier.zip CLK_P1`. It times indexing, the first route and group analysis, and the median of seven repeated checks, excluding import, worker messaging and rendering. The desktop parity harness and Windows smoke test share [the same signal controls probe](scripts/smoke-signals.js).

Run `node scripts/bench-connectivity.mjs` for median timings over three runs on synthetic two-layer pad arrays. It measures the first pick, repeat picks and total time through listing all islands in the analysis engine. It excludes file import, worker messaging and the UI.

`npm run bench` renders a synthetic IPC-2581 board with 1,000 identical pads. Pass file or directory paths to measure your own boards. Use `--loose` to skip subdirectories and archives inside a Gerber directory.

```sh
npm run bench
npm run bench -- path/to/job.tgz
npm run bench -- --loose path/to/gerbers
```

The benchmark reports the median of three renders of the fitted Top view at 1440 × 900 and 2× pixel density. It times preview and tile rendering through pixel readback, excluding import, worker messaging and browser compositing. Compare the SHA-256 digests to check the raw preview and tile pixels. The command `node scripts/bench-viewer.mjs path/to/job.tgz` exercises worker messaging and panning with stubbed Canvas calls.
