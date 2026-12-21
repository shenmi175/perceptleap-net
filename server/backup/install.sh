#!/bin/bash
set -euo pipefail
umask 077
cd /opt/isletlink-devices
exec 9<.deploy.lock
flock -n 9
install -d -m700 /opt/isletlink-backup /var/lib/isletlink-backup /etc/isletlink-backup
install -d -m755 bridge
stage=$(mktemp -d /opt/isletlink-backup/new.XXXXXXXX)
tar -C "$stage" -xf - agent.py archive.py isletlink-backup.service
cd "$stage"
python3 -B - "$1" "$2" <<'PY'
import sys,sqlite3,subprocess
import agent
from archive import *
pin,node=sys.argv[1:]
require(len(pin)==64 and node.isdecimal())
signer=ser.load_pem_private_key(FILES['devices/data/site-key.pem'].read_bytes(),None)
require(sha(pub(signer))==pin)
db=sqlite3.connect(FILES[DATABASES[2]].as_uri()+'?mode=ro',uri=True)
db.execute('attach database ? as hs',(FILES[DATABASES[0]].as_uri()+'?mode=ro',))
(owner,)=db.execute("""select subject from masters m join hs.nodes n on n.id=m.id and m.machine=n.machine_key
    join hs.users u on u.id=n.user_id and m.subject=u.provider_identifier
    where m.id=? and n.deleted_at is null and u.deleted_at is null""",(node,)).fetchone()
for path,val in [(agent.CONF/'pin',pin),(BASE/'secrets/backup-admin',sha(owner.encode()))]:
    if not path.exists():
        with path.open('x') as f:
            f.write(val)
    require(path.read_text().strip()==val)
    path.chmod(0o444)
images={}
for name in ('isletlink-devices-devices-1','perceptleap-net-headscale-1'):
    images[name]=subprocess.check_output(['docker','inspect','-f','{{.Image}}',name],text=True).strip()
(agent.CONF/'images.json').write_text(json.dumps(images))
for path in FILES.values():
    require(path.is_file() and path.resolve()==path and path.stat().st_size)
PY
install -m600 archive.py agent.py /opt/isletlink-backup/
install -m644 isletlink-backup.service /etc/systemd/system/
unlink archive.py
unlink agent.py
unlink isletlink-backup.service
cd ..
rmdir "$stage"
systemctl daemon-reload
systemctl enable isletlink-backup.service
systemctl restart isletlink-backup.service
sleep 2
systemctl is-active isletlink-backup
test -S /opt/isletlink-devices/bridge/backup.sock
