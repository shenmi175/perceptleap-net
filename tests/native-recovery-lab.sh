# Sourced by fleet-lab.sh only. A restart policy emulates the native service
# manager. All processes and the test TUN are confined to this lab container.
native_identity(){
 docker exec "$name-server" python /engine/isletctl status | python3 -c '
import json,sys
s=json.load(sys.stdin)
if not s["synchronized"]: sys.exit(1)
print(s["id"],*s["addresses"])'
}
before=$(native_identity)
docker exec "$name-server" test ! -f /var/lib/isletlink-native/enroll.key
docker update --restart=on-failure:2 "$name-server" >/dev/null
echo "Pausing isolated native engine at $(date -u +%FT%TZ)"
docker exec -i "$name-server" python - <<'PY'
import signal,os
from pathlib import Path
children = Path('/proc/1/task/1/children').read_text().split()
engines = [int(pid) for pid in children
           if os.readlink('/proc/'+pid+'/exe') == '/engine/tailscaled']
assert len(engines) == 1
os.kill(engines[0], signal.SIGSTOP)
PY
recovered=0
for n in {1..100}; do
 count=$(docker inspect --format '{{.RestartCount}}' "$name-server")
 [[ $count -le 1 ]] || break
 if [[ $count == 1 ]] && after=$(native_identity 2>/dev/null);then
  test "$before" = "$after"
  recovered=1
  break
 fi
 sleep 2
done
if [[ $recovered != 1 ]];then echo "Native engine did not recover in one restart"; exit 1; fi
docker exec "$name-server" test ! -f /var/lib/isletlink-native/enroll.key
native_listen
docker exec "$name-owner" python /probe.py allow "$host" 18443
docker exec "$name-owner" python /probe.py deny "$host" 19090
docker exec "$name-guest" python /probe.py deny "$host" 18443
echo "NATIVE_RECOVERY_OK $(date -u +%FT%TZ) one restart, same dual-stack identity, permissions unchanged."
