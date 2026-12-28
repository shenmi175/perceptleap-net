# Sourced inside tests/agent-lab.sh only. Select the two child processes
# in this test container by exact command, never by host pid or name.
app_run(){ docker exec "$name-app" "$@"; }
children(){
  app_run python -c 'import os,sys,signal
from pathlib import Path
wanted = [b"/usr/local/bin/isletlink-agent",b"container"]
found = {}
for p in Path("/proc").glob("[0-9]*"):
    try:
        args = (p / "cmdline").read_bytes().split(b"\0")
        if args[:-1] == wanted: found["observer"] = int(p.name)
        if args[:2] == [b"tailscaled",b"--no-logs-no-support"]: found["engine"] = int(p.name)
    except FileNotFoundError:
        pass
assert set(found) == {"engine","observer"},found
if sys.argv[1] == "terminate-monitor": os.kill(found["observer"],signal.SIGTERM)
if sys.argv[1] == "pause-engine": os.kill(found["engine"],signal.SIGSTOP)
print(found["engine"],found["observer"])' "$1"
}
# Test with enrolled state only. No single-use key is left in this container.
test ! -f "$work/app-creds/auth.key"
read -r pid observer < <(children terminate-monitor)
probe owner allow "$app4" 443
for n in {1..40}; do
 if before=$(children read 2>/dev/null);then
  read -r now current <<<"$before"
  test "$now" = "$pid"
  if [[ $current != "$observer" ]] && app_run python /opt/islet/agent.py health;then break;fi
 fi
 sleep 1
done
test "$current" != "$observer"
test "$(info app)" = "$app"
probe owner allow "$app4" 443
echo 'Observer recovered independently. Same engine, address and HTTPS.'
# A non-responsive engine should be recovered by the orchestrator without
# consuming an enrollment credential. Only this lab container has this rule.
docker update --restart=on-failure:2 "$name-app" >/dev/null
children pause-engine >/dev/null
ok=0
for n in {1..110}; do
 count=$(docker inspect --format '{{.RestartCount}}' "$name-app")
 [[ $count -le 1 ]] || break
 if [[ $count == 1 ]] && app_run python /opt/islet/agent.py health 2>/dev/null;then ok=1;break;fi
 sleep 2
done
if [[ $ok != 1 ]];then docker logs "$name-app";exit 1;fi
test "$(info app)" = "$app"
probe owner allow "$app4" 443
probe guest deny "$app4" 443
echo 'ENGINE_RECOVERY_OK. One automatic restart, same identity, HTTPS, guest denied.'
