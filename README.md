# Bareboard

Bareboard is an offline PCB manufacturing file viewer for **Windows and Linux**. Inspect Gerber and Excellon layers, ODB++ jobs and IPC-2581 exports. Measure features, trace copper connections and compare board revisions. Your files stay on your device.

You can also [open the standalone HTML viewer](#use-bareboard-in-a-browser) in a browser without installing the desktop app.

**New in 1.1.1** · Review layer assignments and drill alignment after import, inspect manufacturing measurements, switch to mils and compare entire board revisions. See the [changelog](CHANGELOG.md) for details.

## Download the latest desktop release

| Platform | Download | Also available |
| --- | --- | --- |
| **Windows x64** | [Download EXE](https://github.com/kesboh/bareboard/releases/latest/download/Bareboard.exe) | [ZIP with license notices](https://github.com/kesboh/bareboard/releases/latest/download/Bareboard-WebView2-win-x64.zip) |
| **Linux x86-64** | [Download Flatpak](https://github.com/kesboh/bareboard/releases/latest/download/Bareboard-x86_64.flatpak) | [SHA-256 checksum](https://github.com/kesboh/bareboard/releases/latest/download/Bareboard-x86_64.flatpak.sha256) |

[View the latest release on GitHub](https://github.com/kesboh/bareboard/releases/latest)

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

Open [the standalone HTML file](dist/index.html) on GitHub, choose **Download raw file**, then open the saved `index.html` in your browser. It works offline.

## Open a board

Bareboard starts with the Atlas Controller demo. Choose **Open files** (`Ctrl+O`) to load your own board.

| Format | What to open |
| --- | --- |
| Gerber and Excellon | Select all artwork and drill files together, or open the fabrication ZIP. Include the IPC-D-356 netlist if available. |
| ODB++ | Open a ZIP, TGZ or TAR archive. For an unpacked job, choose **Layer actions → Open ODB++ folder** and select the folder containing `matrix` and `steps`. |
| IPC-2581 | Open the XML file or a ZIP containing it. |

Scroll to zoom, drag to pan and press `F` to fit the board.

### Review an import

Choose **Board → Review import** to see the available artwork, import messages and layer assignments. Select a layer to correct its role, side or copper number. Bareboard can infer copper order from a consecutive sequence of filenames such as `L1.gbr` through `L8.gbr`. Verify the first and last layers and the inferred A/B sides before relying on them.

For Excellon files, the review counts round drill centres within 0.005 mm of a flashed copper pad centre on a reachable layer. Known non-plated holes are excluded. A low count can also mean that pads were drawn with other primitives. Inspect the drill overlay before changing coordinates.

Expand an Excellon filename to override units, coordinate digits or zero suppression for that file. For example, `2:4` means two integer and four fractional digits. Use **Reimport drills** to reopen the original files locally. This keeps manual layer assignments and resets measurements, view and electrical settings. Clear the digits and select **Automatic** for both menus to return to the file defaults.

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

Use **mm**, **in** or **mil** in the status bar to switch the coordinate display, grid, scale bar, dimensions, manufacturing measurements, drill table, cross-section distances and revision offsets. One mil is 0.001 inch (0.0254 mm). Switching units preserves stored positions and results. Drill CSV files use millimetres. Stackup editing and electrical analysis retain their labelled engineering units.

- **Measurements** (`M`) lets you measure between centres or edges, constrain a dimension horizontally or vertically, or find the minimum distance between features. Hold Alt to bypass snapping. Esc cancels an unfinished measurement. Completed dimensions can be removed individually and last until you change boards or steps.
- **Components** and **Nets** let you search by reference, part number or net name. A component result zooms to its footprint. A net result opens in **Selection** at the current pan and zoom. Use **Fit net** to frame it. Use **Browse components** or **Browse nets** to return to your filtered results.
- **Trace copper islands** in Nets lists all estimated islands. **Browse nets** after an island pick also builds this list. Island numbers follow discovery order and can change when the analysis restarts. The tracer links layers at identified plated holes within their span. Missing plating data, small gaps, slots and incomplete geometry can affect the result. Inferred names come from matching net metadata at pads, drills and test points.
  - Numbered IPC-D-356 test points name copper only on the matching layer. Check inner layer numbers and the board's copper count if artwork is missing. For unnumbered bottom copper, Bareboard uses the declared copper count or estimates it from the loaded stack. Points with A00 or no access code can match multiple layers.
- **Drill table** groups holes and slots by size, type, plating and span. Isolate holes, colour by diameter or step through individual hits. **Export CSV** saves the selected group or the filtered list, with locations in mm.
- Open **Manufacturing measurements** to measure the board automatically. Choose **Board minima**, **All layer minima** or a single dimension. Select a result to isolate its layers and zoom to one location where that minimum occurs. **Restore layers** or leaving the panel restores visibility.
  - Drawn trace width comes from positive strokes. Filled regions contribute to gaps and edge distances, but have no drawn trace width. Copper gaps and mask webs are measured between separate areas of copper or separate mask openings on the same layer. This excludes gaps within one continuous shape and does not determine electrical connectivity.
  - Hole diameter and slot width use the finished dimension when available, followed by nominal and tool sizes. Hole spacing is edge to edge and includes slots. Pad ring measures the remaining radial distance from a round drill wall to the nearest edge of its associated circular or rectangular pad flash. A negative value means the hole extends past that edge. Hole-to-copper distance covers round holes centred outside copper and includes non-plated holes overlapping copper at zero.
  - Edge distances require a closed outline. Curves use polygon approximations with a 0.002 mm target tolerance. Inspect very small gaps in the original artwork. Partial results can change as additional layers finish.
- **Cross-section** takes a line between two points or a cut through a selected hole. Horizontal distances follow the cut. Vertical spacing is schematic. Layer names, reported thicknesses and drill spans depend on the source data.
- **Compare revisions** opens a separate file set or folder as revision B. Select the B step and choose **Compare board** to compare the current step with B, including hidden artwork. The summary separates changed, added, removed, unchanged and unavailable layers. Select a row to inspect its overlay, flicker between revisions or step through individual differences. **Board summary** returns to the results without running the full comparison again.
  - Verify the alignment before interpreting differences. Auto alignment looks for a matching drill pattern at quarter turns and keeps the original orientation if the evidence is ambiguous. It falls back to profile corners or artwork bounds for translation. Choose **B rotation** to force a counterclockwise quarter turn, then adjust X and Y in the selected display unit.
  - Expand **Layer matches** to review or correct pairings, restore automatic matches, or use **Compare layer**. Reassigning a B layer leaves its former partner unmatched. A unique layer name can match even if its classification changed.
  - **Geometric** compares vector regions with a 0.002 mm curve tolerance and excludes text. **Quick raster** compares rendered coverage at 1,800 pixels on the longer axis. Its cells can miss fine differences. Colour and visibility settings do not affect the comparison.
  - The comparison also reports changes in drill plating, size and layer span. Moves are inferred from nearby hits within 1 mm. When both revisions supply records, review component placement and part changes, pin net assignments and stackup properties. Pin comparisons use imported net names and cannot establish physical connectivity. Stackup rows are compared in order.
- **Export image** renders visible artwork or one layer to PNG at a requested pixel width or DPI. Choose the board or current view, background, grid, scale and dimensions. Images are limited to 64 megapixels and 16,384 pixels per side. Use **Copy image** when clipboard access is available. The Linux Flatpak saves PNG and CSV exports to Downloads.

Polygon analysis runs on demand in background workers and can be cancelled. Manufacturing measurements distribute larger jobs across up to four workers, depending on the artwork and available CPU cores. Workers use embedded WebAssembly for stroke expansion, polygon clipping and distance searches on large layers. They fall back to JavaScript if needed. Each layer shares one spatial index across gap, outline and drill queries. Curves and compound geometry are approximated for analysis. The viewer and PNG export render from the original artwork. The viewer includes Clipper and JSBN. See the [Boost license](LICENSE-Boost.txt) and [JSBN notice](LICENSE-JSBN.txt).

## Signal integrity

Press **N** and click a named pad, via or trace, or search **Tools → Nets**. The **Selection** inspector remembers your tab as you switch nets, keeping the board at the same pan and zoom. **Browse nets** returns to the same search. Press **Esc** in the search box to resume the current inspection. On the Atlas demo try `GPIO_02`.

- **Overview** highlights the net on visible layers and lists its layers and connections. Opening **Impedance** or **Skew** starts analysis on demand. Both tabs share results across all copper layers, including hidden ones.
- **Impedance** colours every supported trace on the net, including stubs, loops and disconnected draws. **Fit net** frames all branches. The impedance range includes all branches with a local reference. Hover over a trace on the board to preview a section. Click to pin its details in the sidebar. Press **Esc** to unpin.
- A single unambiguous two-endpoint route shows its length, delay and via count automatically. To measure a path, choose **Pick on board** and click the start and end pads or points along the highlighted traces. Press **Esc** to cancel. You can also expand **Endpoints** or the current endpoint names, choose **From** and **To**, then click **Trace selected path**. A **Trace end** has no matching named pin. Other branches stay coloured at reduced brightness. **Clear path** restores the full-net overview. Try `CLK_RSTB` in `examples/ODB++/allegro-pc069c.tgz`.
- **Skew** suggests groups from names such as `CLK_P1` and `CLK_N1`. Click a trace, pad or via on the board to add its net to the comparison. Click it again to remove it. Timing updates immediately and the board stays in place. Choose **Clear group** to remove all channels and start picking from scratch. The board shows earlier channels in lavender and later channels in mint against a white timing reference. Hover over a row to isolate that channel with the reference. Click a row to open that channel in **Impedance**. For bulk changes, choose **Edit group**. Click nets on the board, filter the list, choose **Add matches** to select a bus or **Show selected** to review the group. Choose **Compare** to apply up to 128 nets or press **Esc** to discard edits. For groups exceeding 8,192 centreline points, the tool skips the board preview and keeps the timing results. Spread is the maximum minus minimum estimated delay among resolved routes. Pair skew is the absolute difference within a pair. Pair-to-pair spread uses the mean delay of each pair. Check inferred names and unresolved routes before interpreting the results.
- **Power** models [DC power distribution](#dc-power-integrity) across connected copper. Try `+5V` on the Atlas demo.

### Differential pairs

In **Impedance**, choose **Pick partner** or **Change partner**, then click a pad, via or trace on the other net. Both nets need named trace strokes. **Esc** cancels the pick. A manual choice applies in both directions for the current board step, including in **Skew**. **Reset** restores automatic detection. Picking a partner leaves any custom skew group intact.

Bareboard tries these sources in order.

1. **Board data** uses unambiguous ODB++ `.diff_pair` assignments or IPC-2581 `netPair` references.
2. **Net names** recognises conventional pairs such as `CLK_P1` and `CLK_N1`, or `D+` and `D-`.
3. **Names + routing** checks additional candidates such as `PHY_MDI0P` and `PHY_MDI0N`, or `CLKREF_P_CLOCK` and `CLKREF_N_CLOCK`. The traces must run together for at least 1 mm and at least 25% of the longer trace. Treat these suggestions as estimates of design intent.

A pair can be known even if its geometry does not support differential impedance. Try `RTIP1` and `RRING1` in `examples/ODB++/case-6.zip` to see a pair declared by the board.

### Read the impedance map

The colour scale stays fixed as you switch nets. Blue marks the lowest impedance band and red the highest. The numbers below the bar show the boundaries in ohms. Hover to see the reference layers above (↑) and below (↓). Select a section to inspect its model. The overlay keeps thin routes at least four device pixels wide for visibility.

Choose **Differential** to see both conductors. Bareboard looks for mutually nearest, parallel runs on the same layer, including unequal widths and weakly coupled runs beyond 1 mm. The legend shows lengths along the selected net. A section can carry both dashes and dots.

| Mark | Meaning |
| --- | --- |
| Dark dashes | **Partial reference**. Copper covers the footprint but a clearance or plane edge enters the outer margin. The estimate assumes a solid plane and stays in the range. |
| White dots | **Uncoupled estimate**. When the edge gap reaches five times the nearest reference distance on both legs, Bareboard adds their isolated impedances. This is a screening approximation. |
| Grey | **Unsupported geometry**. Vias, nonparallel fan-outs, ambiguous matches and unmatched portions of bends have no local differential value. |
| Purple | **No reliable reference**. The nominal estimate is excluded from the range. If all calculated sections lack a reference, the range is labelled **Nominal**. |

Try `F_SFP_N` in `examples/ODB++/allegro-pc069c.tgz`. The dashes near J4 mark clearances in the P3V3 plane. The dots near IC4 mark widely spaced runs. Skew and delay continue to use isolated-trace propagation.

### Check the physical assumptions

**Impedance** highlights assumptions used by the net’s traces and vias. Expand **Model inputs** for the source of every stackup value. **Stackup → Edit stackup** shows the board from top to bottom. Each dielectric row sets the thickness and relative permittivity (Dk) between two copper layers. For an asymmetric stripline, edit the rows immediately above and below the signal layer independently. Each row combines the dielectric plies in that gap, including coverlay. The model uses one nominal stack across rigid and flexible areas. Set solder mask thickness to zero for bare copper. Settings, groups and paths stay in memory until the board, step or layer assignments change.

- The importer prefers explicit dielectric rows. Legacy [ODB++ v7](https://odbplusplus.com/wp-content/uploads/sites/2/2020/03/ODB_Format_Description_v7.pdf#page=264) jobs can carry the gap below each foil on the copper layer itself. For [metric ODB++](https://odbplusplus.com/wp-content/uploads/sites/2/2021/02/odb_spec_user.pdf#page=24), copper weight represents thickness in µm. For imperial ODB++ files, Bareboard converts copper weight to nominal thickness during import. Both use the same **Imported** label in the editor and Model inputs.
- Missing values default to 35 µm copper, Dk 4.2 and no mask. A mask with known thickness but missing Dk uses 3.5. An explicit ODB++ mask Dk of 1 is retained. Verify it if the exporter uses placeholders. Missing gaps share the remaining reported board thickness, assuming 1.6 mm overall if absent. An inconsistent stack with no remaining thickness uses 0.1 mm for each missing gap. Verify the physical stack, especially on flex and mixed-material boards.
- For example, on the Parallella carrier, check `CLK_P1`. The imported gaps on either side of layer 3 are 127 and 86.36 µm. Copper thickness and Dk remain assumptions.

Use exports with **named trace strokes**. ODB++ EDA records, IPC-2581 sets and Gerber net attributes can supply these names. Test points, pads or pours alone cannot reconstruct a centreline. Routing follows matching draw endpoints, T-junctions and plated contacts within the drill span. Unspecified spans may be assumed through. Curves are approximated. The graph skips clearance draws, filled areas and complex apertures. It cannot verify final connectivity after copper clearances or bridge series components. Loops and disconnected paths can prevent end-to-end timing. Local impedance estimates exclude junction reflections and loading.

### Model and limits

The [Rust solver](rust/field.rs) uses a graded 2D finite-volume mesh with rectangular conductors. It solves for capacitance in the dielectric stack and in vacuum and uses the [quasi-TEM capacitance relation](https://eng.libretexts.org/Bookshelves/Electrical_Engineering/Electronics/Fundamentals_of_Microwave_and_RF_Design_%28Steer%29/04%3A_Planar_Transmission_Lines/4.04%3A_Microstrip_Transmission_Lines) to estimate impedance, effective Dk and delay. Inner traces may have different gaps and dielectric constants above and below. Multiple dielectric plies within one gap use a series-equivalent Dk. Outer traces see air or a uniform mask. For equal widths, a mirror boundary between traces models odd and even excitations. Differential impedance is twice the odd-mode impedance. For unequal widths, the solver meshes both conductors, extracts the two capacitance matrices and evaluates differential impedance for equal and opposite currents. Gaps are rounded to 1 µm for caching.

### How Bareboard chooses references

For each trace, Bareboard checks successively more distant copper above and below. It first tests the trace footprint plus one local dielectric gap on each side. A coupled pair uses the entire strip between the outer trace edges. Uncoupled estimates check the two footprints independently. If the expanded strip fails, Bareboard checks the footprint alone before looking farther away. Copper covering only the footprint earns a partial reference warning. Projecting the copper boundaries onto the trace finds changes along a draw, including narrow slots, antipads and drill openings. The check uses the artwork and drill spans even on hidden layers. A negative plane needs a known profile unless the IPC-2581 file supplies explicit copper boundaries confirmed by thermal and antipad definitions.

This is a geometric screening rule. Candidates include pours at least 0.5 mm across, strokes at least 0.5 mm wide and large non-circular flashes at least 1 mm across. Ordinary pads, identified vias and copper assigned to the signal or its partner are skipped. Adjacent shapes that only cover the strip together can be missed. A qualifying shape can still be a floating island or an unrelated net. Bareboard does not verify ground connectivity or model current flowing around a split.

- Each change of reference starts a new local cross-section. The field solver treats each selected reference as solid within that section. It includes the depth of skipped foils as resin and combines the dielectric layers using a series-equivalent Dk.
- An inner trace with copper on just one side uses a covered microstrip model with dielectric extending to the opposite surface. A trace with no qualifying copper keeps a **nominal** estimate based on solid adjacent planes. Skew marks channels that include this assumption.
- Reference changes affect both impedance and delay. A local estimate near an edge or a void does not predict the 3D discontinuity, reflections or return path inductance.

The field model excludes arbitrary side pours, unrelated neighbours, bends, pad and via impedance, losses, dispersion and driver behaviour. Via delay uses foil centre distances and dielectric Dk. If WebAssembly is unavailable, the solver cannot handle a cross-section or the calculation reaches its mode limit, Bareboard uses a single-ended formula estimate for the affected sections. The formula uses centred stripline with two references and bare microstrip with one. It omits coupling. Use these estimates for layout screening and verify critical results with simulation or measurement.

[Field tests](tests/field.test.js) compare five thin homogeneous striplines against the [analytical stripline benchmark](https://www.sonnetsoftware.com/support/downloads/publications/transnov94_striplinestandard.pdf). The 2% test threshold is specific to those geometries.

## DC power integrity

Press **N**, click a named supply net and open **Power**. On the Atlas demo, search **Tools → Nets** for `+5V`, choose **Power → Fit net**, then **Component** and click either U4 pad. VR1 supplies both U4 pins through a top trace in parallel with a bottom pour. Change the load from 100 mA to 1 A to see how the drop and losses change.

- **Sources** suggests pads using output names, part numbers, reference designators and connections to other rails. A single labelled output is preselected. Verify the source and voltage. The initial voltage comes from names like `1V8`, `P12V`, `1P35V`, `+5V`, `N1V8`, `N5V0` or `-12V`, defaulting to 3.3 V. Choose **Pick source** to add a pad. All sources on one net must have the same polarity. Each has its own nonzero voltage and series resistance in mΩ. Zero resistance means an ideal voltage source. Unequal voltages can drive current into another source.
- **Negative rails** use positive load current settings. Conventional current flows from the loads toward the source, so a supplying source displays negative mA. Drop is the loss of voltage magnitude. A 20 mV drop on a −5 V rail gives −4.980 V at the load. For a shared load, the worst pin has the greatest drop.
- **Pick pads** groups the pins you select under their component reference. For example, click three supply pins on U1 and enter 300 mA to assign 100 mA to each. The overlay hides while you pick. Click again to remove a pin or use **Show selected** to review your choices. Choose **Add load** to calculate once.
- When you pick pins on several devices, each component gets an editable load. **Total current** is shared equally across all selected pins. Pads without a component reference appear under **Other pads**. Clear **Separate loads by component** to keep one shared load instead.
- **Component** assigns all of a component’s supply pins on this net in one click. Use **Edit pins** on any load to adjust its pins and total current, then **Apply**. **Cancel** or **Esc** restores the previous results. Assignments persist per net until the board, step or layer assignments change.
- **Overlay** switches maps without recalculating. Choose **None** to see the original board while keeping the results in the inspector. **Current flow** shows sheet current in A/mm with arrows. **Current density** divides by foil thickness to show A/mm². **Voltage drop** uses the configured supply with the largest absolute voltage as the reference. **Power dissipation** shows loss per projected area. Hover for local voltage or via current and direction. **All layers** shows the highest colour band at overlaps. Select a single foil to separate parallel routes.
- **Layer & via currents** reports current entering each foil, which can count the same current again when it changes layers. Where possible, a cross-section near the midpoint between the first source and first load gives signed current across the same cut on every layer. Select a via row to zoom. Copper loss includes plated barrels and excludes source resistance. Each load’s mΩ value is the effective resistance to all sources, including their series resistances, with other load currents set to zero and temperatures held fixed.
- **Estimate temperature rise** enables a steady-state hotspot map and feeds local temperatures back into the DC solve. **Copper & cooling** sets ambient, via wall thickness and effective cooling. Use **Stackup → Edit stackup** for copper thicknesses and layer spacing.

### Model and limits

The worker follows final copper islands from the terminals, including unnamed artwork, clearance cuts and plated contacts. It meshes each island separately with a [quadtree finite-volume model](src/power-mesh.js). Cells shrink near edges, holes and terminals. The finest pitch starts at 20 µm and increases when the raster or 140,000-cell budget is exceeded. Check narrow necks and gaps near the reported pitch. The [Rust/WebAssembly solver](rust/power.rs) uses preconditioned conjugate gradients on the sparse conductance matrix. The worker retains the last mesh for input edits. Power analysis requires WebAssembly.

Pad contacts approximate an equipotential central disk or drill wall. Round plated holes use the foil centre distances and a 25 µm default wall. Unspecified spans may be assumed through. Missing plating, artwork, clearances or stack information can change connectivity. A disconnected load stops the solve. The model covers one net, with an ideal return and no series components, transient response or frequency-dependent impedance.

Copper resistivity starts at 17.24 nΩ m at 20 °C and changes by 0.393% per °C. The thermal estimate spreads I²R heat along the same copper and via network at 400 W/(m K). A uniform area sink on each foil approximates transfer to the board and surroundings. Its default 200 W/(m² K) is an adjustable assumption. The model omits heat from components, heat spreading through adjacent dielectrics, enclosure geometry and airflow. Use the maps for screening and verify critical designs by measurement or detailed simulation.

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

The offline worker embeds Rust/WebAssembly for field calculations and differential pair matching. It caches up to 2,048 cross-sections and limits each channel to 96 distinct modes per request. Comparing more channels does not reduce the solver budget for any one channel. The panel shows a **Formula fallback** count. Hover over an affected section on the board to see the reason. Skew flags affected channels. Unsolved pairs have no differential estimate. Both desktop apps and the standalone viewer use the same generated [module](src/signals-wasm.js). Ordinary builds need only Node.js and the existing dependencies. If WebAssembly is disabled, the panel falls back to formulas and skips routing-based pair detection and differential impedance.

After changing [rust/signals.rs](rust/signals.rs), [rust/field.rs](rust/field.rs) or [rust/power.rs](rust/power.rs), regenerate the signal and [power](src/power-wasm.js) modules from the repository root. The checked-in version was built with Rust 1.90.0. Commit the generated modules and rebuilt HTML together.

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

Run `node scripts/check-pairs.mjs` with the example files installed to check reciprocal partners, route lengths and differential coverage on each initial step. It also compares grouped skew delays against individual measurements. The report includes timed and unresolved channel counts, ranges for both legs and the lengths of partial, uncoupled and unequal-width field estimates. It prints one JSON record per sample. Pass a path prefix such as `ODB++/` to limit the run.

Run `node scripts/bench-signals.mjs` on the demo, or pass a board and a signal name, for example `node scripts/bench-signals.mjs examples/ODB++/allegro-parallella-meta-carrier.zip CLK_P1`. It times indexing, the first route and group analysis, and the median of seven repeated checks, excluding import, worker messaging and rendering. The desktop parity harness and Windows smoke test share [the same signal controls probe](scripts/smoke-signals.js).

Run `node scripts/bench-connectivity.mjs` for median timings over three runs on synthetic two-layer pad arrays. It measures the first pick, repeat picks and total time through listing all islands in the analysis engine. It excludes file import, worker messaging and the UI.

Run `node scripts/bench-manufacturing.mjs examples/ODB++/designodb-rigidflex.tgz` to time manufacturing measurements on the initial board step. Omit the path for the demo. The JSON report includes elapsed time, worker count, job timings, WebAssembly use and measured minima in mm. Timing includes worker startup and messaging and excludes import and rendering. Parallel job times overlap. Use `--workers=1` for serial processing, `--js` to disable WebAssembly, or both for the JavaScript baseline.

Add `--profile` to report time spent on setup, drills, feature preparation, polygon construction, indexing and distance searches. Each stage totals the elapsed milliseconds across workers. Node versions with `process.threadCpuUsage` also report worker CPU milliseconds. The stage totals exclude worker startup and message transfers. Compare `totalMs` for elapsed time including these costs.

The [WebAssembly clipping module](src/clipper-wasm.js) includes the MIT notice for `js-angusj-clipper`. Run `npm run build:clipper` after updating that dependency, then rebuild the HTML. The generator adapts the bindings to the viewer’s offline content security policy.

The [edge index and distance search](rust/measurements.rs) use the same Rust toolchain and WebAssembly target as the signal solver. After changes, run `npm run build:measurements` and `npm run build` to regenerate [the embedded module](src/measurements-wasm.js) and standalone HTML. Normal builds use the checked-in module.

`npm run bench` renders a synthetic IPC-2581 board with 1,000 identical pads. Pass file or directory paths to measure your own boards. Use `--loose` to skip subdirectories and archives inside a Gerber directory.

```sh
npm run bench
npm run bench -- path/to/job.tgz
npm run bench -- --loose path/to/gerbers
```

The benchmark reports the median of three renders of the fitted Top view at 1440 × 900 and 2× pixel density. It times preview and tile rendering through pixel readback, excluding import, worker messaging and browser compositing. Compare the SHA-256 digests to check the raw preview and tile pixels. The command `node scripts/bench-viewer.mjs path/to/job.tgz` exercises worker messaging and panning with stubbed Canvas calls.
