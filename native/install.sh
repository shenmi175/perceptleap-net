#!/bin/bash
set -euo pipefail
# Distributed as a standalone file. Never evaluate message text as shell.
case "${ISLETLINK_LANG:-${LC_ALL:-${LC_MESSAGES:-${LANG:-}}}}" in
  [eE][nN]|[eE][nN][_.@-]*) export ISLETLINK_LANG=en ;;
  *) export ISLETLINK_LANG=zh-Hans ;;
esac
islet_message(){
  local zh en
  case "$1" in
    conflict) zh="存在冲突服务 $2"; en="Conflicting service: $2" ;;
    *) return 2 ;;
  esac
  if [[ $ISLETLINK_LANG == en ]]; then printf '%s\n' "$en"; else printf '%s\n' "$zh"; fi
}
cd "$(dirname "$0")"
[[ $EUID == 0 && $(uname -m) == x86_64 && -c /dev/net/tun && -d /run/systemd/system ]]
command -v python3 ip >/dev/null
sha256sum -c SHA256SUMS
for unit in tailscaled perceptleap-net; do
 if systemctl is-active --quiet "$unit"; then islet_message conflict "$unit"; exit 1; fi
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
