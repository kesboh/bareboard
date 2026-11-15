# Bareboard

Bareboard is a browser viewer for PCB manufacturing files. Open Gerber and Excellon files, ODB++ jobs, or IPC-2581 exports to inspect the artwork, measure features, and review the stackup and drill spans. Files are processed locally in the browser.

## Run locally

Download the checked-in [standalone viewer](dist/index.html) and open it directly in a browser. On GitHub, use **Download raw file** to save the HTML.

To rebuild after changing the source, use Node.js 20 or newer:

```sh
npm run build
```

Open the rebuilt `dist/index.html` in a browser, or run `npm start` to serve it on `http://127.0.0.1:4173`.

Run `npm test` to build and test the viewer. Commit the regenerated `dist/index.html` with source changes that affect the build. CI rebuilds it and checks that it matches the committed file.
