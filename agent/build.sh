#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"
cmp update-public.pem ../desktop/update-public.pem
out=../.cache/agent
mkdir -p "$out"
if [ -x ../.cache/gosdk/go/bin/go ];then
 export PATH="$PWD/../.cache/gosdk/go/bin:$PATH" GOPATH="$(realpath ../.cache)/gopath" GOCACHE="$(realpath ../.cache)/gobuild"
fi
export CGO_ENABLED=0 GOARCH=amd64
for platform in "$@";do
 case "$platform" in linux) file=isletlink-agent;; windows) file=isletlink-agent.exe;; *) exit 1;; esac
 GOOS=$platform go build -mod=readonly -trimpath -buildvcs=false -ldflags="-s -w" -o "$out/$file" .
done
