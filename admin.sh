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
    configure) zh="请先运行 python3 configure.py，再进入 .local/ 操作。"; en="Run python3 configure.py and use .local/ first" ;;
    open) zh="浏览器打开 http://127.0.0.1:18782 ，关闭隧道请按 Ctrl+C"; en="Open http://127.0.0.1:18782 in your browser. Press Ctrl+C to close the tunnel." ;;
    *) return 2 ;;
  esac
  if [[ $ISLETLINK_LANG == en ]]; then printf '%s\n' "$en"; else printf '%s\n' "$zh"; fi
}
[ -f "$(dirname "$0")/.configured" ] || { islet_message configure >&2; exit 1; }
islet_message open
exec ssh -C -o ExitOnForwardFailure=yes -N -L 127.0.0.1:18782:127.0.0.1:18782 net-host
