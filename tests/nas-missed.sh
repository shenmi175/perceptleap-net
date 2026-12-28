# The isolated gateway has a two-minute certificate. Stop it until the
# current certificate actually expires, keeping its private Docker volume.
leaf(){
 docker exec -i "$name-owner" python - "$domain" <<'PY'
import socket, ssl, sys
host = sys.argv[1]
ctx = ssl.create_default_context(cafile="/tmp/private-ca.crt")
with socket.create_connection((host, 443), timeout=12) as sock:
    with ctx.wrap_socket(sock, server_hostname=host) as tls:
        cert = tls.getpeercert()
        print(cert["serialNumber"], int(ssl.cert_time_to_seconds(cert["notAfter"])))
PY
}
read -r previous expires < <(leaf)
remaining=$((expires-$(date +%s)))
[[ $remaining -gt 0 && $remaining -le 125 ]]
gateway stop --timeout 5 gateway
echo "Offline through leaf expiry, $remaining seconds remaining"
sleep "$((remaining+3))"
[[ $(date +%s) -gt $expires && -z $(gateway ps --status running -q gateway) ]]
started=$SECONDS
gateway up --pull never --wait --wait-timeout 90 -d
gateway exec -T gateway cat /data/caddy/pki/authorities/local/root.crt >"$work/after-crt"
cmp "$work/private-ca.crt" "$work/after-crt"
read -r renewed expiry < <(leaf)
[[ $previous != "$renewed" && $expiry -gt $(date +%s) ]]
probe_nas owner read
probe_nas owner dual
probe_nas guest deny
echo "Expired leaf replaced, original root and content verified after $((SECONDS-started)) s"
echo MISSED_RENEWAL_OK
