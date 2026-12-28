#!/bin/bash
# Real Headscale and ephemeral, isolated credentials. No host ports.
set -euo pipefail
cd "$(dirname "$0")/.."
echo '4f55dc066924bdc234a4b300c7330df4fbd89d42ba180176b6335d4a3c19759b  .cache/headscale-0298' | sha256sum -c -
sha256sum -c packaging/hashes
name=islet-$(cat /proc/sys/kernel/random/uuid)
base=python:3.10-slim-bookworm
hold=${ISLET_HOLD_SECONDS:-10}
[[ $hold =~ ^[1-9][0-9]{0,5}$ && $hold -le 259200 ]] || { echo 'Expected 1–259200 seconds'; exit 2; }
work=$(mktemp -d)
cleanup(){
  docker rm -f "$name-fleet" "$name-control" "$name-owner" "$name-later" "$name-guest" "$name-app" "$name-storage" "$name-target" "$name-server" >/dev/null 2>&1 || true
  docker volume rm "$name-app-state" "$name-storage-state" "$name-server-state" >/dev/null 2>&1 || true
  docker network rm "$name" >/dev/null || true
  rm -rf "$work"
}
trap cleanup EXIT
trap "exit 143" TERM INT
source tests/lab-network.sh
lab_network "$name"
common=(--network "$name" --pull=never --log-opt max-size=1m)
docker run -d "${common[@]}" --name "$name-control" -v "$PWD/.cache/headscale-0298:/bin/hs:ro" "$base" sleep "$((hold+900))" >/dev/null
ip=$(docker inspect -f '{{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}' "$name-control")
openssl req -x509 -newkey rsa:2048 -nodes -keyout "$work/key" -out "$work/ca.crt" -days 4 -subj "/CN=lab" -addext "subjectAltName=IP:$ip" 2>/dev/null
url="https://$ip:8080"
sed -e '/^oidc:/,$d' -e "s|https://net.example.com|$url|" -e "s/192.0.2.10/$ip/" -e 's|/var/lib/headscale|/tmp|g' server/config.yaml >"$work/config.yaml"
printf 'tls_cert_path: /tmp/ca.crt\ntls_key_path: /tmp/key\n' >>"$work/config.yaml"
if [[ ${ISLET_NAS_ALIAS:-0} == static ]];then
 # The two clients are enrolled first, then the NAS gets sequential ID 3.
 python3 - "$work/config.yaml" <<'PYTHON'
from access.private_dns import yaml_records
from pathlib import Path
import sys
p=Path(sys.argv[1])
extra=yaml_records([dict(name='photos.mesh.example.com',type=t,value=ip)
                    for t,ip in [('A','100.64.0.3'),('AAAA','fd7a:115c:a1e0::3')]],'mesh.example.com')
p.write_text(p.read_text().replace('\ndns:\n','\ndns:\n'+extra))
PYTHON
elif [[ ${ISLET_NAS_ALIAS:-0} == 1 ]];then
  sed -i '/^dns:$/a\  extra_records_path: /tmp/names.json' "$work/config.yaml"
  echo '[]' > "$work/names.json"
  docker cp "$work/names.json" "$name-control:/tmp/"
fi
for file in key ca.crt config.yaml; do docker cp "$work/$file" "$name-control:/tmp/"; done
hs(){ docker exec "$name-control" hs -c /tmp/config.yaml "$@"; }
docker exec -d "$name-control" sh -c 'echo $$ >/tmp/hs.pid; exec hs -c /tmp/config.yaml serve >/tmp/server.log 2>&1'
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
image=isletlink/agent:0.8.0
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
agent(){
  local node=$1
  docker run -d "${common[@]}" --name "$name-$node" -v "$PWD/tests/agent-tcp.py:/probe.py:ro" --cap-drop ALL --read-only --security-opt=no-new-privileges:true \
    --tmpfs /tmp -v "$name-$node-state:/state" -v "$work/$node-creds:/credentials:ro" \
    -e ISLET_HISTORY=1 -e ISLET_MONITOR=1 -e NODE_NAME="lab-$node" -e CONTROL_URL="$url" -e ROLE="$node" -e APP_TARGET=target:8443 "$image" >/dev/null
  for i in {1..45}; do
    if docker exec "$name-$node" python /opt/islet/agent.py health 2>/dev/null; then return; fi
    if [[ $(docker inspect -f '{{.State.Running}}' "$name-$node") != true ]]; then break; fi
    sleep 1
  done
  docker logs "$name-$node"
  return 1
}
if [[ ${ISLET_NATIVE_LAB:-0} == 1 || ${ISLET_PEER_LAB:-0} == 1 || ${ISLET_MANAGED_NAS:-0} == 1 ]]; then
 # Seed an immutable provider identity only in the disposable controller.
 docker exec "$name-control" python -c 'import sqlite3
with sqlite3.connect("/tmp/db.sqlite") as db:
 assert db.execute("UPDATE users SET provider=?,provider_identifier=? WHERE id=1",("oidc","https://lab.test/owner")).rowcount==1'
 docker restart "$name-control" >/dev/null
 docker exec -d "$name-control" sh -c 'echo $$ >/tmp/hs.pid; exec hs -c /tmp/config.yaml serve >/tmp/server.log 2>&1'
 sleep 2
fi
if [[ ${ISLET_RESILIENCE_LAB:-0} == 1 ]];then source tests/resilience-lab.sh; exit 0; fi
if [[ ${ISLET_PATH_LAB:-0} == 1 ]]; then source tests/path-lab.sh; exit 0; fi
client owner 1
client guest 2
if [[ ${ISLET_NAS_LAB:-0} == 1 ]];then source tests/nas-lab.sh; exit 0; fi
if [[ ${ISLET_PEER_LAB:-0} == 1 ]];then source tests/peer-lab.sh; exit 0; fi
if [[ ${ISLET_FLEET_LAB:-0} == 1 ]];then
  source tests/fleet-lab.sh
  exit 0
fi
if [[ ${ISLET_LINKS_LAB:-0} == 1 ]];then source tests/server-links-lab.sh; exit 0;fi
if [[ ${ISLET_SERVER_LAB:-0} == 1 ]]; then
  source tests/server-lab.sh
  exit 0
fi
for role in app storage; do
  mkdir "$work/$role-creds"
  hs preauthkeys create --tags "tag:islet-$role" -e 5m >"$work/$role-creds/auth.key"
  chmod 755 "$work/$role-creds"
  chmod 444 "$work/$role-creds/auth.key"
  agent "$role"
  docker logs "$name-$role"
  for i in {1..10};do
    summary=$(docker exec "$name-$role" isletlink-agent container-status)
    if python3 -c 'import sys,json; s=json.load(sys.stdin);sys.exit(not(s["live"] and s["smart"] and s["history"] and not s["storageError"]))' <<<"$summary"; then break;fi
    sleep 1
  done
  echo "$summary"
  grep -q '"live":true' <<<"$summary"
  grep -q '"smart":true' <<<"$summary"
  grep -q '"history":true' <<<"$summary"
  grep -q '"storageError":false' <<<"$summary"
done
docker run -d "${common[@]}" --name "$name-target" --network-alias target \
  -v "$work/key:/server.key:ro" -v "$PWD/tests/agent-tcp.py:/probe.py:ro" "$base" \
  python /probe.py listen 0.0.0.0 8443 >/dev/null
for node in owner guest; do docker cp tests/agent-tcp.py "$name-$node:/probe.py"; done
backend(){
  docker exec -d "$name-storage" python /probe.py listen 127.0.0.1 445
}
backend
info(){
  docker exec "$name-$1" tailscale --socket=/tmp/engine.sock status --json |
    python3 -c 'import sys,json; n=json.load(sys.stdin)["Self"];print(n["ID"],*n["TailscaleIPs"])'
}
app=$(info app)
storage=$(info storage)
read -r appid app4 app6 <<<"$app"
read -r sid storage4 storage6 <<<"$storage"
probe(){
  echo "TCP $1 $2 $3 $4"
  docker exec "$name-$1" python /probe.py "$2" "$3" "$4" "$ip"
}
probe owner allow "$app4" 443
probe owner allow "$storage4" 445
probe guest deny "$app4" 443
probe guest deny "$storage4" 445
probe owner deny "$app4" 445
probe owner deny "$storage4" 443
probe owner deny "$storage6" 445
probe owner allow "$app6" 443
for role in app storage; do
  docker rm -f "$name-$role" >/dev/null
  rm "$work/$role-creds/auth.key"
  agent "$role"
done
backend
test "$app" = "$(info app)"
test "$storage" = "$(info storage)"
probe owner allow "$app4" 443
probe owner allow "$storage4" 445
if [[ ${ISLET_AGENT_RECOVERY:-0} == 1 ]];then source tests/agent-recovery-lab.sh;fi
policy '{"web_users":[],"storage_addresses":[]}'
sleep 3
probe owner deny "$app4" 443
probe owner deny "$storage4" 445
echo 'Agent allow, deny, recreation and revocation passed'
