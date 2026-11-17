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

Run `npm test` to build and test the viewer. Commit the regenerated `dist/index.html` with source changes that affect the build. CI rebuilds it and checks that it matches the committed file.
