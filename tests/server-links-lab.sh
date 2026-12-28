# No host ports. This lab starts two TUN nodes and one mapped Docker target.
docker cp server/policy.json "$name-control:/tmp/base.json"
hs policy set -f /tmp/base.json
hs apikeys create -e 10m >"$work/api"
docker run -d --user "$(id -u):$(id -g)" --pull=never --name "$name-fleet" --network "$name" \
 -e NODE_EXTRA_CA_CERTS=/work/ca.crt -e ORIGIN="$url" -v "$work:/work" \
 -v "$PWD/server/devices:/src/server/devices:ro" -v "$PWD/tests/server-links-lab.mjs:/src/tests/server-links-lab.mjs:ro" \
 node:22.17.0-alpine3.22 node /src/tests/server-links-lab.mjs >/dev/null
stage(){
 for i in {1..45}; do
  if test -s "$work/$1";then return;fi
  test "$(docker inspect -f '{{.State.Running}}' "$name-fleet")" = true || break
  sleep 1
 done
 docker logs "$name-fleet";exit 1
}
for role in app storage;do
 stage "join-$role"
 docker run -d "${common[@]}" --name "$name-$role" --cap-add NET_ADMIN --device /dev/net/tun \
    -v "$PWD/.cache/linux-engine:/engine:ro" -v "$PWD/tests/agent-tcp.py:/tcp.py:ro" -v "$PWD/tests/udp-echo.py:/udp.py:ro" "$base" \
    /engine/tailscaled --no-logs-no-support --statedir=/tmp/engine >/dev/null
 docker cp "$work/$role.key" "$name-$role:/tmp/key"
 docker exec "$name-$role" /engine/tailscale up --hostname="$role" --login-server="$url" --auth-key=file:/tmp/key --netfilter-mode=off --timeout=25s
 docker exec "$name-$role" rm /tmp/key
 address=$(docker exec "$name-$role" /engine/tailscale ip -4)
 docker exec -d "$name-$role" python /tcp.py listen "$address" 18080
 docker exec -d "$name-$role" python /udp.py listen "$address" 18081
 touch "$work/ack-join-$role"
done
stage join-server
mkdir "$work/server"
install -m444 "$work/server.key" "$work/server/auth.key"
docker run -d "${common[@]}" --name "$name-target" --network-alias target -v "$PWD/tests/agent-tcp.py:/probe.py:ro" "$base" python /probe.py listen 0.0.0.0 8080 >/dev/null
docker run -d "${common[@]}" --name "$name-server" --cap-drop ALL --read-only --security-opt=no-new-privileges:true \
 --tmpfs /tmp -v "$name-server-state:/state" -v "$work/server:/credentials:ro" -e NODE_NAME=server -e CONTROL_URL="$url" \
 -e ROLE=server -e TCP_SERVICES='18443=target:8080' "$image" >/dev/null
for i in {1..35};do
 if docker exec "$name-server" python /opt/islet/agent.py health 2>/dev/null;then break;fi
 sleep 1
done
docker exec "$name-server" python /opt/islet/agent.py check
touch "$work/ack-join-server"
docker cp tests/agent-tcp.py "$name-guest:/tcp.py"
tcp(){ docker exec "$name-$1" python /tcp.py "$2" "$3" "$4"; }
udp(){ docker exec "$name-$1" python /udp.py "$2" "$3" 18081; }
stage oneway
sleep 3
tcp app allow 100.64.0.4 18080
udp app allow 100.64.0.4
tcp app allow 100.64.0.5 18443
tcp guest deny 100.64.0.5 18443
tcp storage deny 100.64.0.3 18080
udp storage deny 100.64.0.3
touch "$work/ack-oneway"
stage reverse
sleep 3
tcp storage allow 100.64.0.3 18080
tcp app deny 100.64.0.4 18080
udp app allow 100.64.0.4
tcp app deny 100.64.0.5 18443
touch "$work/ack-reverse"
stage clean
sleep 3
tcp storage deny 100.64.0.3 18080
touch "$work/ack-clean"
test "$(docker wait "$name-fleet")" = 0
echo 'SERVER_LINKS_OK actual TCP/UDP, mapped Docker, direction, authorization and removal'
