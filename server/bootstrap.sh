#!/bin/bash
# First installation only. Never overwrite an operator's policy during upgrades.
set -eu
cd /opt/perceptleap-net
docker compose exec -T headscale headscale users create owner
docker compose cp policy.json headscale:/tmp/owner.json
docker compose exec -T headscale headscale policy set -f /tmp/owner.json
ufw allow proto udp to 192.0.2.10 port 3478 comment "PerceptLeap STUN"
