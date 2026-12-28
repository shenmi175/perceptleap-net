# Sourced by the isolated NAS lab only. Restrict the temporary fault to
# one authorized test listener in the disposable client's own namespace.
[[ $managed == 1 && ${ISLET_NAS_ALIAS:-0} == static && $ip4 == 100.64.0.3 ]]
[[ $(docker inspect --format '{{.HostConfig.NetworkMode}}' "$name-owner") == "$name" ]]
mkdir "$work/lab-filter"
cp -L /usr/sbin/nft "$work/lab-filter/"
ldd /usr/sbin/nft | awk '/=> \// {print $3}' | while read -r f;do cp -L "$f" "$work/lab-filter/";done
cp -L /lib64/ld-linux-x86-64.so.2 "$work/lab-filter/ld"
docker cp "$work/lab-filter" "$name-owner:/tmp/"
filter_lab(){
 docker exec -i "$name-owner" /tmp/lab-filter/ld --library-path /tmp/lab-filter /tmp/lab-filter/nft -f -
}
filter_lab <<'RULES'
table inet isletlab {
 chain outbound {
  type filter hook output priority 0; policy accept;
  ip daddr 100.64.0.3 tcp dport 443 drop
 }
}
RULES
desktop_tls outage
desktop_tls withdraw
echo 'delete table inet isletlab' | filter_lab
