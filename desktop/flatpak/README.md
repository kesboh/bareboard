# Bareboard for Linux

The Linux release asset is a single Flatpak bundle. Bareboard comes from the GitHub release. The GNOME runtime and graphics dependencies come from Flathub. Installing the bundle does not subscribe to a Bareboard app repository.

## Install a GitHub release

Install Flatpak and your desktop's portal backend through your distribution. Download `Bareboard-x86_64.flatpak` and the matching `.sha256` file from [the latest Bareboard release](https://github.com/kesboh/bareboard/releases/latest). Run these commands in the download directory.

```sh
sha256sum -c Bareboard-x86_64.flatpak.sha256
flatpak install --user ./Bareboard-x86_64.flatpak
flatpak run io.github.kesboh.Bareboard
```

The first installation may download the shared GNOME runtime. Run the install command again with a newer bundle to upgrade. Keep the same application ID and branch across releases. To uninstall, run `flatpak uninstall --user io.github.kesboh.Bareboard`.

The app can open Gerber and Excellon files from the desktop's **Open With** menu. To open files from a terminal, pass absolute paths through the document portal, for example

```sh
flatpak run --file-forwarding io.github.kesboh.Bareboard @@ "$PWD/board.gbr" "$PWD/holes.drl" @@
```

For unpacked ODB++ jobs, choose **Layer actions → Open ODB++ folder** inside Bareboard. The sandbox has Wayland, fallback X11, shared IPC and graphics device access. WebKit writes PNG and CSV exports to Downloads, so Bareboard has read and write access to that directory. No network or general home access is requested.

## Get the release files from GitHub Actions

Select the [CI run](https://github.com/kesboh/bareboard/actions/workflows/ci.yml) for the exact commit you intend to release. Pushes to `linux-dev` and `main` build both packages after the shared tests pass. Pull request runs only execute the shared tests. A manual run builds both packages without updating the Windows downloads on `main`.

Download and unpack `Bareboard-Linux-x86_64` for the Flatpak and checksum, and `Bareboard-Windows-x64` for the EXE and Windows ZIP. CI validates the desktop metadata, verifies the checksum, installs the Flatpak and compares its HTML to the tested viewer. It does not publish a release or submit Bareboard to Flathub.

## Build the release files locally

Install Flatpak and Flatpak Builder. From the repository root, on an x86-64 build machine, run

```sh
flatpak remote-add --user --if-not-exists flathub https://dl.flathub.org/repo/flathub.flatpakrepo
flatpak install --user flathub org.gnome.Platform//51 org.gnome.Sdk//51
desktop/flatpak/build.sh
```

The manifest uses the checked-in standalone viewer. If viewer sources changed, first run `npm ci` and `npm test` to refresh and verify it. The build extracts the 256 px PNG already in the Windows icon. It does not download application source or depend on the host WebKitGTK version.

Attach the bundle and checksum in `desktop/dist/` to the corresponding GitHub release. The bundle is unsigned. The checksum detects transfer errors and does not authenticate the publisher. Keep build directories, the SDK and the local Flatpak repository out of the release.

## Smoke test

Install the exported bundle and launch it with no files. Verify that Atlas Controller appears and that zoom responds. Open the thermometer TGZ from the [test corpus](../../scripts/examples.md) and check for 18 layers. For a multi-file test, extract the LibrePCB can2usb ZIP and forward all 13 Gerber and Excellon files together. Expect 12 layers, including both drill files. The bottom paste file is empty.
