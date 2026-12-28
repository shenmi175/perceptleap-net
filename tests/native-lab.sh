# Run the host entry point with a real TUN inside the isolated network namespace.
sed -e "s/'--timeout=45s'/'--netfilter-mode=off', '--timeout=45s'/" -e "s|+ host, tag=|+ host + ':8080', tag=|" native/isletctl >"$work/isletctl"
docker run -i "${common[@]}" --name "$name-server" --cap-add NET_ADMIN --device /dev/net/tun \
 -v "$PWD/native/VERSION:/engine/VERSION:ro" -v "$work/isletctl:/engine/isletctl:ro" -v "$work/fleet.py:/engine/fleet.py:ro" \
 -v "$PWD/.cache/linux-engine/tailscale:/engine/tailscale:ro" -v "$PWD/.cache/linux-engine/tailscaled:/engine/tailscaled:ro" \
 -v "$PWD/tests/agent-tcp.py:/probe.py:ro" "$base" sh -ec '
 mkdir -p /run/isletlink-native /var/lib/isletlink-native
 mkdir -p /etc/isletlink-native
 echo "1 100.64.0.1" >/etc/isletlink-native/check-peer
 cd /engine
 if [ ! -f /var/lib/isletlink-native/binding.json ]; then
   python -c "import runpy; runpy.run_path(\"isletctl\")[\"join\"](\"lab\")"
 fi
 exec python isletctl run' < <(printf '%s/%s\n' "$ip" "$(cat "$work/invite")") >"$work/out" 2>&1 &
sleep 1
for i in {1..55}; do
 if info=$(docker exec "$name-server" python /engine/isletctl status 2>/dev/null); then break; fi
 test "$(docker inspect -f '{{.State.Running}}' "$name-server")" = true || break
 sleep 1
done
if [[ -z $info ]];then cat "$work/out"|tail -18; docker logs "$name-fleet";exit 1;fi
host=$(python3 -c 'import sys,json;print(json.load(sys.stdin)["addresses"][0])' <<<"$info")
native_listen(){
 local port
 for port in 18443 19090; do
  docker exec -d "$name-server" python /probe.py listen "$host" "$port"
  docker exec "$name-server" python /probe.py allow "$host" "$port"
 done
}
native_listen
