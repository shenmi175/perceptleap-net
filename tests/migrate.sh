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
pin=$(printf 'a%.0s' {1..64})
if python3 -I "$root/import-site" 'https://bad.test' auth.test "$pin"; then exit 1; fi
python3 -I "$root/import-site" net.test auth.test "$pin"
if python3 -I "$root/import-site" other.test auth.test "$pin" 2>/dev/null; then exit 1; fi
node -e "require('node:assert/strict').deepEqual(require('./desktop/site').parse(process.argv[1]),{server:'https://net.test',issuer:'https://auth.test',fingerprint:'$pin'})" "$root/new/site.json"

python3 -I "$root/import-site" net.test auth.test "$pin" 2>/dev/null && exit 1
sed "s|/etc/perceptleap-net|$root/etc|" packaging/linux/import-site > "$root/upgrade-site"
python3 -I "$root/upgrade-site" vpn.private.test login.private.test "$pin"
grep -q "$pin" "$root/etc/site.json"

# Exercise actual postrm logic with a fake root and no access to host services.
mkdir -p "$root/var/lib/perceptleap-net" "$root/run/perceptleap-net" "$root/bin"
printf 'test-key' >"$root/var/lib/perceptleap-net/state"
echo 1234 >"$root/var/lib/perceptleap-net-owner"
printf '#!/bin/sh\nexit 0\n' >"$root/bin/systemctl"
chmod +x "$root/bin/systemctl"
sed -e "s|/var/lib/|$root/var/lib/|g;s|/run/|$root/run/|g;s|/etc/perceptleap-net|$root/etc|g" packaging/linux/postrm >"$root/postrm"
PATH="$root/bin:$PATH" sh "$root/postrm" remove
test ! -e "$root/run/perceptleap-net"
sh "$root/preinst" install
grep -Fx test-key "$root/var/lib/perceptleap-net/state"
grep -Fx 1234 "$root/var/lib/perceptleap-net-owner"
test -s "$root/etc/site.json"
PATH="$root/bin:$PATH" sh "$root/postrm" purge
test ! -e "$root/etc/site.json"
test ! -e "$root/var/lib/perceptleap-net-owner"
test ! -e "$root/var/lib/perceptleap-net"
