#!/bin/bash
# Export only the public deployment files and the image, never a live project directory.
set -euo pipefail
cd "$(dirname "$0")/../.."
out=dist/agent-0.1.0
mkdir -p "$out" .cache
tmp=$(mktemp -d "$PWD/.cache/agent-bundle.XXXXXX")
trap 'rm -rf "$tmp"' EXIT
image=isletlink/agent:0.1.0
test "$(docker image inspect "$image" --format '{{.Architecture}} {{.Config.User}}')" = 'amd64 65532:65532'
docker save "$image" -o "$tmp/isletlink-agent.tar"
cp docker/agent/{compose.yaml,compose.host.yaml,README.md,example.env} "$tmp/"
cp LICENSE "$tmp/"
(cd "$tmp"; sha256sum isletlink-agent.tar compose*.yaml example.env README.md LICENSE >SHA256SUMS)
tar -C "$tmp" --owner=0 --group=0 -czf "$out/IsletLink-Agent-linux-amd64.tar.gz" .
(cd "$out" && sha256sum IsletLink-Agent-linux-amd64.tar.gz >SHA256SUMS)
