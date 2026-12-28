#!/bin/bash
# No credentials, root, Git index, network or live Docker daemon required.
set -euo pipefail
cd "$(dirname "$0")/.."
root=$(mktemp -d)
trap 'rm -rf "$root"' EXIT
mkdir -p "$root/src/server/devices" "$root/bin" "$root/cloud/secrets" "$root/devices"
cp configure.py config.example.json admin.sh hs deploy.sh "$root/src/"
mkdir "$root/src/access"
cp access/private_dns.py "$root/src/access/"
cp server/{*.yaml,*.conf,*.sh,policy.json} "$root/src/server/"
cp -r server/identity "$root/src/server/"
cp server/devices/{*.mjs,*.py,*.yaml,*.sh,*.conf,*.json} "$root/src/server/devices/"
cd "$root/src"
sed -e 's/example.com/sample.test/g;s/192.0.2.10/8.8.8.8/;s/net-host/sample-server/' config.example.json > local.json
printf 'private' >server/devices/private.mjs
./deploy.sh plan
test ! -e .local/server/devices/private.mjs
! grep -q 'extra_records:' .local/server/config.yaml
cp local.json "$root/without-dns"
python3 - <<'DATA'
import json
cfg = json.load(open('local.json'))
cfg['private_dns'] = [{'name':'photos.'+cfg['magic_dns'], 'type':'A', 'value':'100.64.0.3'}]
json.dump(cfg, open('local.json','w'))
DATA
./deploy.sh plan >/dev/null
grep -q 'extra_records:' .local/server/config.yaml
grep -q 'value: "100.64.0.3"' .local/server/config.yaml
sed -i 's/100.64.0.3/203.0.113.1/' local.json
if ./deploy.sh plan 2>/dev/null; then exit 1;fi
cp "$root/without-dns" local.json
./deploy.sh plan >/dev/null
! grep -q 'extra_records:' .local/server/config.yaml
grep -q 'https://net.sample.test' .local/server/identity/register.py
grep -q 'auth.sample.test' .local/server/devices/compose.yaml
grep -q 'sample-server' .local/deploy.sh
for f in .local/{deploy.sh,admin.sh,hs} .local/server/{*.sh,devices/install.sh}; do bash -n "$f"; done
python3 -m compileall -q .local/server
# Exercise both upload streams without allowing SSH or package downloads.
export PATH="$root/bin:$PATH" TEST_ROOT="$root"
cat >"$root/bin/ssh" <<'MOCK'
#!/bin/bash
set -eu
[[ $3 == sample-server ]]
tar -tf - >> "$TEST_ROOT/manifest"
MOCK
cat >"$root/bin/npm" <<'MOCK'
#!/bin/bash
set -eu
[[ $1 == ci ]]
mkdir -p node_modules
touch node_modules/fixture
MOCK
chmod +x "$root/bin/"{ssh,npm}
mkdir -p .local/server/devices/{secrets,data}
touch .local/server/devices/{secret.mjs,secrets/oidc,data/site-key.pem}
./deploy.sh all
for file in audit.mjs catalog.mjs peers.mjs retire.mjs fleet.mjs groups.mjs policy.mjs backup.mjs main.mjs inventory.mjs http.mjs messages.mjs pairing.mjs discovery.mjs session.mjs node_modules/fixture config.yaml bootstrap.sh; do
    grep -Fxq "$file" "$root/manifest"
done
if grep -E 'secret|private|site-key|local.json|site.json|^data/|register.py' "$root/manifest"; then exit 1; fi
cp .local/server/https.conf "$root/site"
echo secret >"$root/cloud/secrets/oidc"
cat > "$root/bin/docker" <<'MOCK'
#!/bin/bash
if [[ $* == *'apikeys create'* ]]; then echo test-api-key; fi
if [[ $* == *' up '* ]]; then
    test -s app/discovery.mjs || exit 1
    test -s data/site-key.pem || echo stable-key > data/site-key.pem
fi
MOCK
printf '#!/bin/bash\n[[ $* != *discovery* || -z ${FAIL:-} ]]\n' >"$root/bin/curl"
for cmd in nginx chown; do printf '#!/bin/bash\nexit 0\n' >"$root/bin/$cmd"; done
printf '#!/bin/bash\necho fake\n' >"$root/bin/openssl"
cat >"$root/bin/systemctl" <<'MOCK'
#!/bin/bash
echo "$*" >> "$TEST_ROOT/reloads"
MOCK
chmod +x "$root/bin/"*
cd "$root/devices"
run_stage(){
    local dir
    dir=$(mktemp -d ./stage.XXXXXXXX)
    cp "$root"/src/.local/server/devices/{*.mjs,package*.json,compose.yaml,location.conf} "$dir/"
    mkdir "$dir/node_modules"
    echo "$1" >>"$dir/main.mjs"
    sed -e "s|^control=.*|control=$root/cloud|;s|^site=.*|site=$root/site|;s|^route=.*|route=$root/route|" \
        -e 's/ -o 65432 -g 65432//g' "$root/src/server/devices/install.sh" >"$dir/install.sh"
    bash "$dir/install.sh" "$dir"
}
run_stage initial
echo original > data/devices.db
chmod u+w secrets/headscale
echo existing-key > secrets/headscale
run_stage upgraded
if FAIL=1 run_stage broken; then exit 1; fi
[[ $(wc -l < "$root/reloads") == 1 ]]
printf "previous route\n" > "$root/route"
if FAIL=1 run_stage route-failure; then exit 1; fi
[[ $(wc -l < "$root/reloads") == 3 ]]
grep -qx 'previous route' "$root/route"
run_stage upgraded
[[ $(wc -l < "$root/reloads") == 4 ]]
grep -qx upgraded app/main.mjs
grep -qx original data/devices.db
grep -qx stable-key data/site-key.pem
grep -qx existing-key secrets/headscale
cmp "$root/route" "$root/src/server/devices/location.conf"
echo 'Deployment staging, upgrade and rollback OK'
