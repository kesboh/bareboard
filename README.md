# Bareboard

Bareboard is a viewer for PCB manufacturing files. Open Gerber and Excellon files, ODB++ jobs, or IPC-2581 exports to inspect the artwork, measure features, and review the stackup and drill spans. Files are processed locally.

## Windows desktop viewer

Extract `desktop/dist/Bareboard-WebView2-win-x64.zip` and run `Bareboard.exe`. Keep `WebView2Loader.dll` beside the executable. The app embeds the standalone HTML and uses the same interface and renderer as the browser viewer. It runs offline with the [Microsoft Edge WebView2 Runtime](https://learn.microsoft.com/en-us/microsoft-edge/webview2/concepts/distribution).

Build the package in PowerShell with Node.js 20 or newer.

```powershell
.\desktop\build.ps1
```

The build regenerates `dist/index.html`, embeds it in the executable, and creates the ZIP in `desktop/dist`. The first build downloads pinned versions of Zig and the WebView2 SDK into `desktop/.build`.

## Browser viewer

Download the checked-in [standalone viewer](dist/index.html) and open it directly in a browser. On GitHub, use **Download raw file** to save the HTML.

To rebuild after changing the source, use Node.js 20 or newer:

```sh
npm run build
```

Open the rebuilt `dist/index.html` in a browser, or run `npm start` to serve it on `http://127.0.0.1:4173`.

## Tests and benchmarks

Run `npm ci` once to install the test-only Canvas implementation, then `npm test` to build and test the viewer. Commit the regenerated `dist/index.html` with source changes that affect the build. CI rebuilds it and checks that it matches the committed file.

`npm run bench` renders a synthetic IPC-2581 board with 1,000 identical pads. Pass file or directory paths to measure your own boards. Use `--loose` to skip subdirectories and archives inside a Gerber directory.

```sh
npm run bench
npm run bench -- path/to/job.tgz
npm run bench -- --loose path/to/gerbers
```

The benchmark reports the median of three renders of the fitted Top view at 1440 × 900 and 2× pixel density. It times preview and tile rendering through pixel readback, excluding import, worker messaging and browser compositing. Compare the SHA-256 digests to check the raw preview and tile pixels. The existing `node scripts/bench-viewer.mjs path/to/job.tgz` exercises worker messaging and panning with stubbed Canvas calls.
