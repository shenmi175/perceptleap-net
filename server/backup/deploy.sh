#!/bin/bash
# Run on the administrator's existing Linux primary device.
set -euo pipefail
cd "$(dirname "$0")/../.."
host=$(python3 -c 'import json;print(json.load(open("local.json"))["ssh_host"])')
pin=$(python3 -c 'import json;print(json.load(open("/etc/perceptleap-net/site.json"))["fingerprint"])')
node=$(/opt/perceptleap-net/engine/tailscale --socket=/run/perceptleap-net/engine.sock status --json | python3 -c 'import json,sys;print(json.load(sys.stdin)["Self"]["ID"])')
[[ $node =~ ^[1-9][0-9]*$ && $pin =~ ^[a-f0-9]{64}$ ]]
cd server/backup
tar -cf - agent.py archive.py isletlink-backup.service | ssh -o BatchMode=yes -o StrictHostKeyChecking=yes "$host" "bash <(echo $(base64 -w0 install.sh) | base64 -d) $pin $node"
