#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"
[[ $EUID == 0 && $(uname -m) == x86_64 && -c /dev/net/tun && -d /run/systemd/system ]]
command -v python3 ip >/dev/null
sha256sum -c SHA256SUMS
for unit in tailscaled perceptleap-net; do
 if systemctl is-active --quiet "$unit"; then echo "Conflicting service: $unit"; exit 1; fi
done
dest=/opt/isletlink-native
install -d -m755 "$dest"
install -m755 isletctl tailscale tailscaled "$dest/"
install -m644 VERSION update.py LICENSE fleet.py "$dest/"
install -m644 isletlink-update.timer isletlink-update.service isletlink-native.service /etc/systemd/system/
ln -sfn "$dest/isletctl" /usr/local/bin/isletctl
systemctl daemon-reload
if systemctl is-active --quiet isletlink-native; then
 systemctl restart isletlink-native
else
 echo 'sudo isletctl join [name]'
fi
if [[ ${1:-} == --enable-updates ]];then
 openssl pkey -pubin -in "$2" -noout
 install -Dm644 "$2" /etc/isletlink-native/update-public.pem
 systemctl enable --now isletlink-update.timer
fi
