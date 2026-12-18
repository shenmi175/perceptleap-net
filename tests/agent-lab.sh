#!/bin/bash
# Real Headscale and ephemeral, isolated credentials. No host ports.
set -euo pipefail
cd "$(dirname "$0")/.."
echo '4f55dc066924bdc234a4b300c7330df4fbd89d42ba180176b6335d4a3c19759b  .cache/headscale-0298' | sha256sum -c -
sha256sum -c packaging/hashes
name=islet-$(cat /proc/sys/kernel/random/uuid)
base=python:3.10-slim-bookworm
work=$(mktemp -d)
cleanup(){
  docker rm -f "$name-control" "$name-owner" "$name-guest" "$name-app" "$name-storage" "$name-target" >/dev/null 2>&1 || true
  docker network rm "$name" >/dev/null || true
  rm -rf "$work"
}
trap cleanup EXIT
docker network create --internal "$name" >/dev/null
common=(--network "$name" --pull=never --log-opt max-size=1m)
docker run -d "${common[@]}" --name "$name-control" -v "$PWD/.cache/headscale-0298:/bin/hs:ro" "$base" sleep 900 >/dev/null
ip=$(docker inspect -f '{{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}' "$name-control")
openssl req -x509 -newkey rsa:2048 -nodes -keyout "$work/key" -out "$work/ca.crt" -days 1 -subj "/CN=lab" -addext "subjectAltName=IP:$ip" 2>/dev/null
url="https://$ip:8080"
sed -e '/^oidc:/,$d' -e "s|https://net.example.com|$url|" -e "s/192.0.2.10/$ip/" -e 's|/var/lib/headscale|/tmp|g' server/config.yaml >"$work/config.yaml"
printf 'tls_cert_path: /tmp/ca.crt\ntls_key_path: /tmp/key\n' >>"$work/config.yaml"
for file in key ca.crt config.yaml; do docker cp "$work/$file" "$name-control:/tmp/"; done
hs(){ docker exec "$name-control" hs -c /tmp/config.yaml "$@"; }
docker exec -d "$name-control" sh -c 'hs -c /tmp/config.yaml serve >/tmp/server.log 2>&1'
sleep 2
hs users create owner >/dev/null || { docker exec "$name-control" tail /tmp/server.log; exit 1; }
hs users create guest >/dev/null
policy(){
  echo "$1" >"$work/acl.json"
  python3 access/policy.py "$work/acl.json" >"$work/policy.json"
  docker cp "$work/policy.json" "$name-control:/tmp/"
  hs policy check -f /tmp/policy.json
  hs policy set -f /tmp/policy.json
}
policy '{"web_users":["owner@"],"storage_addresses":["100.64.0.1"]}'
python3 - "$work" "$name-control" <<'PY'
from access.manage import manage
import sys
from pathlib import Path
folder = Path(sys.argv[1])
cmd = ["docker","exec","-i",sys.argv[2],"hs","-c","/tmp/config.yaml"]
(folder / "candidate.hujson").write_bytes(Path('server/policy.json').read_bytes())
manage(cmd,"plan",folder)
manage(cmd,"apply",folder)
try:
    manage(cmd,"apply",folder)
except ValueError as error:
    assert "changed" in str(error)
else:
    raise AssertionError("Stale plan accepted")
manage(cmd,"rollback",folder)
PY
