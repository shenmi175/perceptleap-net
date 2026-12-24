#!/bin/bash
# Run on the control host. This stages only the three public release artifacts.
set -euo pipefail
[[ $EUID == 0 && $# == 2 ]]
target=/opt/isletlink-devices/data
test -e "$target/devices.db"
stage=$(mktemp -d "$target/update.XXXXXXXX")
trap 'rm -rf "$stage"' EXIT
install -m644 "$1"/{manifest,signature,archive} "$stage/"
openssl pkeyutl -verify -pubin -inkey "$2" -rawin -in "$stage/manifest" -sigfile "$stage/signature"
python3 - "$stage" <<'PY'
import json,hashlib,sys
from pathlib import Path
p=Path(sys.argv[1])
m=json.loads((p/'manifest').read_bytes())
if m['package']!='isletlink-native-linux-amd64' or hashlib.sha256((p/'archive').read_bytes()).hexdigest()!=m['sha256']:
    sys.exit('Invalid artifact')
print('Staging',m['version'])
PY
chmod 755 "$stage"
install -d -m755 "$target/native-release"
for part in archive signature manifest; do
 mv -f "$stage/$part" "$target/native-release/$part"
done
