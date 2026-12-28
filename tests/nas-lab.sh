# Sourced inside the internal Docker lab only. Never use existing commands
# on a real NAS. All credentials, networks, CA material and data are disposable.
gateway(){
  docker compose -p "$name-proxy" --env-file "$work/env" -f "$work/compose.yaml" "$@"
}
cleanup_gateway(){
  gateway down -v --timeout 5 >/dev/null 2>&1 || true
  cleanup
  docker network rm "$name-edge" "$name-backend" >/dev/null 2>&1 || true
  docker volume rm "$name-data" >/dev/null 2>&1 || true
}
if [[ ${ISLET_TRIAL_NAS:-0} == 1 ]];then
  trial="dist/$(node -p "require('./desktop/package.json').version")"
  (cd "$trial"; sha256sum --quiet -c SHA256SUMS.all)
  tar -xzf "$trial/IsletLink-NAS-HTTPS.tar.gz" -C "$work"
  bundle="$work/isletlink-nas"
  (cd "$bundle"; sha256sum --quiet -c SHA256SUMS)
  echo 'Using verified gateway template from trial archive'
else
  bundle=docker/nas
fi
cp "$bundle/"{Caddyfile,compose.yaml} "$work/"
unset MESH_HOST APP_ALIAS APP_PORT EDGE_NETWORK APP_NETWORK
sed -e "s/=islet-edge/=$name-edge/" -e "s/=my-app/=$name-backend/" "$bundle/example.env" >"$work/env"
domain=nas.mesh.example.com
if [[ ${ISLET_NAS_ALIAS:-0} != 0 ]];then
 domain=photos.mesh.example.com
 sed -i "s/nas.mesh.example.com/$domain/" "$work/env"
fi
trap cleanup_gateway EXIT
if ((hold<60000)) && [[ ${ISLET_NAS_IDLE:-0} != 1 ]];then
 sed -i -e 's/renew_interval 5m/renew_interval 5s/' -e 's/lifetime 12h/lifetime 2m/' "$work/Caddyfile"
fi
lab_network "$name-edge" 16
lab_network "$name-backend" 32
docker run -d --pull=never --network "$name-backend" --network-alias web --name "$name-target" \
 --read-only --cap-drop ALL --security-opt no-new-privileges:true -v "$name-data:/store" \
 -e LAB_DOMAIN="$domain" -v "$PWD/tests/nas-probe.py:/probe.py:ro" "$base" python /probe.py serve >/dev/null
gateway up -d --pull never
test "$(docker inspect --format '{{len .HostConfig.PortBindings}}' "$(gateway ps -q gateway)")" = 0
for i in {1..25}; do
 if gateway exec -T gateway cat /data/caddy/pki/authorities/local/root.crt >"$work/private-ca.crt" 2>/dev/null;then break;fi
 sleep 1
done
test -s "$work/private-ca.crt" || { gateway logs;exit 1; }
managed=${ISLET_MANAGED_NAS:-0}
missed=${ISLET_NAS_MISSED:-0}
if [[ $missed != 0 ]];then
 [[ $managed == 0 && $hold -lt 60000 && ${ISLET_NAS_IDLE:-0} != 1 && ${ISLET_NAS_KEEPALIVE:-0} != 1 ]]
 if [[ $missed == legacy ]];then image=isletlink/agent:0.6.0;fi
 echo "Offline certificate lab: $image"
fi
if [[ $managed == 1 ]];then
 source tests/nas-managed.sh
else
 mkdir "$work/nas"
 policy_nas(){
  echo '{"tagOwners":{"tag:islet-server-nas":[]},"acls":['"$1"']}' > "$work/nas.json"
  docker cp "$work/nas.json" "$name-control:/tmp/"
  hs policy check -f /tmp/nas.json
  hs policy set -f /tmp/nas.json
 }
 allow='{"action":"accept","proto":"tcp","src":["100.64.0.1","fd7a:115c:a1e0::1"],"dst":["tag:islet-server-nas:443"]}'
 policy_nas "$allow"
 hs preauthkeys create --tags tag:islet-server-nas -e 5m >"$work/nas/auth.key"
 chmod 755 "$work/nas"; chmod 444 "$work/nas/auth.key"
 docker run -d "${common[@]}" --name "$name-server" --cap-drop ALL --read-only \
  --security-opt=no-new-privileges:true --tmpfs /tmp -v "$name-server-state:/state" -v "$work/nas:/credentials:ro" \
  -e NODE_NAME=nas -e CONTROL_URL="$url" -e ROLE=server -e TCP_SERVICES=443=islet-gateway:8443 "$image" >/dev/null
fi
docker network connect "$name-edge" "$name-server"
for i in {1..50}; do
 if info=$(docker exec "$name-server" python /opt/islet/agent.py check 2>/dev/null); then break;fi
 sleep 1
done
echo "$info"
docker exec "$name-server" python /opt/islet/agent.py check >/dev/null || { docker logs "$name-server";gateway logs;exit 1; }
read -r ip4 ip6 <<<"$(python3 -c 'import json,sys;print(*json.load(sys.stdin)["addresses"])' <<<"$info")"
path_checks=${ISLET_NAS_KEEPALIVE:-0}
if [[ "$path_checks" == 1 ]];then
 source tests/nas-lifecycle.sh
 path_prepare
fi
if [[ ${ISLET_NAS_ALIAS:-0} == 1 ]];then
 hs nodes list -o json | python3 access/private_dns.py --suffix mesh.example.com --family "${ISLET_ALIAS_FAMILY:-auto}" photos=3 >"$work/names.json"
 docker cp "$work/names.json" "$name-control:/tmp/"
 cat "$work/names.json"
 sleep 3
fi
for node in owner guest; do docker cp tests/nas-probe.py "$name-$node:/probe.py"; done
docker cp "$work/private-ca.crt" "$name-owner:/tmp/private-ca.crt"
probe_nas(){
 local node=$1 action=$2
 shift 2
 docker exec -e LAB_DOMAIN="$domain" -e LAB_TIMINGS="${ISLET_NAS_TIMINGS:-0}" -e LAB_DNS_FAMILY="${ISLET_ALIAS_FAMILY:-auto}" "$name-$node" python /probe.py "$action" "$ip4" "$ip6" "$@"
}
trace_gateway(){
 local line
 while IFS= read -r line;do
  printf '%s\n' "$line"
  if [[ $line == *'Transport failure'* ]];then
    # Read-only snapshots. Do not reconfigure the gateway or restart the engine.
    docker inspect --format '{{.State.Status}} {{.State.Health.Status}} failures={{.State.Health.FailingStreak}} restarts={{.RestartCount}}' "$(gateway ps -q gateway)" || true
    docker exec "$name-owner" /engine/tailscale status --json | python3 -c '
import json,sys
s=json.load(sys.stdin)
for p in s["Peer"].values():
    if p.get("DNSName","").startswith("nas."):
        print("Peer online",p.get("Online"),"active",p.get("Active"),"direct",bool(p.get("CurAddr")),"last handshake",p.get("LastHandshake"))' || true
    docker exec "$name-server" python /opt/islet/agent.py check || true
  fi
  if [[ $line == *'INTERRUPTIONS '* ]];then touch "$work/interrupted";fi
 done
}
if [[ $managed == 1 ]];then
 wait_stage publish
 probe_nas owner deny
 touch "$work/allow"
 wait_stage allow
fi
# Wait only for DNS and TCP. A failed upload must not issue a second write.
for i in {1..8};do
 if probe_nas owner ready 2>"$work/err";then break; fi
 if [[ $i == 8 ]];then cat "$work/err"; gateway logs --tail 10; docker exec "$name-owner" cat /etc/resolv.conf;exit 1;fi
 sleep 2
done
probe_nas owner put
probe_nas owner dual
probe_nas guest deny
desktop_tls(){
 local trust=() controller=()
 if [[ $managed == 1 ]];then
   controller=(-e LAB_API="https://$ip:8443" -v "$work/ca.crt:/lab-api.crt:ro" -e NODE_EXTRA_CA_CERTS=/lab-api.crt)
 fi
 if [[ "$1" == yes || "$1" == outage || "$1" == withdraw ]];then
   trust=(-v "$work/private-ca.crt:/lab-ca.crt:ro" -e SSL_CERT_FILE=/lab-ca.crt)
 fi
 if [[ "$1" == withdraw ]];then
   mkdir -m700 "$work/signals"
   controller+=(--user "$(id -u):$(id -g)" -v "$work/signals:/signals:rw")
 fi
 docker exec "$name-owner" /engine/tailscale status --json | docker run --rm -i \
   --network "container:$name-owner" --read-only --pull=never --cap-drop ALL --security-opt no-new-privileges:true \
   "${controller[@]}" -e LAB_DOMAIN="$domain" -e TRUSTED="$1" "${trust[@]}" \
   -v "$PWD/desktop:/src/desktop:ro" -v "$PWD/config.example.json:/src/config.example.json:ro" \
   -v "$PWD/tests/nas-desktop.cjs:/src/tests/nas-desktop.cjs:ro" node:22.17.0-alpine3.22 node /src/tests/nas-desktop.cjs
}
if [[ ${ISLET_MOBILE_LAB:-0} == 1 ]];then
 docker exec "$name-owner" /engine/tailscale status --json > "$work/status.json"
 docker exec "$name-owner" /engine/tailscale debug localapi GET /localapi/v0/dns-config >"$work/dns.json"
 ISLET_LAB_DOMAIN="$domain" ISLET_MOBILE_FIXTURE="$work" go test -v -run '^TestDirectoryLab$' mobile/android/bridge/*.go
fi
desktop_tls no
desktop_tls yes
docker restart "$name-target" >/dev/null
gateway up -d --force-recreate --pull never
sleep 3
probe_nas owner read
if [[ "$path_checks" == 1 ]];then
 path_activity
 if [[ ${ISLET_NAS_QUIET:-0} == 1 ]];then path_quiet;fi
fi
if [[ ${ISLET_NAS_IDLE:-0} == 1 ]];then source tests/nas-idle-lab.sh;fi
if ((hold>=60000));then
 period=${ISLET_NAS_PERIOD:-150}
 [[ $period =~ ^[1-9][0-9]{0,2}$ && $period -le 180 ]] || exit 2
 probe_nas owner watch 2 "$hold" "$period" | trace_gateway
else
 probe_nas owner watch 1 195 5 | trace_gateway
fi
if [[ $missed != 0 ]];then source tests/nas-missed.sh;fi
if [[ ${ISLET_NAS_WITHDRAWALS:-0} == 1 ]];then source tests/nas-revocation.sh;fi
if [[ "$path_checks" == 1 ]];then path_info before-revoke;fi
if [[ $managed == 1 ]];then
 if [[ ${ISLET_NAS_OUTAGE:-0} == 1 ]];then
  source tests/nas-outage.sh
 else
  touch "$work/revoke"
 fi
 wait_stage revoke
else
 policy_nas ''
fi
sleep 4
probe_nas owner deny
if [[ "$path_checks" == 1 ]];then path_revoked;fi
if [[ $managed == 1 ]];then
 desktop_tls revoked
 touch "$work/restore"
 wait_stage restore
else
 policy_nas "$allow"
fi
sleep 4
probe_nas owner read
probe_nas owner dual
desktop_tls yes
if [[ $managed == 1 ]];then
 touch "$work/remove"
 wait_stage remove
 sleep 4
 probe_nas owner deny
 echo 'MANAGED_NAS_OK'
fi
if [[ -e "$work/interrupted" ]];then
 echo 'NAS_RENEWALS_WITH_INTERRUPTION'
 exit 1
fi
echo 'NAS_OK'
