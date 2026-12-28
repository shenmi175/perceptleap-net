# Sourced in the internal-only agent lab. nft runs only in the client namespace.
client owner 1
client guest 1
mkdir "$work/lib"
cp -L /usr/sbin/nft "$work/lib/"
ldd /usr/sbin/nft|awk '/=> \// {print $3}'|while read -r f;do cp -L "$f" "$work/lib/";done
cp -L /lib64/ld-linux-x86-64.so.2 "$work/lib/ld"
docker cp "$work/lib" "$name-owner:/tmp/lib"
nft_lab(){ docker exec -i "$name-owner" /tmp/lib/ld --library-path /tmp/lib /tmp/lib/nft -f -; }
tslab(){ docker exec "$name-owner" /engine/tailscale "$@"; }
for node in owner guest;do docker cp tests/path-stream.py "$name-$node:/tmp/test.py";done
host=$(docker exec "$name-guest" /engine/tailscale ip -4)
docker exec -d "$name-guest" python /tmp/test.py listen "$host"
waitpath(){
 for i in {1..50};do
   out=$(tslab ping --c=1 --timeout=2s "$host" 2>&1 || true)
   if [[ $out == *'pong from'* ]];then
    if [[ $1 == relay && $out == *'DERP('* || $1 == direct && $out != *'DERP('* && $out == *' via '* ]];then echo "$1 $out";return 0;fi
   fi
   sleep 1
 done
 echo "Missing $1, last $out";return 1
}
waitpath direct
docker exec "$name-owner" python /tmp/test.py send "$host" "$((hold+600))" "${ISLET_STREAM_INTERVAL:-0.5}" >"$work/stream" &
stream=$!
progress(){
 local old=$(wc -l <"$work/stream")
 for i in {1..55};do
  if [[ $(wc -l <"$work/stream") -gt $((old+2)) ]];then tail -1 "$work/stream";return 0;fi
  kill -0 "$stream" || return 1
  sleep 1
 done
 return 1
}
progress
nft_lab <<'RULES'
table inet lab {
 chain outbound {
  type filter hook output priority 0; policy accept;
  oifname "eth0" meta l4proto udp drop
 }
 chain inbound {
  type filter hook input priority 0; policy accept;
  iifname "eth0" meta l4proto udp drop
 }
}
RULES
waitpath relay
progress
echo 'delete table inet lab' | nft_lab
waitpath direct
progress
docker pause "$name-control" >/dev/null
progress
docker unpause "$name-control" >/dev/null
# Retain one connection throughout the soak. Samples come from disposable
# engines, without metrics or packet captures from the host.
watch_stream(){
 local until=$((SECONDS+$1)) last=0
 while ((SECONDS<until)); do
   local left=$((until-SECONDS))
   sleep "$((left>300?300:left))"
   kill -0 "$stream" || { echo 'stream exited prematurely';return 1; }
   local current=$(wc -l <"$work/stream")
   if ((current<=last)); then echo 'stalled stream';return 1; fi
   last=$current
   tail -1 "$work/stream"
   for node in owner guest;do
    docker exec "$name-$node" python -c 'import sys,os,time
values=dict(x.split(":",1) for x in open("/proc/1/status") if ":" in x)
print(time.strftime("%FT%TZ",time.gmtime()),sys.argv[1],"RSS_KiB",values["VmRSS"].split()[0],"FDs",len(os.listdir("/proc/1/fd")),"threads",values["Threads"].strip())' "$node"
   done
 done
}
if ((hold>=1200)); then
 # DERP and controller share the lab host. Verify continuity over the
 # existing direct path while both are unavailable for five minutes.
 docker pause "$name-control" >/dev/null
 watch_stream 300
 progress
 docker unpause "$name-control" >/dev/null
 waitpath direct
 watch_stream "$((hold-300))"
else
 watch_stream "$hold"
fi
waitpath direct
progress
docker exec "$name-owner" touch /tmp/finish
wait "$stream"
tail -1 "$work/stream"
echo STREAM_OK
