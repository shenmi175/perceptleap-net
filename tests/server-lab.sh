# Sourced by tests/agent-lab.sh after creation of disposable owner/guest clients.
python3 access/server.py lab --client 100.64.0.1 --port 18443 --port 19090 <server/policy.json >"$work/server-policy.json"
docker cp "$work/server-policy.json" "$name-control:/tmp/"
hs policy check -f /tmp/server-policy.json
hs policy set -f /tmp/server-policy.json
mkdir -m755 "$work/server"
hs preauthkeys create --tags tag:islet-server-lab -e 5m >"$work/server/auth.key"
chmod 444 "$work/server/auth.key"
docker run -d "${common[@]}" --name "$name-target" --network-alias target -v "$PWD/tests/agent-tcp.py:/probe.py:ro" "$base" python /probe.py listen 0.0.0.0 8080 >/dev/null
server(){
  docker run -d "${common[@]}" --name "$name-server" --cap-drop ALL --read-only --security-opt=no-new-privileges:true \
    --tmpfs /tmp -v "$name-server-state:/state" -v "$work/server:/credentials:ro" \
    -e NODE_NAME=lab -e CONTROL_URL="$url" -e ROLE=server -e TCP_SERVICES="$1" "$image" >/dev/null
  for i in {1..40}; do
    if docker exec "$name-server" python /opt/islet/agent.py health 2>/dev/null; then return; fi
    sleep 1
  done
  docker logs "$name-server"
  return 1
}
server '18443=target:8080,19090=target:8080'
check(){ docker exec "$name-server" python /opt/islet/agent.py check; }
check
addr(){ check|python3 -c 'import sys,json; print(json.load(sys.stdin)["addresses"][0])'; }
host=$(addr)
for node in owner guest; do docker cp tests/agent-tcp.py "$name-$node:/probe.py"; done
for port in 18443 19090; do
 docker exec "$name-owner" python /probe.py allow "$host" "$port"
 docker exec "$name-guest" python /probe.py deny "$host" "$port"
done
docker stop -t 1 "$name-target" >/dev/null
if check;then echo "Missing backend was not detected";exit 1;fi
docker start "$name-target" >/dev/null
docker stop -t 25 "$name-server" >/dev/null
docker rm "$name-server" >/dev/null
rm "$work/server/auth.key"
server '19090=target:8080'
test "$(addr)" = "$host"
docker exec "$name-owner" python /probe.py allow "$host" 19090
docker exec "$name-owner" python /probe.py deny "$host" 18443
echo 'Server multi-port, unauthorized client, missing backend, identity and route removal OK'
