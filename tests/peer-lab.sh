# Sourced only from agent-lab.sh. The three clients have real TUNs and
# disposable identities. All services stay inside the Docker network.
client later 1
docker cp server/policy.json "$name-control:/tmp/base.json"
hs policy set -f /tmp/base.json
hs apikeys create -e 10m >"$work/api"
for node in owner guest later; do
  docker cp tests/agent-tcp.py "$name-$node:/tcp.py"
  docker cp tests/udp-echo.py "$name-$node:/udp.py"
done
for node in owner later;do docker cp tests/peer-stream.py "$name-$node:/stream.py";done
docker exec -d "$name-later" python /stream.py listen
session(){
 if [[ "$1" == start ]];then
  docker exec -d "$name-owner" python /stream.py start "$2"
  docker exec "$name-owner" python /stream.py started "$2"
 else
  docker exec "$name-owner" python /stream.py "$1" "$2"
 fi
}
docker exec -d "$name-later" python /tcp.py listen fd7a:115c:a1e0::3 19443
docker exec -d "$name-later" python /udp.py listen 100.64.0.3 19443
docker exec -d "$name-owner" python /tcp.py listen 100.64.0.1 19443
docker run -d --pull=never --name "$name-fleet" --network "$name" \
 -e NODE_EXTRA_CA_CERTS=/work/ca.crt -e ORIGIN="$url" -v "$work:/work" \
 -v "$PWD/server/devices:/src/server/devices:ro" -v "$PWD/tests/peer-lab.mjs:/src/tests/peer-lab.mjs:ro" \
 node:22.17.0-alpine3.22 node /src/tests/peer-lab.mjs >/dev/null
staged(){
  for i in {1..50};do
   if test -f "$work/$1"; then echo "$1"; sleep 3; return; fi
   test "$(docker inspect -f '{{.State.Running}}' "$name-fleet")" = true || break
   sleep 1
  done
  docker logs "$name-fleet"; exit 1
}
tcp(){ docker exec "$name-$1" python /tcp.py "$2" "${3:-100.64.0.3}" 19443; }
udp(){ docker exec "$name-$1" python /udp.py "$2" 100.64.0.3 19443; }
staged inherited
tcp owner allow
tcp guest deny
udp owner allow
touch "$work/ack-inherited"
staged scoped
tcp owner allow
tcp owner allow fd7a:115c:a1e0::3
tcp later deny 100.64.0.1
udp owner deny
tcp guest deny
session start policy
touch "$work/ack-scoped"
staged moved
tcp owner deny
tcp owner deny fd7a:115c:a1e0::3
tcp guest allow
udp owner allow
udp guest deny
session snapshot policy
touch "$work/ack-moved"
staged denied
tcp owner deny
tcp guest deny
udp owner deny
session stopped policy
touch "$work/ack-denied"
staged restored
tcp owner allow
tcp guest deny
udp owner allow
session start loss
touch "$work/ack-restored"
staged lost
session stopped loss
tcp owner deny
udp owner deny
touch "$work/ack-lost"
test "$(docker wait "$name-fleet")" = 0
echo 'Endpoint matrix: draft, TCP v4/v6, UDP, direction, groups, revocation, controller readback, return to inherited access and lost device with live sessions OK'
