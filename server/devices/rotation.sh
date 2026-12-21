#!/bin/bash
set -euo pipefail
cd /opt/isletlink-devices
test -f app/main.mjs
grep -Fq 'const controller=(...args)=>headscale' app/main.mjs
install -m700 "$1/rotation.py" rotation.py
cat > /etc/systemd/system/isletlink-rotation.service <<'UNIT'
[Unit]
Description=Check and rotate IsletLink device service API key
After=docker.service network-online.target
[Service]
Type=oneshot
UMask=0077
TimeoutStartSec=5min
ExecStart=/usr/bin/python3 /opt/isletlink-devices/rotation.py
UNIT
cat > /etc/systemd/system/isletlink-rotation.timer <<'UNIT'
[Unit]
Description=Daily IsletLink API credential check
[Timer]
OnCalendar=*-*-* 03:20:00
RandomizedDelaySec=15min
Persistent=true
[Install]
WantedBy=timers.target
UNIT
systemctl daemon-reload
systemctl enable --now isletlink-rotation.timer
systemctl start isletlink-rotation.service
systemctl is-active isletlink-rotation.timer
cat secrets/rotation.json
