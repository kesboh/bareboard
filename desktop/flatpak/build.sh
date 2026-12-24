#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
id=io.github.kesboh.Bareboard
out=desktop/.build/flatpak
arch=$(flatpak --default-arch)
mkdir -p "$out" desktop/dist
flatpak-builder "$@" --disable-rofiles-fuse --user --force-clean --state-dir="$out/state" --repo="$out/repo" \
    "$out/build" "desktop/flatpak/$id.yml"
flatpak build-bundle --runtime-repo=https://dl.flathub.org/repo/flathub.flatpakrepo \
    "$out/repo" "desktop/dist/Bareboard-$arch.flatpak" "$id" master
echo "Built desktop/dist/Bareboard-$arch.flatpak"
(
    cd desktop/dist
    sha256sum "Bareboard-$arch.flatpak" > "Bareboard-$arch.flatpak.sha256"
)
