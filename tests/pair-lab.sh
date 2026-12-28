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
  docker volume rm "$name-app-state" "$name-storage-state" >/dev/null 2>&1 || true
  docker network rm "$name" >/dev/null || true
  rm -rf "$work"
}
trap cleanup EXIT
trap "exit 143" TERM INT
source tests/lab-network.sh
mobile=()
if [[ ${ISLET_MOBILE_LAB:-0} == 1 ]];then
 CGO_ENABLED=0 go test -c -o "$work/bridge.test" mobile/android/bridge/*.go
 mobile=(--tmpfs /tmp:mode=0700 -v "$work/bridge.test:/bridge.test:ro" -e MOBILE_LAB=1)
fi
lab_network "$name"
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
docker cp server/policy.json "$name-control:/tmp/"
hs policy set -f /tmp/policy.json
common+=(-v "$work/ca.crt:/lab.crt:ro" -e SSL_CERT_FILE=/lab.crt -e TS_NO_LOGS_NO_SUPPORT=true)
client(){
  local node=$1 id=$2
  docker run -d "${common[@]}" --name "$name-$node" --cap-add NET_ADMIN --device /dev/net/tun \
    -v "$PWD/.cache/linux-engine:/engine:ro" "$base" \
    /engine/tailscaled --no-logs-no-support --statedir=/tmp/engine >/dev/null
  hs preauthkeys create -u "$id" -e 5m | docker exec -i "$name-$node" sh -c 'umask 077; cat >/tmp/key'
  sleep 1
  docker exec "$name-$node" /engine/tailscale up --hostname="lab-$node" --login-server="$url" --auth-key=file:/tmp/key --netfilter-mode=off --timeout=25s
}

client owner 1
hs apikeys create -e 10m > "$work/key-api"
docker run -d "${common[@]}" --name "$name-guest" --cap-add NET_ADMIN --device /dev/net/tun \
    -v "$PWD/.cache/linux-engine:/engine:ro" "$base" \
    /engine/tailscaled --no-logs-no-support --statedir=/tmp/engine >/dev/null
sleep 1
docker exec -d "$name-guest" sh -c "/engine/tailscale up --hostname=lab-new --login-server=$url --netfilter-mode=off --timeout=60s --json >/tmp/reg"
sleep 3
docker exec "$name-guest" /engine/tailscale status --json > "$work/status"
docker run --rm "${common[@]}" "${mobile[@]}" --read-only --cap-drop ALL \
  -e LAB_URL="$url" -e NODE_EXTRA_CA_CERTS=/lab.crt -v "$work/key-api:/lab-token:ro" -v "$work/status:/status:ro" \
  -v "$PWD/desktop/pair-keys.js:/lab-keys.cjs:ro" -v "$PWD/server/devices:/api:ro" node:22.17.0-alpine3.22 node /api/test/pair-lab.mjs
sleep 2
docker exec "$name-guest" /engine/tailscale status --json |node -e 'if(JSON.parse(require("fs").readFileSync(0)).BackendState!=="Running")process.exit(1);console.log("guest running")'
