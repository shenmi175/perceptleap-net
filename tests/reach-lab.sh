# Sourced only from the disposable network lab.
docker cp "$(command -v node)" "$name-a:/tmp/node"
docker cp desktop "$name-a:/tmp/desktop"
docker cp config.example.json "$name-a:/tmp/"
docker cp tests/reach-lab.cjs "$name-a:/tmp/"
# Use the host Node runtime with its own loader on newer Linux hosts.
if docker exec "$name-a" /tmp/node --version >/dev/null 2>&1; then
  runtime=(/tmp/node)
else
  loader=$(ldd "$(command -v node)" | awk '$1 ~ /^\/.*ld-linux/ {print $1}')
  test -n "$loader"
  docker cp -L "$loader" "$name-a:/tmp/loader"
  while read -r lib; do
    docker cp -L "$lib" "$name-a:/tmp/$(basename "$lib")"
  done < <(ldd "$(command -v node)" | awk '$2=="=>" && $3 ~ /^\// {print $3}')
  runtime=(/tmp/loader --library-path /tmp /tmp/node)
fi
docker exec -d "$name-b" python -c '
import socket, sys
for host in sys.argv[1:]:
    with socket.create_server((host,24681),family=socket.AF_INET6 if ":" in host else socket.AF_INET) as server:
        server.settimeout(60)
        client,_=server.accept()
        client.close()
' "$v4" "$v6"
sleep 1
docker exec "$name-b" python -c 'import pathlib;assert f"{24681:04X}" in pathlib.Path("/proc/net/tcp").read_text(),"IPv4 listener not ready"'
docker exec "$name-a" "${runtime[@]}" /tmp/reach-lab.cjs
