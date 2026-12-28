# Docker server only. Run against the new synthetic NAS and its disposable volume.
keepalive(){ docker exec "$name-server" python /opt/islet/agent.py keepalive "$1"; }
path_info(){
 local status
 status=$(keepalive status)
 echo "Path keeper $1 $status"
 python3 - "$1" "$status" <<'PY'
import json,sys
stage=sys.argv[1]
m=json.loads(sys.argv[2])
assert set(m)=={"enabled","active","sent","answered"}
assert m["active"] in (0,1) and 0<=m["answered"]<=m["sent"]
if stage=="off":
    assert not m["enabled"] and not any(m.values())
elif stage=="ready":
    assert m["enabled"] and m["active"]==m["sent"]==0
elif stage=="withdrawn":
    assert m["enabled"] and m["active"]==0 and m["answered"]>0
else:
    assert m["enabled"] and m["active"]==1 and m["answered"]>0
PY
}
path_prepare(){
 path_info off
 keepalive on
 docker restart "$name-server" >/dev/null
 for i in {1..40};do
  if docker exec "$name-server" python /opt/islet/agent.py check > "$work/restarted" 2>/dev/null;then break;fi
  sleep 1
 done
 python3 -c 'import json,sys
m=json.load(open(sys.argv[2]))
s=json.loads(sys.argv[1])
assert m["ready"] and s["id"]==m["id"] and s["addresses"]==m["addresses"]' "$info" "$work/restarted"
 sleep 7
 path_info ready
}
path_activity(){
 for i in {1..32};do
   if keepalive status | python3 -c 'import json,sys;sys.exit(0 if json.load(sys.stdin)["answered"]>0 else 1)';then break;fi
   sleep 2
 done
 path_info active
}
wait_path_withdrawn(){
 # The monitor takes a new sample about every five seconds. The policy can
 # block both routes immediately, before the first post-change sample.
 local value
 for _ in {1..20};do
  value=$(keepalive status)
  if python3 -c 'import json,sys
s=json.loads(sys.argv[1])
sys.exit(0 if s["enabled"] and not s["active"] and s["answered"]>0 else 1)' "$value";then return 0;fi
  sleep 0.5
 done
 echo "Path list did not clear: $value" >&2
 return 1
}
path_revoked(){
 local begin=$SECONDS
 wait_path_withdrawn
 echo "Observed path list after denial in $((SECONDS-begin)) s"
 path_info withdrawn
 keepalive off
 path_info off
 echo 'KEEPALIVE_LIFECYCLE_OK'
}
# A real idle window with no application calls. Poll only the local counters.
path_quiet(){
 local begin=$SECONDS end=0 sent last state active answered
 [[ $hold -ge 1100 && $managed == 0 ]]
 while ((SECONDS-begin<=635));do
   state=$(keepalive status)
   read -r active sent answered <<<"$(python3 -c 'import sys,json
s=json.load(sys.stdin)
assert s["enabled"]
print(s["active"],s["sent"],s["answered"])' <<<"$state")"
   echo "Quiet interval $((SECONDS-begin)) s, active $active, sent $sent, answered $answered"
   if ((active==0));then end=$((SECONDS-begin));break;fi
   sleep 15
 done
 ((end>=480 && end<=650 && sent>=9 && sent<=14 && sent==answered))
 sleep 52
 last=$(keepalive status)
 python3 -c 'import sys,json
s=json.load(sys.stdin)
assert s["enabled"] and s["active"]==0 and s["sent"]==int(sys.argv[1])' "$sent" <<<"$last"
 probe_nas owner read
 sleep 9
 path_info active
 echo "IDLE_RETIREMENT_OK at $end seconds after first check"
}
