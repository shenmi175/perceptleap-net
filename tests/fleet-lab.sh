# Sourced by agent-lab.sh. Only the lab exposes the devices endpoint on a separate TLS port.
docker cp server/policy.json "$name-control:/tmp/base.json"
hs policy set -f /tmp/base.json
hs apikeys create -e 5m >"$work/api"
mkdir -m755 "$work/server"
sed 's/site.hostname, site.port/site.hostname, 8443/' docker/agent/fleet.py >"$work/fleet.py"
docker run -d --pull=never --name "$name-fleet" --network "container:$name-control" \
 -e NODE_EXTRA_CA_CERTS=/work/ca.crt -e ORIGIN="$url" -v "$work:/work" \
 -v "$PWD/desktop/pair-keys.js:/src/desktop/pair-keys.js:ro" -v "$PWD/server/devices:/src/server/devices:ro" -v "$PWD/tests/fleet-lab.mjs:/src/tests/fleet-lab.mjs:ro" \
 node:22.17.0-alpine3.22 node /src/tests/fleet-lab.mjs >/dev/null
for i in {1..15};do test -s "$work/invite" && break; sleep 1; done
test -s "$work/invite" || { docker logs "$name-fleet"; exit 1; }
if [[ ${ISLET_NATIVE_LAB:-0} == 1 ]]; then
 source tests/native-lab.sh
else
docker run -d "${common[@]}" --name "$name-target" --network-alias target -v "$PWD/tests/agent-tcp.py:/probe.py:ro" "$base" python /probe.py listen 0.0.0.0 8080 >/dev/null
# Exercise the actual one-shot Compose claim. Invalid codes must not persist identity.
sed -e '/^name:/d' -e '/^  state:$/a\    name: '"$name"'-server-state' \
 -e '/^    environment:$/a\      SSL_CERT_FILE: /lab.crt' \
 -e '/^    volumes:$/a\      - ./ca.crt:/lab.crt:ro\n      - ./fleet.py:/opt/islet/fleet.py:ro' \
 -e 's|./credentials/server:|./server:|' docker/agent/compose.server.yaml >"$work/claim.yaml"
claim(){
  NODE_NAME=lab CONTROL_URL="$url" APP_NETWORK="$name" TCP_SERVICES='18443=target:8080,19090=target:8080' \
  docker compose -p "$name" -f "$work/claim.yaml" run --rm -T --no-deps -v "$work/server:/claim:rw" agent claim
}
docker run --rm --network none -v "$work/server:/keys" "$base" chown 65532:65532 /keys
if echo 'ABCD-EFGH-2345' | claim; then exit 1; else test "$?" = 42; fi
test ! -f "$work/server/auth.key"
claim <"$work/invite" >"$work/output"
docker run --rm --network none -v "$work/server:/keys" "$base" chown "$(id -u):$(id -g)" /keys
server(){
  docker run -d "${common[@]}" --name "$name-server" --cap-drop ALL --read-only --security-opt=no-new-privileges:true \
    --tmpfs /tmp -v "$work/fleet.py:/opt/islet/fleet.py:ro" -v "$name-server-state:/state" -v "$work/server:/credentials:ro" \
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
host=$(check|python3 -c 'import sys,json; print(json.load(sys.stdin)["addresses"][0])')
fi
for node in owner guest; do docker cp tests/agent-tcp.py "$name-$node:/probe.py"; done
wait_stage(){
 for i in {1..55};do
   if docker logs "$name-fleet" 2>&1|grep -q "$1 verified"; then return;fi
   test "$(docker inspect -f '{{.State.Running}}' "$name-fleet")" = true || break
   sleep 1
 done
 docker logs "$name-fleet"; docker logs "$name-server"; exit 1
}
wait_stage allow
# Policy writes finish before clients receive the new route.
for i in {1..12}; do
  if docker exec "$name-owner" python /probe.py allow "$host" 18443 2>"$work/allow.err"; then break; fi
  if [[ $i == 12 ]];then cat "$work/allow.err"; exit 1; fi
  sleep 1
done
docker exec "$name-owner" python /probe.py deny "$host" 19090
docker exec "$name-guest" python /probe.py deny "$host" 18443
if [[ ${ISLET_NATIVE_LAB:-0} == 1 ]]; then
 docker cp tests/udp-echo.py "$name-server:/udp.py"
 docker cp tests/udp-echo.py "$name-owner:/udp.py"
 docker exec -d "$name-server" python /udp.py listen "$host" 18443
 docker exec -d "$name-owner" python /udp.py listen 100.64.0.1 18444
 sleep 1
 docker exec "$name-owner" python /udp.py allow "$host" 18443
 docker exec "$name-server" python /udp.py allow 100.64.0.1 18444
 docker exec "$name-server" python /engine/isletctl resolve lab-owner
 docker exec "$name-guest" python /probe.py deny "$host" 45174
 if [[ -n ${ISLET_TEST_BINARY:-} ]];then
  docker cp "$ISLET_TEST_BINARY" "$name-owner:/tmp/check"
  docker exec -e ISLET_LAB_SERVER="$host" "$name-owner" /tmp/check -test.run "^TestLabTransport$" -test.v
 fi
 client later 1
 docker cp tests/agent-tcp.py "$name-later:/probe.py"
 docker cp tests/udp-echo.py "$name-later:/udp.py"
 docker exec "$name-later" python /udp.py deny "$host" 18443
 docker exec "$name-later" python /probe.py allow "$host" 18443
 docker exec -d "$name-owner" python /probe.py listen 100.64.0.1 18444
 sleep 1
 docker exec "$name-server" python /probe.py allow 100.64.0.1 18444
fi
touch "$work/revoke"
wait_stage revoke
sleep 2
docker exec "$name-owner" python /probe.py deny "$host" 18443
if [[ ${ISLET_NATIVE_LAB:-0} == 1 ]]; then
 docker exec "$name-server" python /probe.py deny 100.64.0.1 18444
 docker exec "$name-later" python /probe.py deny "$host" 18443
 docker exec "$name-owner" python /udp.py deny "$host" 18443
 docker exec "$name-server" python /udp.py deny 100.64.0.1 18444
 touch "$work/remove"
 wait_stage remove
fi
echo 'Managed enrollment, health, scoped access and revocation OK'
