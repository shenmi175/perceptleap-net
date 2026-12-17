#!/bin/bash
[ -f "$(dirname "$0")/.configured" ] || { echo "Run python3 configure.py and use .local/ first" >&2; exit 1; }
set -euo pipefail
echo "浏览器打开 http://127.0.0.1:18782 ，关闭隧道请按 Ctrl+C"
exec ssh -C -o ExitOnForwardFailure=yes -N -L 127.0.0.1:18782:127.0.0.1:18782 net-host
