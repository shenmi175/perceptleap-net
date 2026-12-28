# Isolated clients on one control site, same network, same application.
# Both address families receive the very same 443 policy.
[[ $managed == 0 && ${ISLET_NAS_ALIAS:-} == static ]]
rounds=${ISLET_IDLE_ROUNDS:-24}
blocks=1
if [[ ${ISLET_IDLE_ROTATE:-0} == 1 ]];then
 [[ ${ISLET_IDLE_SERVER_WARM:-0} != 1 ]] || exit 2
 blocks=4
fi
[[ $rounds =~ ^[1-9][0-9]?$ && $hold -gt $((rounds*blocks*170)) ]] || exit 2
idle_cleanup(){
 docker rm -f "$name-warm4" "$name-warm6" >/dev/null 2>&1 || true
 cleanup_gateway
}
trap idle_cleanup EXIT
for client_name in later warm4 warm6;do client "$client_name" 1;done
policy_nas '{"action":"accept","proto":"tcp","src":["100.64.0.1","fd7a:115c:a1e0::1","100.64.0.4","fd7a:115c:a1e0::4","100.64.0.5","fd7a:115c:a1e0::5","100.64.0.6","fd7a:115c:a1e0::6"],"dst":["tag:islet-server-nas:443"]}'
sleep 3
probe_nas guest deny
docker cp "$name-owner:/tmp/expected" "$work/expected"
# Experiment only. Direct probes to two disposable, authorized test peers.
# No reverse business port is opened. The two controls remain completely idle.
warm=check
if [[ ${ISLET_IDLE_SERVER_WARM:-0} == 1 ]];then
 warm=server
 docker exec -i "$name-server" python -u - "$rounds" <<'LAB' &
import json, subprocess, sys, time
cmd = ["tailscale", "--socket=/tmp/engine.sock"]
targets = ["100.64.0.5", "100.64.0.6"]
def probe():
    state = json.loads(subprocess.check_output(cmd + ["status", "--json"], timeout=6))
    assert state["Self"]["DNSName"] == "nas.mesh.example.com."
    results = []
    for ip in targets:
        peer, = [p for p in state["Peer"].values() if ip in p["TailscaleIPs"] and p["Online"] and p["InNetworkMap"]]
        assert peer["DNSName"] in {"lab-warm4.mesh.example.com.", "lab-warm6.mesh.example.com."}
        status = subprocess.run(cmd + ["ping", "--tsmp", "--timeout=3s", "--c=1", ip],
            timeout=7, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        results.append(status.returncode)
    print(time.strftime("%FT%TZ",time.gmtime()), "Server path checks", *results)
    return results
for _ in range(int(sys.argv[1])*4):
    time.sleep(45)
    probe()
LAB
 probe_pid=$!
fi
clients=(owner later warm4 warm6)
variants=(cold4 cold6 "${warm}4" "${warm}6")
for client_name in "${clients[@]}";do
 docker cp tests/nas-idle.py "$name-$client_name:/idle.py"
 if [[ $client_name != owner ]];then
  docker cp "$work/private-ca.crt" "$name-$client_name:/tmp/private-ca.crt"
  docker cp "$work/expected" "$name-$client_name:/tmp/expected"
 fi
done
failed=0
# In a crossover run every client tries each of the four variants.
# The service, access rules, addresses and clients stay in place.
for ((block=0;block<blocks;block++));do
 echo "IDLE_BLOCK $((block+1))"
 pids=()
 for index in "${!clients[@]}";do
  client_name=${clients[index]}
  variant=${variants[(index+block)%4]}
  echo "Assignment $client_name $variant"
  docker exec -e LAB_DOMAIN="$domain" "$name-$client_name" python /idle.py "$variant" "$rounds" 150 &
  pids+=("$!")
 done
 for p in "${pids[@]}";do wait "$p" || failed=1;done
done
if [[ -n ${probe_pid:-} ]];then kill -0 "$probe_pid" 2>/dev/null || failed=1;fi
echo "IDLE_LAB_DONE status=$failed"
exit "$failed"
