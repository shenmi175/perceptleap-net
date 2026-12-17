#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p .cache/{linux-engine,nsis}
fetch() { test -f "$2" || curl -fLsS --retry 3 "$1" -o "$2"; }
if ! test -f .cache/linux-engine/tailscaled; then
  fetch https://pkgs.tailscale.com/stable/ubuntu/pool/tailscale_1.102.2_amd64.deb .cache/tailscale.deb
  dpkg-deb -x .cache/tailscale.deb .cache/deb
  cp .cache/deb/usr/bin/tailscale .cache/deb/usr/sbin/tailscaled .cache/linux-engine/
fi
fetch https://raw.githubusercontent.com/tailscale/tailscale/v1.102.2/LICENSE .cache/linux-engine/LICENSE
fetch https://pkgs.tailscale.com/stable/tailscale-setup-1.102.2-amd64.msi .cache/tailscale.msi
sha256sum -c packaging/hashes
cd .cache/nsis
fetch https://archive.ubuntu.com/ubuntu/pool/universe/n/nsis/nsis_3.09-4ubuntu1_amd64.deb nsis.deb
fetch https://archive.ubuntu.com/ubuntu/pool/universe/n/nsis/nsis-common_3.09-4ubuntu1_all.deb nsis-common.deb
sha256sum -c <<'HASH'
9e061bef1a8b611aeb2ea76d9a3bd7722b960ca1a9dff8e38d2ab51e5a8f5e5b  nsis.deb
49471b9debdee4751ebb4caf6b705cc4c678eebfaecefbe56362258893f85859  nsis-common.deb
HASH
for f in nsis.deb nsis-common.deb; do dpkg-deb -x "$f" .; done
