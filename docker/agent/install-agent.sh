#!/usr/bin/env bash
# Release packaging replaces the marker with the digest of the exact archive.
set -euo pipefail
umask 077
# Distributed as a standalone file. Never evaluate message text as shell.
case "${ISLETLINK_LANG:-${LC_ALL:-${LC_MESSAGES:-${LANG:-}}}}" in
  [eE][nN]|[eE][nN][_.@-]*) export ISLETLINK_LANG=en ;;
  *) export ISLETLINK_LANG=zh-Hans ;;
esac
islet_message(){
  local zh en
  case "$1" in
    usage) zh="用法 install-agent.sh [--prepare] HTTPS_ORIGIN NODE DOCKER_NETWORK [PORT=alias:port,...]"; en="Usage: install-agent.sh [--prepare] HTTPS_ORIGIN NODE DOCKER_NETWORK [PORT=alias:port,...]" ;;
    root) zh="请在 Linux amd64 上以 root 身份运行。"; en="Run as root on Linux amd64." ;;
    invalid) zh="名称无效或安装器尚未打包。"; en="Invalid name or unpackaged installer." ;;
    missing) zh="缺少 $2"; en="Missing $2" ;;
    locked) zh="另一安装正在进行，请稍后重新执行。"; en="An installation is in progress. Try again later." ;;
    unmanaged) zh="非受管目录，已保留 $2"; en="Unmanaged directory left unchanged at $2." ;;
    missing_manifest) zh="缺少校验清单，已保留现有目录。"; en="Checksum manifest missing. The existing folder was left unchanged." ;;
    mismatch) zh="现有版本或校验清单不同，已保留原文件。"; en="Different version or checksums. Existing files were left unchanged." ;;
    config) zh="站点、名称、网络或端口配置不符。请核对 $2/.env，未覆盖已有配置。"; en="Different site, name, network or ports. Check $2/.env. Existing settings were kept." ;;
    verified) zh="已核验安装文件，继续 $2"; en="Files verified. Resuming in $2." ;;
    busy) zh="正在部署或接入，请稍后重试。"; en="Setup or enrollment in progress. Try again later." ;;
    previous) zh="已有旧版实例或身份数据，请在 $2 检查 ./serverctl status。未替换文件。"; en="An earlier instance or identity exists. Run ./serverctl status in $2. Files were left unchanged." ;;
    changed) zh="注册状态已变化，停止迁移。"; en="Enrollment state changed. Migration stopped." ;;
    backup) zh="原目录已保留在 $2"; en="Previous folder kept at $2." ;;
    installed) zh="安装文件位于 $2"; en="Installed files in $2" ;;
    *) return 2 ;;
  esac
  if [[ $ISLETLINK_LANG == en ]]; then printf '%s\n' "$en"; else printf '%s\n' "$zh"; fi
}
digest='@ARCHIVE_SHA256@'
version=0.8.0
archive=$(dirname "$(realpath "$0")")/IsletLink-Agent-linux-amd64.tar.gz
mode=deploy
if [[ ${1:-} == --prepare ]]; then mode=prepare; shift; fi
if [[ $# != 3 && $# != 4 ]]; then
  islet_message usage >&2
  exit 2
fi
[[ $EUID == 0 && $(uname -sm) == 'Linux x86_64' ]] || { islet_message root >&2; exit 2; }
[[ $2 =~ ^[a-z]([a-z0-9-]{0,45}[a-z0-9])?$ && $digest =~ ^[a-f0-9]{64}$ ]] || { islet_message invalid >&2; exit 2; }
for cmd in curl tar python3 docker sha256sum flock; do command -v "$cmd" >/dev/null || { islet_message missing "$cmd" >&2; exit 2; }; done
docker compose version
docker info >/dev/null
dest=/opt/isletlink-agent-$2
manifest='@MANIFEST_SHA256@'
previous_070=7f006903e30277421efa57362785beb8291b77260cca47cdab98a634ffc6a4ee
previous_060=1f4c53c64b16e40803f414526db5374bbee2d5ece3ddfaf93c0ecca2b1582ba9
single_previous=2df173bfbd2f9bbd2c2f74c9852740f751a7629293e702a039e2106aa66aaca1
previous=f41611a4c80fdee7bb3a11c44559e4894306213f1db263d9fdaae6a1ac70006f
legacy=0af9eddca120e8e126ee73e6d8512fd10a253a5888f5fac9263425a28334964f
exec 7< /opt
flock -n 7 || { islet_message locked >&2; exit 1; }
upgrade=false
if [[ -e $dest || -L $dest ]]; then
  [[ -d $dest && ! -L $dest && $(stat -c '%u:%a' "$dest") == 0:700 ]] || {
    islet_message unmanaged "$dest" >&2; exit 1
  }
  cd "$dest"
  [[ -f SHA256SUMS && ! -L SHA256SUMS ]] || { islet_message missing_manifest >&2; exit 1; }
  actual=$(sha256sum SHA256SUMS | cut -d' ' -f1)
  [[ $actual == "$manifest" || $actual == "$previous_070" || $actual == "$previous_060" || $actual == "$legacy" || $actual == "$previous" || $actual == "$single_previous" ]] || { islet_message mismatch >&2; exit 1; }
  sha256sum --quiet -c SHA256SUMS
  if [[ -e .env || -L .env ]]; then
    if [[ -L .env ]] || ! printf 'CONTROL_URL=%s\nNODE_NAME=%s\nAPP_NETWORK=%s\nTCP_SERVICES=%s\n' "$1" "$2" "$3" "${4:-}" | cmp -s .env -; then
      islet_message config "$dest" >&2; exit 1
    fi
  fi
  if [[ $actual == "$manifest" ]]; then
    islet_message verified "$dest"
    exec ./serverctl "$mode" "$@"
  fi
  # Migrate only an unregistered older installation. Never move active credentials.
  exec 5>>.install.lock 6>>.serverctl.lock
  flock -n 5 && flock -n 6 || { islet_message busy >&2; exit 1; }
  project=islet-server-$2
  containers=$(docker ps -aq --filter "label=com.docker.compose.project=$project")
  volumes=$(docker volume ls -q --filter "name=${project}_state")
  if [[ -n $containers || -n $volumes || -e credentials || -L credentials ]]; then
    islet_message previous "$dest" >&2
    exit 1
  fi
  upgrade=true
fi
tmp=$(mktemp -d /opt/.isletlink.XXXXXXXX)
trap 'rm -rf -- "$tmp"' EXIT
cd "$tmp"
file=IsletLink-Agent-linux-amd64.tar.gz
if [[ -f "$archive" ]]; then cp "$archive" "$file"; else
curl -q --proto '=https' --proto-redir '=https' -fsSL --retry 2 --connect-timeout 15 --max-time 300 \
  "https://github.com/shenmi175/perceptleap-net/releases/download/agent-v$version/$file" -o "$file"
fi
printf '%s  %s\n' "$digest" "$file" | sha256sum -c -
mkdir agent
tar -xzf "$file" --no-same-owner -C agent
if $upgrade; then
  [[ ! -e "$dest/credentials" && ! -L "$dest/credentials" ]] || { islet_message changed >&2; exit 1; }
  backup=$(mktemp -d "$dest.previous.XXXXXXXX")
  mv -T "$dest" "$backup"
  if ! mv -T agent "$dest"; then mv -T "$backup" "$dest"; exit 1; fi
  islet_message backup "$backup"
else
  mv -Tn agent "$dest"
  [[ ! -e agent ]] || exit 1
fi
cd "$dest"
islet_message installed "$dest"
./serverctl "$mode" "$@"
