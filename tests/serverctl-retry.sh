#!/usr/bin/env bash
# Non-root terminal regression. No network or real credentials.
set -euo pipefail
tmp=$(mktemp -d)
trap 'rm -rf -- "$tmp"' EXIT
cp "$(dirname "$0")/../docker/agent/serverctl" "$tmp/"
cd "$tmp"
export PATH="$PWD:$PATH"
mkdir -p credentials/server
cat >docker <<'MOCK'
#!/bin/bash
case " $* " in
 *' config --format json '*) echo '{"name":"sample","services":{"agent":{"environment":{"NODE_NAME":"one"},"image":"test"}},"networks":{"backend":{"name":"apps"}}}' ;;
 *' volume inspect '*) exit 1 ;;
 *' ps -aq agent '*) if test -f existing; then echo existing; fi ;;
 *' agent claim '*) if ! test -f retry; then touch retry; exit 42; fi ;;
 *' up -d '*) touch started ;;
esac
MOCK
printf '#!/bin/bash\nexit 0\n' > install
cp install chown
chmod +x install chown docker
code=isl1-$(printf '%064d' 1)
printf '\ncommand\nisl1-short\n  %s  \r\n%s\n' "$code" "$code" | ./serverctl join >out 2>&1
test -e started
test ! -e credentials/server/auth.key
for text in 未收到 格式不符 不完整 重新生成; do grep -q "$text" out; done
if grep -q "$code" out; then exit 1; fi
if ./serverctl join </dev/null >out 2>&1; then exit 1; fi
grep -q 'serverctl join' out
touch existing
if ./serverctl join </dev/null >out 2>&1; then exit 1; fi
grep -q 已有 out
echo 'Input retry, rejection, secret cleanup, EOF and existing container OK'
