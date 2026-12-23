#!/bin/bash
# Export only the public deployment files and the image, never a live project directory.
set -euo pipefail
cd "$(dirname "$0")/../.."
out=dist/agent-0.4.2
mkdir -p "$out" .cache
tmp=$(mktemp -d "$PWD/.cache/agent-bundle.XXXXXX")
trap 'rm -rf "$tmp"' EXIT
image=isletlink/agent:0.4.2
test "$(docker image inspect "$image" --format '{{.Architecture}} {{.Config.User}}')" = 'amd64 65532:65532'
docker save "$image" -o "$tmp/isletlink-agent.tar"
cp docker/agent/{compose.yaml,compose.host.yaml,compose.server.yaml,README.md,example.env,serverctl,SERVER.md} "$tmp/"
cp LICENSE "$tmp/"
(cd "$tmp"; sha256sum isletlink-agent.tar compose*.yaml example.env README.md SERVER.md serverctl LICENSE >SHA256SUMS)
tar -C "$tmp" --owner=0 --group=0 -czf "$out/IsletLink-Agent-linux-amd64.tar.gz" .
file=IsletLink-Agent-linux-amd64.tar.gz
digest=$(sha256sum "$out/$file" |cut -d' ' -f1)
manifest=$(sha256sum "$tmp/SHA256SUMS" |cut -d' ' -f1)
sed "s/@ARCHIVE_SHA256@/$digest/;s/@MANIFEST_SHA256@/$manifest/" docker/agent/install-agent.sh > "$out/install-agent.sh"
chmod 755 "$out/install-agent.sh"
(cd "$out" && sha256sum "$file" install-agent.sh >SHA256SUMS)
