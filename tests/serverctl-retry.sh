#!/usr/bin/env bash
# Non-root terminal regression. No network or real credentials.
set -euo pipefail
tmp=$(mktemp -d)
trap 'rm -rf -- "$tmp"' EXIT
cp "$(dirname "$0")/../docker/agent/serverctl" "$tmp/"
cd "$tmp"
export PATH="$PWD:$PATH"
export ISLETLINK_LANG=zh-Hans
mkdir -p credentials/server
cat >docker <<'MOCK'
#!/bin/bash
case " $* " in
 *' config --format json '*) echo '{"name":"sample","services":{"agent":{"environment":{"NODE_NAME":"one"},"image":"test"}},"networks":{"backend":{"name":"apps"}}}' ;;
 *' volume inspect '*) exit 1 ;;
 *' ps -aq agent '*) if test -f existing; then echo existing; fi ;;
 *' agent claim '*) if ! test -f retry; then touch retry; exit 42; fi ;;
 *' up -d '*) touch started ;;
 *' exec -T agent python /opt/islet/agent.py keepalive '*) echo "${!#}" ;;
esac
MOCK
printf '#!/bin/bash\nexit 0\n' > install
cp install chown
chmod +x install chown docker
code=net.test/ABCD-EFGH-2345
printf '\ncommand\n123456789\nshort\n123456789\n%s\n123456789\n%s\n' "$code" "$code" | ./serverctl join >out 2>&1
test -e started
test ! -e credentials/server/auth.key
for text in 组网码 重新生成; do grep -q "$text" out; done
if grep -q "$code" out; then exit 1; fi
if ./serverctl join </dev/null >out 2>&1; then exit 1; fi
test ! -e credentials/server/auth.key
touch existing
if ./serverctl join </dev/null >out 2>&1; then exit 1; fi
grep -q 已有 out
if ISLETLINK_LANG=en ./serverctl join </dev/null >out 2>&1; then exit 1; fi
grep -q "container already exists" out
test ! -s credentials/server/auth.key
unlink existing
printf 'bad\n%s\n' "$code" | ISLETLINK_LANG=en ./serverctl join >out 2>&1
grep -q 'Copy the network code' out
if grep -q "$code" out; then exit 1; fi
test "$(./serverctl keepalive)" = status
for action in on off status; do test "$(./serverctl keepalive "$action")" = "$action"; done
if ./serverctl keepalive unknown >out 2>&1; then exit 1; fi
if ./serverctl keepalive on extra >out 2>&1; then exit 1; fi
echo 'Bounded path option and status OK'
echo 'Input retry, rejection, secret cleanup, EOF and existing container OK'
