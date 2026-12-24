#!/bin/sh
# Arch packages use absolute /usr paths for WebKit subprocesses and headers.
# Overlay them for this process only. Keep the host's display and GPU settings.
set -eu
dir=$(dirname "$(realpath "$0")")
sdk=$dir/sdk/usr
if [ "$(basename "$0")" = bareboard ]; then
    set -- "$dir/bareboard.bin" "$@"
fi
exec bwrap --bind / / --dev-bind /dev /dev --proc /proc \
    --overlay-src /usr/lib --overlay-src "$sdk/lib" --ro-overlay /usr/lib \
    --overlay-src /usr/include --overlay-src "$sdk/include" --ro-overlay /usr/include \
    --overlay-src /usr/bin --overlay-src "$sdk/bin" --ro-overlay /usr/bin \
    -- "$@"
