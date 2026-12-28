#!/bin/bash
# Cold migration of a single unmapped, managed Docker identity. Never run both engines.
set -euo pipefail
[[ $EUID == 0 && ${1:-} =~ ^[a-z][a-z0-9-]{0,46}$ ]]
name=$1
cd "/opt/isletlink-agent-$name"
exec 8>.serverctl.lock
flock -n 8
state=/var/lib/isletlink-native
compose=(docker compose -f compose.server.yaml)
test ! -e "$state"
test ! -e compose.server.yaml.disabled
test -x /opt/isletlink-native/isletctl
id=$("${compose[@]}" ps -q agent)
volume=$(docker inspect --format '{{range .Mounts}}{{if eq .Destination "/state"}}{{.Name}}{{end}}{{end}}' "$id")
[[ "$volume" == "islet-server-${name}_state" ]]
src=$(docker volume inspect --format '{{.Mountpoint}}' "$volume")
python3 - "$src" "$name" <<'PY'
import json,sys
from pathlib import Path
sys.path.insert(0,"/opt/isletlink-native")
from fleet import text
src=Path(sys.argv[1])
binding=json.loads((src/'binding.json').read_text())
if (binding['name'] != sys.argv[2] or binding['tag'] != 'tag:islet-server-'+sys.argv[2]
        or json.loads((src/'fleet.json').read_text())['routes'] != ''
        or not (src/'enrolled').exists() or not (src/'tailscaled.state').is_file()
        or any(p.is_symlink() for p in src.rglob('*'))):
    sys.exit(text('migration_failed'))
PY
rollback(){
 trap - ERR INT TERM
 systemctl disable --now isletlink-native
 if [[ -d "$state" ]]; then mv "$state" "$state.failed-$(date +%s)"; fi
 if [[ -f compose.server.yaml.disabled ]];then mv compose.server.yaml.disabled compose.server.yaml; fi
 "${compose[@]}" up -d agent
 exit 1
}
trap rollback ERR INT TERM
"${compose[@]}" down
mv compose.server.yaml compose.server.yaml.disabled
install -d -m700 "$state"
cp -a "$src/." "$state/"
chown -R root:root "$state"
chmod 700 "$state"
systemctl enable --now isletlink-native
for i in {1..45}; do
 if /opt/isletlink-native/isletctl status 2>/dev/null; then
   trap - ERR INT TERM
   exit 0
 fi
 sleep 1
done
rollback
