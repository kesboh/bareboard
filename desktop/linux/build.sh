#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
out=desktop/.build/linux
mkdir -p "$out"
target=$out/bareboard
if ! pkg-config --exists webkitgtk-6.0; then
    if [ -f "$out/sdk/usr/lib/pkgconfig/webkitgtk-6.0.pc" ] && [ "${1:-}" != --local-sdk ]; then
        echo 'Using project-local WebKitGTK'
        cp desktop/linux/local-webkit.sh "$out/with-webkit"
        exec "$out/with-webkit" desktop/linux/build.sh --local-sdk
    fi
    echo 'Missing WebKitGTK 6.0 development files. On CachyOS/Arch run: sudo pacman -S --needed webkitgtk-6.0' >&2
    exit 1
fi
if [ "${1:-}" = --local-sdk ]; then target=$out/bareboard.bin; fi
${CXX:-c++} -std=c++17 -O2 -Wall -Wextra desktop/linux/main.cpp $(pkg-config --cflags --libs webkitgtk-6.0) -o "$target"
if [ "$target" = "$out/bareboard.bin" ]; then cp desktop/linux/local-webkit.sh "$out/bareboard"; fi
cp dist/index.html LICENSE* "$out/"
echo "Built $out/bareboard"
