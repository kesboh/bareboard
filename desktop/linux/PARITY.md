# Linux functional parity audit

## Linux follow-up

| Workflow | Result |
| --- | --- |
| Loose files via the GTK picker on Wayland | The LibrePCB can2usb sample delivered 13 files and 12 layers. The two Excellon files contained 2 and 69 features. The ZIP produces the same warning for the empty bottom paste file. |
| Native drag from a second GTK process on Xvfb | WebKit initially exposed only a URI list with zero files. The GTK adapter delivered all 13 files through the main file input. Layer and drill counts matched the picker and the overlay cleared. |
| Open unpacked ODB++ on KDE Wayland | The extracted thermometer job delivered 66 files, 18 layers and 2,683 features, matching its archive. |
| Compare revisions | The KDE picker delivered the same 66 files as B after a retry. The compared layer matched the archive. In a separate GTK test, moving one pad 0.5 mm in a copy produced one added region and one removed region on f.cu. |
| Cancel and retry | Cancelling preserved the demo. Reopening and accepting succeeded. A delayed selection also passed with GTK's in-process chooser on Wayland. The original KDE retry was not reproduced there. |

## Scope

The baseline was the Windows x64 package from b37889777900f40e2f407f9e708c45da893fc3c3. The runner verifies that the supplied standalone viewer bytes occur inside Bareboard.exe. It ran that viewer in Chromium on Linux and the modified Linux build in WebKitGTK 2.54.5 on Wayland. Both temporary pages had a probe inserted and their script hashes updated. Windows and WebView2 were unavailable. This tests the packaged viewer logic and compares host source, with no direct evidence about native Windows behavior.

## Shared viewer

All 30 checks passed in each engine. The two JSON reports matched, including 549 manufacturing findings on switch.xml with default limits.

| Input | Path exercised | Layers | Top-level features |
| --- | --- | ---: | ---: |
| x3-stickhub.zip | Gerber via simulated file drop | 13 | 6,696 |
| kicad-ir-thermometer.tgz | ODB++ import worker | 18 | 2,683 |
| switch.xml | IPC-2581 Rev B import worker | 11 | 678 |

The probe waited for visible tiles after imports. It checked zoom, pan, fit, grid, measurement creation, units, side flip, layer colors, filtering, hide/show, help, tool panels, net highlight, worker results, invalid ZIP recovery and demo restoration. It also checked for a cross-section dialog and both geometric and raster comparison results using the same IPC file as A and B. These are functional smoke checks. They do not establish pixel accuracy, validate each finding or test detection of a known revision change. Component and drill panel checks only verify that the panels open.

## Native Linux tests before the folder fix

A separate Linux run used Xvfb with KDE desktop settings, a temporary home and isolated clipboard. XTest sent key events. The probe invoked the actual export buttons during user activation. These results are specific to this chooser and display setup.

| Workflow | Observation |
| --- | --- |
| Ctrl+O | Native file selection loaded the StickHub ZIP with 13 layers. |
| Save PNG | A 640 × 424 RGBA PNG appeared in Downloads without a destination prompt. |
| Copy image | A separate GTK client read a 640 × 424 texture from the clipboard while Bareboard was open. |
| Drill CSV | Downloads contained a header and 87 data rows for StickHub. |
| Open ODB++ folder | Select Files navigated into the job. No folder change event arrived before cancellation. |
| Compare revisions → Folder | The same file chooser navigated into the job and stayed open. |

The DOM exposed webkitdirectory as true even on the failing path. In a separate probe, handing WebKitGTK just the selected directory returned one zero-byte file with an empty relative path. See [the Linux README](README.md#folder-selection) for how both commands now share a folder picker.

## Host behavior and remaining coverage

The Linux shell restricts navigation to the viewer, blocks new windows, suppresses default context menus and intercepts Ctrl+R and F5. The viewer stayed loaded after an attempted navigation to about:blank. Local PNG and CSV downloads succeeded with this policy. Linux uses adjacent HTML and shows a startup error when it cannot load the file. Windows embeds the HTML.

The native drop regression uses X11. The Wayland file chooser, browser drag simulation and native X11 drag cover different paths. A physical Wayland file-manager drag, touchpad gestures, mixed-DPI displays, another GPU and a paired Windows WebView2 run remain outside this test matrix. On Windows use scripts/smoke-desktop.mjs with the matching viewer checkout.

## Repeat the viewer checks

Build Linux and obtain the three files above in the examples tree. Use a separate checkout for the original Windows HTML if the local bundle has changed. From the project root on Wayland with Chromium, Python 3 and pycairo available, run

```sh
python3 -B desktop/linux/parity.py /path/to/windows-checkout/dist/index.html --desktop
```

Set CHROMIUM to an executable path if needed. Reports are under desktop/.build/linux/results/parity. The runner exits unsuccessfully on any failed check or result mismatch. The isolated native tests are separate. Repeat those by opening the named inputs and checking actual downloaded files and clipboard contents.
