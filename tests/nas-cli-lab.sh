#!/usr/bin/env bash
# Exercise the exact shipped commands with a local-only controller path.
set -euo pipefail
export ISLETLINK_LANG=en
cd "$(dirname "$0")/.."
source tests/lab-network.sh
name=islet-$(cat /proc/sys/kernel/random/uuid)
dir=$(mktemp -d)
project=islet-gateway-$name-edge
cleanup(){
  "$dir/nasctl" down >/dev/null 2>&1 || true
  docker rm -f "$name-app" "$name-conflict" >/dev/null 2>&1 || true
  docker network rm "$name-app" "$name-edge" >/dev/null 2>&1 || true
  docker volume rm "${project}_pki" >/dev/null 2>&1 || true
  rm -rf "$dir"
}
trap cleanup EXIT
lab_network "$name-edge" 16
lab_network "$name-app" 32
if [[ ${ISLET_TRIAL_NAS:-0} == 1 ]];then
 trial="dist/$(node -p "require('./desktop/package.json').version")"
 (cd "$trial"; sha256sum --quiet -c SHA256SUMS.all)
 tar -xzf "$trial/IsletLink-NAS-HTTPS.tar.gz" --strip-components=1 -C "$dir"
 (cd "$dir"; sha256sum --quiet -c SHA256SUMS)
 echo 'Using nasctl from trial archive'
else
 cp docker/nas/{nasctl,compose.yaml,Caddyfile,example.env} "$dir/"
fi
sed "s/=my-app/=$name-app/;s/=islet-edge/=$name-edge/;s/example.com/test.org/" "$dir/example.env" >"$dir/.env"
ctl(){ "$dir/nasctl" "$@"; }
ctl plan
if ctl check;then exit 1;fi
backend(){
 docker run -d --pull=never --read-only --cap-drop ALL --network "$name-$1" --network-alias web \
   --name "$name-$2" python:3.10-slim-bookworm python -m http.server 8080 >/dev/null
}
backend app app
backend edge conflict
if ctl check;then exit 1;fi
docker rm -f "$name-conflict" >/dev/null
ctl check
ctl up
ctl status | tee "$dir/status"
grep -Fq 'Gateway TLS OK' "$dir/status"
grep -Fq 'Expire date:' "$dir/status"
# The gateway's local probe must not call the application.
if docker logs "$name-app" 2>&1 | grep -q gateway-health;then exit 1;fi
for i in {1..25};do if ctl ca >"$dir/root.crt";then break;fi; sleep 1;done
openssl x509 -noout -subject -checkend 3600 -in "$dir/root.crt"
curl_gateway(){
 docker run -i --pull=never --network "$name-edge" --read-only --cap-drop ALL \
  -v "$dir/root.crt:/ca.crt:ro" python:3.10-slim-bookworm python - <<'PY'
import socket,ssl
ctx = ssl.create_default_context(cafile='/ca.crt')
with socket.create_connection(('islet-gateway',8443),timeout=8) as sock:
 with ctx.wrap_socket(sock,server_hostname='nas.mesh.test.org') as tls:
  tls.sendall(b'GET / HTTP/1.1\r\nHost: nas.mesh.test.org\r\nConnection: close\r\n\r\n')
  status = tls.makefile().readline().strip()
  print(status)
  assert ' 200 ' in status
PY
}
curl_gateway
ctl check
ctl down
ctl up
ctl ca >"$dir/after.crt"
cmp "$dir/root.crt" "$dir/after.crt"
curl_gateway
echo NAS_CLI_OK
