#!/bin/bash
# Called over SSH by deploy.sh, inside /opt/isletlink-devices.
set -euo pipefail
stage=$1
[[ $stage =~ ^\./stage\.[a-zA-Z0-9]+$ && -f $stage/discovery.mjs ]]
control=/opt/perceptleap-net
route=/etc/nginx/isletlink/devices-net.conf
site=/etc/nginx/conf.d/perceptleap-net.conf
exec 9>.deploy.lock
flock -n 9
grep -Fq 'include /etc/nginx/isletlink/devices-*.conf;' "$site" || {
    echo "Deploy the current control template before the devices service." >&2; exit 1;
}
test -s "$control/secrets/oidc"
curl -fsS http://127.0.0.1:18780/health >/dev/null
docker compose -f "$stage/compose.yaml" config -q
install -d -m755 bridge
install -d -m700 -o 65432 -g 65432 data secrets
umask 077
if [[ -e secrets/oidc ]]; then
    cmp -s "$control/secrets/oidc" secrets/oidc || { echo "Review OIDC secret rotation first" >&2; exit 1; }
else
    install -o 65432 -g 65432 -m400 "$control/secrets/oidc" secrets/oidc
fi
if [[ ! -e secrets/headscale ]]; then
    temp=$(mktemp secrets/key.XXXXXXXX)
    (cd "$control" && docker compose exec -T headscale headscale apikeys create -e 90d) >"$temp"
    test -s "$temp"
    chown 65432:65432 "$temp"
    chmod 400 "$temp"
    mv "$temp" secrets/headscale
fi
test -s secrets/headscale
mkdir -m755 "$stage/app"
mv "$stage/"*.mjs "$stage/node_modules" "$stage/package"*.json "$stage/app/"
chmod -R a+rX "$stage/app"
backup=$(mktemp -d ./backup-devices.XXXXXXXX)
echo "Devices backup: $backup"
if [[ -f $route ]]; then cp -p "$route" "$backup/route"; fi
if [[ -f compose.yaml ]]; then
    cp -p compose.yaml "$backup/"
    test -d app
fi
route_changed=false
recover() {
    trap - ERR
    set +e
    echo "Restoring previous devices deployment from $backup" >&2
    if $route_changed; then
        if [[ -f $backup/route ]]; then cp -p "$backup/route" "$route"
        elif [[ -e $route ]]; then mv "$route" "$stage/failed-route"; fi
        nginx -t && systemctl reload nginx
    fi
    if [[ -f $backup/compose.yaml ]]; then
        if [[ -d $backup/app ]]; then
            if [[ -d app ]]; then mv app "$stage/failed-app"; fi
            cp -a "$backup/app" app
        fi
        cp -p "$backup/compose.yaml" compose.yaml
        docker compose up -d --force-recreate devices
    elif [[ -f compose.yaml ]]; then
        docker compose stop devices
    fi
    exit 1
}
if [[ -f compose.yaml ]]; then docker compose stop devices; fi
trap recover ERR
cp -a data "$backup/"
if [[ -d app ]]; then mv app "$backup/app"; fi
mv "$stage/app" app
install -m644 "$stage/compose.yaml" compose.yaml
docker compose up -d --force-recreate devices
curl --retry 10 --retry-all-errors --retry-delay 1 -fsS http://127.0.0.1:18783/_islet/devices/health
if ! cmp -s "$stage/location.conf" "$route"; then
    route_changed=true
    install -Dm644 "$stage/location.conf" "$route"
    nginx -t
    systemctl reload nginx
else
    echo "Devices route unchanged. Skipped Nginx reload."
fi
curl --retry 5 --retry-all-errors -fsS --resolve net.example.com:443:127.0.0.1 \
    "https://net.example.com/_islet/devices/discovery?nonce=$(openssl rand -hex 32)" >/dev/null
trap - ERR
echo "Site public key fingerprint (SHA256)"
openssl pkey -in data/site-key.pem -pubout -outform DER | sha256sum
# Only retire marked rollbacks from completed deployments.
touch "$backup/.completed"
# The previous application and database are in the separate rollback directory.
if [[ $stage =~ ^\./stage\.[a-zA-Z0-9]{8}$ && ! -L $stage && ! -e $stage/failed-app ]]; then
    rm -rf -- "$stage"
fi
mapfile -t completed < <(find ./backup-devices.???????? -maxdepth 1 -name .completed -type f -printf '%T@ %h\n' | sort -rn | cut -d' ' -f2)
for old in "${completed[@]:2}"; do
    [[ $old =~ ^\./backup-devices\.[a-zA-Z0-9]{8}$ && -f $old/.completed ]] && rm -rf -- "$old"
done
