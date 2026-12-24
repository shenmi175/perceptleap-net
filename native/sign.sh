#!/bin/bash
# The private signing key must stay off the update server.
set -euo pipefail
key=$(realpath "$1")
cd "$(dirname "$0")/.."
pkg=isletlink-native-linux-amd64
out=dist/native-release
mkdir -p "$out"
cp "dist/$pkg.tar.gz" "$out/archive"
v=$(tar xOf "$out/archive" "$pkg/VERSION")
test "$v" = "$(cat native/VERSION)"
printf '{"package":"%s","version":"%s","sha256":"%s"}\n' "$pkg" "$v" "$(sha256sum "$out/archive" |cut -d' ' -f1)" >"$out/manifest"
openssl pkeyutl -sign -rawin -inkey "$key" -in "$out/manifest" -out "$out/signature"
openssl pkey -in "$key" -pubout -out dist/native-update-public.pem
