#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/../.."
mkdir -p .cache
tmp=$(mktemp -d "$PWD/.cache/agent-build.XXXXXX")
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
mkdir "$tmp/context"
agent/build.sh linux
cp agent/NOTICES.txt .cache/agent/isletlink-agent .cache/linux-engine/{tailscale,tailscaled,LICENSE} docker/agent/{Dockerfile,agent.py,fleet.py,keepalive.py} "$tmp/context/"
base=python:3.10-slim-bookworm
expected=${ISLETLINK_BASE_ID:-sha256:de7990e3002468a1cd805612769761ef4b9df28476a6c6f40c9bddf0bdf9ff21}
actual=$(docker image inspect "$base" --format "{{.Id}}")
[[ "$actual" == "$expected" ]] || { echo "Review the base image and specify its approved ISLETLINK_BASE_ID" >&2; exit 1; }
docker build --network=none --platform linux/amd64 -t isletlink/agent:0.8.0 "$tmp/context"
