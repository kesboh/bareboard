# Public manufacturing samples

Run from the project root with Python 3, curl, gzip (with UNIX compress support) and Node 20+.

```sh
python3 scripts/fetch-examples.py
node scripts/check-examples.mjs
```

The downloader checks SHA-256 on source downloads, leaves existing files alone and writes only under the ignored examples directory. Give it a local folder containing the original downloads named by the manifest's source fields to run offline. The check prints one JSON record per sample, with initial step counts and warnings. Pass a path prefix such as `ODB++` to check a subset.

Open one job at a time. Try case-3 and case-6 in all three formats. Compare the outline and major feature locations at fit, 66% and after panning across the canvas centre. Default layer selection, origins, drill handling and feature counts can vary across exports. The rigid-flex sample is the largest stress test.

The manifest records download URLs, checksums and transformations. Unselected files are copied as supplied. XML inside CVG files is saved with an XML extension. Gerber sets include associated drills where available. ODB archives with legacy .Z compression or incompatible tar headers are repacked as ZIP files. No board coordinates are edited.

The import-issues folder preserves four problematic ODB archives and the case-4 IPC file with unsupported geometry. They are excluded from the normal check. Samples belong to their respective authors. Review the original terms before redistribution. See the [fixture notices](https://github.com/IntelligentElectron/test-fixtures/blob/b4948299e317d38b2f959b5db2e743467d7dd96b/NOTICE.md).
