#!/bin/bash
[ -f "$(dirname "$0")/.configured" ] || { echo "Run python3 configure.py and use .local/ first" >&2; exit 1; }
set -eu
for arg in "$@"; do
  [[ $arg =~ ^[A-Za-z0-9_.@=-]+$ ]] || exit 2
done
exec ssh -o StrictHostKeyChecking=yes net-host "cd /opt/perceptleap-net && docker compose exec -T headscale headscale $*"
