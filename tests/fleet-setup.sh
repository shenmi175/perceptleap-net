# Sourced by agent-lab.sh. Only the lab exposes the devices endpoint on a separate TLS port.
docker cp server/policy.json "$name-control:/tmp/base.json"
hs policy set -f /tmp/base.json
hs apikeys create -e 10m >"$work/api"
mkdir -m755 "$work/server"
sed 's/site.hostname, site.port/site.hostname, 8443/' docker/agent/fleet.py >"$work/fleet.py"
docker run -d --pull=never --name "$name-fleet" --network "container:$name-control" \
 -e LAB_NAS="${ISLET_MANAGED_NAS:-0}" -e LAB_DOMAIN="${domain:-}" -e NODE_EXTRA_CA_CERTS=/work/ca.crt -e ORIGIN="$url" -v "$work:/work" \
 -v "$PWD/desktop/pair-keys.js:/src/desktop/pair-keys.js:ro" -v "$PWD/server/devices:/src/server/devices:ro" -v "$PWD/tests/fleet-lab.mjs:/src/tests/fleet-lab.mjs:ro" \
 node:22.17.0-alpine3.22 node /src/tests/fleet-lab.mjs >/dev/null
for i in {1..15};do test -s "$work/invite" && break; sleep 1; done
test -s "$work/invite" || { docker logs "$name-fleet"; exit 1; }
# Exercise the actual one-shot Compose claim. Invalid codes must not persist identity.
prepare_claim(){
 sed -e '/^name:/d' -e '/^  state:$/a\    name: '"$name"'-server-state' \
 -e '/^    environment:$/a\      SSL_CERT_FILE: /lab.crt' \
 -e '/^    volumes:$/a\      - ./ca.crt:/lab.crt:ro\n      - ./fleet.py:/opt/islet/fleet.py:ro' \
 -e 's|./credentials/server:|./server:|' "${1:-docker/agent/compose.server.yaml}" >"$work/claim.yaml"
}
claim(){
  NODE_NAME="${1:-lab}" CONTROL_URL="$url" APP_NETWORK="$name" TCP_SERVICES="${2:-18443=target:8080,19090=target:8080}" \
  docker compose -p "$name" -f "$work/claim.yaml" run --rm -T --no-deps -v "$work/server:/claim:rw" agent claim
}
wait_stage(){
 for i in {1..55};do
   if docker logs "$name-fleet" 2>&1|grep -q "$1 verified"; then return;fi
   test "$(docker inspect -f '{{.State.Running}}' "$name-fleet")" = true || break
   sleep 1
 done
 docker logs "$name-fleet"; docker logs "$name-server"; exit 1
}
