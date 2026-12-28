#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"
usage() {
    echo "Usage: ./deploy.sh [plan|control|devices|rotation|all|check]"
    echo "plan only renders files locally. all updates both services; it never initializes policy or changes Authentik."
}
mode=${1:-plan}
case "$mode" in
    -h|--help) usage; exit 0 ;;
    plan|control|devices|rotation|all|check) ;;
    *) usage >&2; exit 2 ;;
esac
if [[ -f configure.py ]]; then
    python3 configure.py
    exec .local/deploy.sh "$mode"
fi
test -f .configured || { echo "Run ./deploy.sh from the repository root" >&2; exit 1; }
remote() { ssh -o StrictHostKeyChecking=yes net-host "$@"; }
if [[ $mode == plan ]]; then
    usage
    echo "Network: https://net.example.com  Identity: https://auth.example.com"
    echo "Review server/config.yaml and server/devices/compose.yaml in .local/ before deploying."
    exit 0
fi
control=/opt/perceptleap-net
devices=/opt/isletlink-devices
if [[ $mode == rotation ]]; then
    tar -C server/devices -cf - rotation.py rotation.sh | remote 'set -eu; cd /opt/isletlink-devices
      stage=$(mktemp -d ./rotation.XXXXXXXX)
      tar -C "$stage" --no-same-owner -xf -
      bash "$stage/rotation.sh" "$stage"'
    exit 0
fi
if [[ $mode == check ]]; then
    checksum() { printf '%s  %s\n' "$(sha256sum | cut -d' ' -f1)" "$1"; }
    {
        for file in compose.yaml config.yaml; do checksum "$control/$file" < "server/$file"; done
        cat server/http.conf server/https.conf | checksum /etc/nginx/conf.d/perceptleap-net.conf
        checksum "$devices/compose.yaml" < server/devices/compose.yaml
        checksum /etc/nginx/isletlink/devices-net.conf < server/devices/location.conf
        for file in server/devices/{audit,catalog,fleet,groups,peers,retire,policy,backup,discovery,http,messages,inventory,main,pairing,session}.mjs; do checksum "$devices/app/${file##*/}" < "$file"; done
    } | remote 'sha256sum -c -'
    pin=$(remote 'set -eo pipefail; openssl pkey -in /opt/isletlink-devices/data/site-key.pem -pubout -outform DER | sha256sum | cut -d" " -f1')
    [[ $pin =~ ^[0-9a-f]{64}$ ]]
    node - "$pin" <<'JS'
const {discover}=require('../desktop/discovery')
;(async()=>{
  const site=await discover('net.example.com',process.argv[2])
  if(site.issuer!=='https://auth.example.com')throw Error('Wrong identity server')
  for(const [path,status] of [['/health',200],['/_islet/devices/health',200],['/api/v1/node',404],['/_islet/devices/v1',401]]){
    const options=path.endsWith('/v1')?{method:'POST',headers:{'Content-Type':'application/json','X-Islet-Client':'desktop'},body:'{"action":"list"}'}:{}
    const res=await fetch(site.server+path,{...options,redirect:'manual',signal:AbortSignal.timeout(8000)})
    if(res.status!==status)throw Error(path+' returned '+res.status)
    console.log(path,status)
  }
  console.log('SHA256',site.fingerprint,site.enrolled?'enrolled':'first device required')
})().catch(e=>{console.error(e.message);process.exitCode=1})
JS
    exit 0
fi
if [[ $mode == devices || $mode == all ]]; then
    # Ship only the lockfile-resolved JS dependencies. Never include .env, data or secrets.
    (cd server/devices && npm ci --omit=dev --ignore-scripts --no-audit --no-fund)
fi
if [[ $mode == control || $mode == all ]]; then
    tar -C server -cf - compose.yaml config.yaml http.conf https.conf install.sh policy.json bootstrap.sh |
        remote 'set -eu; mkdir -p /opt/perceptleap-net; cd /opt/perceptleap-net
        test -s secrets/oidc || { echo "Missing secrets/oidc" >&2; exit 1; }
        if test -f config.yaml; then
            backup=$(mktemp -d ./backup-control.XXXXXXXX)
            cp -p config.yaml compose.yaml "$backup/"
            if test -f /etc/nginx/conf.d/perceptleap-net.conf; then cp /etc/nginx/conf.d/perceptleap-net.conf "$backup/"; fi
            echo "Control backup: $backup"
        fi
        tar --no-same-owner -xf -
        bash install.sh
        if test -n "${backup:-}"; then
            touch "$backup/.completed"
            find . -maxdepth 2 -type f -path "./backup-control.????????/.completed" -printf "%T@ %h\n" |
              sort -rn | tail -n +4 | cut -d" " -f2 | while read -r old; do
                case "$old" in ./backup-control.????????)
                  test ! -L "$old" && test -f "$old/.completed" && rm -rf -- "$old";;
                esac
              done
        fi'
fi
if [[ $mode == devices || $mode == all ]]; then
    (cd server/devices && tar -cf - install.sh compose.yaml location.conf package.json package-lock.json node_modules audit.mjs catalog.mjs fleet.mjs groups.mjs peers.mjs retire.mjs policy.mjs backup.mjs discovery.mjs http.mjs messages.mjs inventory.mjs main.mjs pairing.mjs session.mjs) |
        remote 'set -eu; install -d -m700 /opt/isletlink-devices; cd /opt/isletlink-devices
        stage=$(mktemp -d ./stage.XXXXXXXX)
        tar -C "$stage" --no-same-owner -xf -
        bash "$stage/install.sh" "$stage"'
fi
