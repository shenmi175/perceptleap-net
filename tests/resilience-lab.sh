# Sourced by agent-lab.sh only inside a fresh, internal-only Docker network.
# A real Linux TUN, two physical-network namespaces, one synthetic TCP
# stream, one controller and a standalone Go monitor. No host routing edits.
test -x .cache/agent/isletlink-agent
gap=${ISLET_GAP_SECONDS:-10}
cycles=${ISLET_ROAM_CYCLES:-1}
[[ $gap =~ ^[0-9]{1,2}$ && $gap -le 15 && $cycles =~ ^[1-6]$ ]] || exit 2
cleanup_roam(){
 cleanup
 docker network rm "$name-roam" >/dev/null 2>&1 || true
}
trap cleanup_roam EXIT
lab_network "$name-roam" 16
client owner 1
client guest 1
for node in owner guest;do
 docker cp tests/path-stream.py "$name-$node:/tmp/test.py"
 docker exec "$name-$node" rm /tmp/key
done
inside(){ docker exec "$name-owner" "$@"; }
info(){ inside /tmp/isletlink-agent container-status; }
ts(){ inside /engine/tailscale "$@"; }
online(){
 local mode=$1
 for i in {1..65};do
  if report=$(info 2>/dev/null) && python3 -c 'import json,sys,time
m=json.loads(sys.argv[2])
if abs(time.time()-m["sampleAt"]/1000)>12:sys.exit(1)
ok={"up":m["live"] and not m["storageError"],
    "preserved":not m["live"] and m["issue"].get("code")=="control" and m["issue"].get("action")=="preserve" and
     m["continuity"]["receiving"] and m["points"]>=2 and m["recoveries"]==0,
    "down":not m["live"] and not m["issue"].get("code") and not m["continuity"]["receiving"] and not m["points"]}
sys.exit(0 if ok[sys.argv[1]] else 1)' "$mode" "$report";then
    echo "$mode $report";return
  fi
  sleep 2
 done
 echo "Expected $mode";info;return 1
}
start_agent(){
 docker exec -d -e CONTROL_URL="$url" -e ISLET_HISTORY=1 "$name-owner" \
  sh -c 'echo $$ >/tmp/observer.pid;exec /tmp/isletlink-agent container >/tmp/observer.log 2>&1'
}
restart_control(){
 docker exec -d "$name-control" sh -c 'echo $$ >/tmp/hs.pid; exec hs -c /tmp/config.yaml serve >/tmp/server.log 2>&1'
 for i in {1..20};do hs nodes list -o json >/dev/null 2>&1 && return;sleep 1;done
 return 1
}
# Leave the simulated WAN address bound while the controller is offline.
# Releasing it lets Docker assign the TLS origin to the rebooting client.
stop_control(){
 docker exec "$name-control" sh -ec '
 pid=$(cat /tmp/hs.pid)
 test "$(readlink /proc/$pid/exe)" = /usr/bin/hs || test "$(readlink /proc/$pid/exe)" = /bin/hs
 kill -TERM "$pid"
 for i in $(seq 1 20);do
    test -e "/proc/$pid/exe" || exit 0
    sleep 1
 done
 exit 1'
}
identity(){
 ts status --json|python3 -c 'import sys,json
s=json.load(sys.stdin)["Self"]
print(s["ID"],*s["TailscaleIPs"])'
}
progress(){
 local prev
 prev=$(wc -l <"$work/stream")
 for i in {1..50};do
  kill -0 "$stream" || return 1
  if [[ $(wc -l <"$work/stream") -gt $((prev+2)) ]];then tail -1 "$work/stream";return;fi
  sleep 1
 done
 return 1
}
# iproute2 executes only inside the disposable client namespace.
mkdir "$work/lib"
cp -L /usr/sbin/ip "$work/lib/"
ldd /usr/sbin/ip|awk '/=> \// {print $3}'|while read -r f;do cp -L "$f" "$work/lib/";done
cp -L /lib64/ld-linux-x86-64.so.2 "$work/lib/ld"
docker cp "$work/lib" "$name-owner:/tmp/lib"
route(){ inside /tmp/lib/ld --library-path /tmp/lib /tmp/lib/ip route "$@"; }
docker cp .cache/agent/isletlink-agent "$name-owner:/tmp/isletlink-agent"
inside sh -c 'ln -s /var/run/tailscale/tailscaled.sock /tmp/engine.sock; ln -s /engine/tailscale /usr/local/bin/tailscale'
start_agent
online up
original=$(identity)
target=$(docker exec "$name-guest" /engine/tailscale ip -4)
docker exec -d "$name-guest" python /tmp/test.py listen "$target"
ts ping --c=5 --timeout=3s "$target"
inside python /tmp/test.py send "$target" "$((hold+600))" "${ISLET_STREAM_INTERVAL:-1}" >"$work/stream" &
stream=$!
progress
stop_control
online preserved
if ((hold>15));then
 begin=$SECONDS
 mark=0
 while ((SECONDS-begin<hold));do
   wait_for=$((hold-SECONDS+begin))
   sleep "$((wait_for>300?300:wait_for))"
   kill -0 "$stream"
   count=$(wc -l <"$work/stream")
   ((count>mark))
   mark=$count
   tail -1 "$work/stream"
   online preserved
   inside sh -ec 'p=$(cat /tmp/observer.pid); date -u; grep -E "VmRSS|Threads" /proc/$p/status; ls /proc/$p/fd|wc -l; du -sk /state/isletlink'
 done
 echo "Control service remained unavailable for $((SECONDS-begin)) seconds after detection"
fi
progress
online preserved
restart_control
online up
progress
echo 'Control outage: preserved live transfers without active recovery'
# Keep exactly the same controller TLS name. Move its old IP to a /32
# route via the controller's new interface, within this namespace only.
for node in control guest;do docker network connect "$name-roam" "$name-$node";done
new_router=$(docker inspect --format "{{(index .NetworkSettings.Networks \"$name-roam\").IPAddress}}" "$name-control")
for ((cycle=1;cycle<=cycles;cycle++));do
  echo "Roaming cycle $cycle of $cycles"
  docker network connect "$name-roam" "$name-owner"
  route replace "$ip/32" via "$new_router"
  docker network disconnect "$name" "$name-owner"
  route get "$ip" |grep -F "$new_router"
  progress
  online up
  test "$(identity)" = "$original"
  echo 'Roam: TCP on new physical interface, stable private identity'
  # Remove the temporary route before Docker can attach its covering subnet.
  route del "$ip/32"
  docker network connect "$name" "$name-owner"
  docker network disconnect "$name-roam" "$name-owner"
  progress
  online up
  test "$(identity)" = "$original"
done
if ((gap));then
 # Drop all physical links just for the disposable owner. Keep the same
 # userspace process, TCP connection and both ends' private identities.
 docker network disconnect "$name" "$name-owner"
 sleep "$gap"
 docker network connect "$name" "$name-owner"
 progress
 online up
 test "$(identity)" = "$original"
 echo "Recovered after losing all uplinks for $gap s without reopening TCP"
fi
inside touch /tmp/finish
wait "$stream"
tail -1 "$work/stream"
# Start the original engine before the controller is ready. No auth key,
# no logged-in desktop and no command to force the tunnel up.
stop_control
docker restart -t 3 "$name-owner" >/dev/null
start_agent
sleep 14
restart_control
online up
test "$(identity)" = "$original"
inside python -c 'import socket,sys
with socket.create_connection((sys.argv[1],24821),timeout=12) as c:
 c.sendall(b"recovered")
 assert c.recv(9,socket.MSG_WAITALL)==b"recovered"' "$target"
echo 'Cold engine recovered same identity and new TCP exchange without a key'
ts down
online down
docker restart -t 3 "$name-owner" >/dev/null
start_agent
sleep 18
online down
ts status --json|python3 -c 'import sys,json; assert json.load(sys.stdin)["BackendState"]=="Stopped"'
echo 'Explicit disconnect preserved across engine and monitor restart'
echo RESILIENCE_OK
