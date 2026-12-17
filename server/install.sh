#!/bin/bash
set -euo pipefail
cd /opt/perceptleap-net
test -s secrets/oidc || { echo "Provision the Net OIDC client secret first" >&2; exit 1; }
mkdir -p acme
docker compose run --rm --no-deps headscale configtest
docker compose up -d --force-recreate
curl --retry 6 --retry-all-errors -fsS http://127.0.0.1:18780/health
site=/etc/nginx/conf.d/perceptleap-net.conf
reload_site() {
    local tmp
    tmp=$(mktemp)
    if test -f "$site"; then cp "$site" "$tmp"; fi
    cat "$@" > "$site"
    if ! nginx -t; then cat "$tmp" > "$site"; exit 1; fi
    unlink "$tmp"
    systemctl reload nginx
}
if ! test -f /etc/letsencrypt/live/net.example.com/fullchain.pem; then
    reload_site http.conf
    certbot certonly --webroot -w "$PWD/acme" -d net.example.com --non-interactive --keep-until-expiring
fi
reload_site http.conf https.conf
curl --retry 4 --retry-all-errors -fsS --resolve net.example.com:443:127.0.0.1 https://net.example.com/health
curl -fsS -o /dev/null http://127.0.0.1:18782/
