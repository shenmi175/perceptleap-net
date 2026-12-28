#!/usr/bin/env bash
# Only ship public inputs. Never tar an operator's directory.
set -euo pipefail
cd "$(dirname "$0")/../.."
mkdir -p dist .cache
stage=$(mktemp -d "$PWD/.cache/nas-bundle.XXXXXXXX")
trap 'rm -rf "$stage"' EXIT
out=IsletLink-NAS-HTTPS.tar.gz
folder=isletlink-nas
mkdir "$stage/$folder"
for name in README.md example.env nasctl Caddyfile compose.yaml; do
    test ! -L "docker/nas/$name"
    cp "docker/nas/$name" "$stage/$folder/"
done
cp LICENSE "$stage/$folder/"
(cd "$stage/$folder"; sha256sum Caddyfile compose.yaml example.env nasctl README.md LICENSE >SHA256SUMS)
tar -C "$stage" --sort=name --mtime=@0 --mode='u+rwX,go+rX,go-w' --owner=0 --group=0 -czf "$stage/$out" "$folder"
mv "$stage/$out" "dist/$out"
(cd dist; sha256sum "$out" >"$out.sha256")
