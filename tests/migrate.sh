#!/bin/bash
set -euo pipefail
root=$(mktemp -d)
trap 'rm -rf "$root"' EXIT
mkdir "$root/app"
sed -e "s|^dir=.*|dir=$root/etc|" -e "s|^app=.*|app=$root/app|" packaging/linux/preinst > "$root/preinst"
echo "const server='https://vpn.private.test'" >"$root/app/engine.js"
echo "const accountURL='https://login.private.test/if/user/'" >"$root/app/auth.js"
sh "$root/preinst" upgrade
grep -Fx '{"network":"vpn.private.test","identity":"login.private.test"}' "$root/etc/site.json"
echo "const server='https://changed.test'" >"$root/app/engine.js"
sh "$root/preinst" upgrade
grep -Fx '{"network":"vpn.private.test","identity":"login.private.test"}' "$root/etc/site.json"
