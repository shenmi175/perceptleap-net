#!/bin/bash
[ -f "$(dirname "$0")/.configured" ] || { echo "Run python3 configure.py and use .local/ first" >&2; exit 1; }
set -euo pipefail
cd "$(dirname "$0")"
tar -C server -cf - compose.yaml config.yaml http.conf https.conf install.sh policy.json bootstrap.sh | ssh -o StrictHostKeyChecking=yes net-host 'set -e; mkdir -p /opt/perceptleap-net; cd /opt/perceptleap-net; tar --no-same-owner -xf -; bash install.sh'
