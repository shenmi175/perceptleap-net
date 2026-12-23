#!/usr/bin/env bash
# Release packaging replaces the marker with the digest of the exact archive.
set -euo pipefail
umask 077
digest='@ARCHIVE_SHA256@'
version=0.4.1
mode=deploy
if [[ ${1:-} == --prepare ]]; then mode=prepare; shift; fi
if [[ $# != 3 && $# != 4 ]]; then
  echo 'Usage: install-agent.sh [--prepare] HTTPS_ORIGIN NODE DOCKER_NETWORK [PORT=alias:port,...]' >&2
  exit 2
fi
[[ $EUID == 0 && $(uname -sm) == 'Linux x86_64' ]] || { echo 'Run as root on Linux amd64.' >&2; exit 2; }
[[ $2 =~ ^[a-z]([a-z0-9-]{0,45}[a-z0-9])?$ && $digest =~ ^[a-f0-9]{64}$ ]] || { echo 'Invalid name or unpackaged installer.' >&2; exit 2; }
for cmd in curl tar python3 docker sha256sum flock; do command -v "$cmd" >/dev/null || { echo "Missing $cmd" >&2; exit 2; }; done
docker compose version
docker info >/dev/null
dest=/opt/isletlink-agent-$2
if [[ -e $dest || -L $dest ]]; then
  echo "Directory already exists: $dest. Inspect .env and ./serverctl status before retrying." >&2
  exit 1
fi
tmp=$(mktemp -d /opt/.isletlink.XXXXXXXX)
trap 'rm -rf -- "$tmp"' EXIT
cd "$tmp"
file=IsletLink-Agent-linux-amd64.tar.gz
curl -q --proto '=https' --proto-redir '=https' -fsSL --retry 2 --connect-timeout 15 --max-time 300 \
  "https://github.com/shenmi175/perceptleap-net/releases/download/agent-v$version/$file" -o "$file"
printf '%s  %s\n' "$digest" "$file" | sha256sum -c -
mkdir agent
tar -xzf "$file" --no-same-owner -C agent
mv -Tn agent "$dest"
[[ ! -e agent ]] || exit 1
cd "$dest"
echo "Installed files in $dest"
./serverctl "$mode" "$@"
