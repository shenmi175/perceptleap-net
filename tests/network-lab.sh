#!/bin/bash
# Two disposable Linux nodes. Never attach a test engine to the host network.
set -euo pipefail
cd "$(dirname "$0")/.."
echo '4f55dc066924bdc234a4b300c7330df4fbd89d42ba180176b6335d4a3c19759b  .cache/headscale-0298' | sha256sum -c -
sha256sum -c packaging/hashes
name=islet-test-$(cat /proc/sys/kernel/random/uuid)
base=python:3.10-slim-bookworm
work=$(mktemp -d)
trap 'docker rm -f "$name-a" "$name-b" "$name-control" >/dev/null 2>&1 || true; docker network rm "$name" >/dev/null; rm -rf "$work"' EXIT
docker network create --internal "$name" >/dev/null
common=(--network "$name" --pull=never --log-opt max-size=1m)
docker run -d "${common[@]}" --name "$name-control" -v "$PWD/.cache/headscale-0298:/bin/hs:ro" "$base" sleep 600 >/dev/null
ip=$(docker inspect -f '{{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}' "$name-control")
sed -e '/^oidc:/,$d' -e "s|https://net.example.com|http://$ip:8080|" -e "s/192.0.2.10/$ip/" -e 's|/var/lib/headscale|/tmp|g' server/config.yaml >"$work/config.yaml"
docker cp "$work/config.yaml" "$name-control:/tmp/config.yaml"
hs(){ docker exec "$name-control" hs -c /tmp/config.yaml "$@"; }
docker exec -d "$name-control" sh -c 'hs -c /tmp/config.yaml serve >/tmp/server.log 2>&1'
sleep 2
hs users create tester >/dev/null || { docker exec "$name-control" tail /tmp/server.log; exit 1; }
docker cp server/devices/rotation.py "$name-control:/tmp/rotation.py"
docker cp tests/rotation-lab.py "$name-control:/tmp/rotation-lab.py"
docker exec "$name-control" python /tmp/rotation-lab.py
ts(){ docker exec "$name-$1" /engine/tailscale "${@:2}"; }
for node in a b; do
  docker run -d "${common[@]}" --name "$name-$node" --cap-add NET_ADMIN --device /dev/net/tun \
    -e TS_NO_LOGS_NO_SUPPORT=true -v "$PWD/.cache/linux-engine:/engine:ro" "$base" \
    /engine/tailscaled --no-logs-no-support --statedir=/tmp/engine >/dev/null
  hs preauthkeys create -u 1 -e 5m | docker exec -i "$name-$node" sh -c 'umask 077; cat >/tmp/key'
  sleep 1
  ts "$node" up --hostname="lab-$node" --login-server="http://$ip:8080" --auth-key=file:/tmp/key --netfilter-mode=off --timeout=20s || { docker logs --tail 8 "$name-$node"; exit 1; }
done
addresses(){ ts b status --json|python3 -c 'import json,sys; s=json.load(sys.stdin)["Self"]; print(s["ID"],*s["TailscaleIPs"],s["DNSName"])'; }
sleep 3
before=$(addresses)
read -r id v4 v6 dns <<<"$before"
test -n "$dns"
# Wait for the first map and handshake, independent of host build load.
start=$SECONDS
until ts a ping --c=1 --timeout=2s "$v4" >/dev/null 2>&1; do
  if (( SECONDS-start >= 45 )); then echo 'Initial path unavailable'; exit 1; fi
  sleep 1
done
echo "Initial path available in $((SECONDS-start))s"
if [[ ${REACH_LAB:-0} == 1 ]]; then source tests/reach-lab.sh; fi
docker cp tests/transport.py "$name-b:/tmp/"
docker cp tests/transport.py "$name-a:/tmp/"
probe(){
  docker exec -d "$name-b" python /tmp/transport.py receive "$v4" "$v6"
  sleep 1
  docker exec "$name-a" python /tmp/transport.py send "$v4" "$v6" "$dns"
}
probe
# Control outage should not tear down an established direct path.
docker pause "$name-control" >/dev/null
probe
docker unpause "$name-control" >/dev/null
# Remove and restore the physical interface without invoking tailscale up.
docker network disconnect "$name" "$name-b"
sleep 3
docker network connect "$name" "$name-b"
for i in {1..30}; do
  if ts b status --json | python3 -c 'import json,sys;s=json.load(sys.stdin); sys.exit(not (s["BackendState"]=="Running" and s["Self"]["Online"]))'; then break; fi
  sleep 1
done
test "$(addresses)" = "$before"
probe
echo "link restored without explicit up"
ts b down
start=$SECONDS
until ts a status --json | python3 -c 'import json,sys; p=list(json.load(sys.stdin)["Peer"].values());sys.exit(any(n.get("Online") for n in p))'; do
  if (( SECONDS-start >= 40 )); then echo 'stale peer after explicit stop' >&2; exit 1; fi
  sleep 1
done
echo "Peer disconnect observed in $((SECONDS-start))s"
docker restart -t 3 "$name-b" >/dev/null
sleep 3
ts b status --json|python3 -c 'import sys,json;assert json.load(sys.stdin)["BackendState"]=="Stopped";print("intentional stop survived restart")'
timeout 30 docker exec "$name-b" /engine/tailscale up
docker restart -t 3 "$name-b" >/dev/null
sleep 4
test "$(addresses)" = "$before"
probe
echo 'identity, reconnect, dual-stack TCP/UDP and DNS OK'
