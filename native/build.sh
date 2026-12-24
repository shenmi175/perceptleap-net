#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p dist .cache
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
if [[ ! -f .cache/linux-engine/tailscaled ]]; then
  curl -fLSs --retry 3 https://pkgs.tailscale.com/stable/ubuntu/pool/tailscale_1.102.2_amd64.deb -o "$tmp/engine.deb"
  dpkg-deb -x "$tmp/engine.deb" "$tmp/pkg"
  mkdir -p .cache/linux-engine
  cp "$tmp/pkg"/usr/{bin/tailscale,sbin/tailscaled} .cache/linux-engine/
fi
if [[ ! -f .cache/linux-engine/LICENSE ]]; then
  curl -fLSs --retry 3 https://raw.githubusercontent.com/tailscale/tailscale/v1.102.2/LICENSE -o .cache/linux-engine/LICENSE
fi
grep '  .cache/linux-engine/' packaging/hashes | sha256sum -c -
pkg=isletlink-native-linux-amd64
mkdir "$tmp/$pkg"
cp .cache/linux-engine/{tailscale,tailscaled,LICENSE} native/{VERSION,update.py,isletlink-update.timer,isletlink-update.service,isletctl,install.sh,migrate.sh,isletlink-native.service} docker/agent/fleet.py "$tmp/$pkg/"
(cd "$tmp/$pkg"; sha256sum * > SHA256SUMS)
tar -C "$tmp" -czf "dist/$pkg.tar.gz" "$pkg"
(cd dist; sha256sum "$pkg.tar.gz" >"$pkg.tar.gz.sha256")
