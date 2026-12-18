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

# Fresh install defers site selection to the desktop. Never overwrite a site.
sed -e "s|^dir=.*|dir=$root/new|" -e "s|^app=.*|app=$root/missing|" packaging/linux/preinst > "$root/fresh"
sh "$root/fresh" install
test ! -e "$root/new/site.json"
sed "s|/etc/perceptleap-net|$root/new|" packaging/linux/import-site > "$root/import-site"
if python3 -I "$root/import-site" 'https://bad.test' auth.test; then exit 1; fi
python3 -I "$root/import-site" net.test auth.test
if python3 -I "$root/import-site" other.test auth.test 2>/dev/null; then exit 1; fi
node -e "require('node:assert/strict').deepEqual(require('./desktop/site').parse(process.argv[1]),{server:'https://net.test',issuer:'https://auth.test'})" "$root/new/site.json"
