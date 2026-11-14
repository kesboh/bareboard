# Bareboard

Bareboard is a browser viewer for PCB manufacturing files. Open Gerber and Excellon files, ODB++ jobs, or IPC-2581 exports to inspect the artwork, measure features, and review the stackup and drill spans. Files are processed locally in the browser.

## Run locally

Use Node.js 20 or newer to build the standalone viewer:

```sh
npm run build
```

Open `dist/index.html` directly in a browser, or run `npm start` to serve it on `http://127.0.0.1:4173`.

Run `npm test` to build and test the viewer. The repository tracks the source and test fixtures. Local board samples, checkpoint archives, and build output are ignored.
