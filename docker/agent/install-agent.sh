#!/usr/bin/env bash
# Release packaging replaces the marker with the digest of the exact archive.
set -euo pipefail
umask 077
digest='@ARCHIVE_SHA256@'
version=0.6.0
archive=$(dirname "$(realpath "$0")")/IsletLink-Agent-linux-amd64.tar.gz
mode=deploy
if [[ ${1:-} == --prepare ]]; then mode=prepare; shift; fi
if [[ $# != 3 && $# != 4 ]]; then
  echo 'Usage: install-agent.sh [--prepare] HTTPS_ORIGIN NODE DOCKER_NETWORK [PORT=alias:port,...]' >&2
  exit 2
fi
[[ $EUID == 0 && $(uname -sm) == 'Linux x86_64' ]] || { echo 'Run as root on Linux amd64.' >&2; exit 2; }
[[ $2 =~ ^[a-z]([a-z0-9-]{0,45}[a-z0-9])?$ && $digest =~ ^[a-f0-9]{64}$ ]] || { echo 'Invalid name or unpackaged installer.' >&2; exit 2; }
for cmd in curl tar python3 docker sha256sum flock; do command -v "$cmd" >/dev/null || { echo "Missing $cmd" >&2; exit 2; }; done
docker compose version
docker info >/dev/null
dest=/opt/isletlink-agent-$2
manifest='@MANIFEST_SHA256@'
single_previous=2df173bfbd2f9bbd2c2f74c9852740f751a7629293e702a039e2106aa66aaca1
previous=f41611a4c80fdee7bb3a11c44559e4894306213f1db263d9fdaae6a1ac70006f
legacy=0af9eddca120e8e126ee73e6d8512fd10a253a5888f5fac9263425a28334964f
exec 7< /opt
flock -n 7 || { echo '另一安装正在进行，请稍后重新执行。' >&2; exit 1; }
upgrade=false
if [[ -e $dest || -L $dest ]]; then
  [[ -d $dest && ! -L $dest && $(stat -c '%u:%a' "$dest") == 0:700 ]] || {
    echo "非受管目录，已保留 $dest" >&2; exit 1
  }
  cd "$dest"
  [[ -f SHA256SUMS && ! -L SHA256SUMS ]] || { echo '缺少校验清单，已保留现有目录。' >&2; exit 1; }
  actual=$(sha256sum SHA256SUMS | cut -d' ' -f1)
  [[ $actual == "$manifest" || $actual == "$legacy" || $actual == "$previous" || $actual == "$single_previous" ]] || { echo '现有版本或校验清单不同，已保留原文件。' >&2; exit 1; }
  sha256sum --quiet -c SHA256SUMS
  if [[ -e .env || -L .env ]]; then
    if [[ -L .env ]] || ! printf 'CONTROL_URL=%s\nNODE_NAME=%s\nAPP_NETWORK=%s\nTCP_SERVICES=%s\n' "$1" "$2" "$3" "${4:-}" | cmp -s .env -; then
      echo "站点、名称、网络或端口配置不符。请核对 $dest/.env，未覆盖已有配置。" >&2; exit 1
    fi
  fi
  if [[ $actual == "$manifest" ]]; then
    echo "已核验安装文件，继续 $dest"
    exec ./serverctl "$mode" "$@"
  fi
  # Migrate only an unregistered 旧版 installation. Never move active credentials.
  exec 5>>.install.lock 6>>.serverctl.lock
  flock -n 5 && flock -n 6 || { echo "正在部署或接入，请稍后重试。" >&2; exit 1; }
  project=islet-server-$2
  containers=$(docker ps -aq --filter "label=com.docker.compose.project=$project")
  volumes=$(docker volume ls -q --filter "name=${project}_state")
  if [[ -n $containers || -n $volumes || -e credentials || -L credentials ]]; then
    echo "已有 旧版 实例或身份数据，请在 $dest 检查 ./serverctl status。未替换文件。" >&2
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
  [[ ! -e "$dest/credentials" && ! -L "$dest/credentials" ]] || { echo "注册状态已变化，停止迁移。" >&2; exit 1; }
  backup=$(mktemp -d "$dest.previous.XXXXXXXX")
  mv -T "$dest" "$backup"
  if ! mv -T agent "$dest"; then mv -T "$backup" "$dest"; exit 1; fi
  echo "原目录已保留在 $backup"
else
  mv -Tn agent "$dest"
  [[ ! -e agent ]] || exit 1
fi
cd "$dest"
echo "Installed files in $dest"
./serverctl "$mode" "$@"
