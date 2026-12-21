"""Runs only inside the temporary Headscale container created by network-lab.sh."""
import os
import subprocess
import sys
from pathlib import Path
import rotation as r

assert Path('/tmp/config.yaml').exists() and Path('/bin/hs').exists()
r.ROOT = Path('/tmp/rotation')
r.ROOT.mkdir()
(r.ROOT/'secrets').mkdir()
path = r.ROOT/'secrets/headscale'
r.hs = lambda *args: subprocess.run(['/bin/hs', '-c', '/tmp/config.yaml', 'apikeys', *args],
                                    check=True, capture_output=True, text=True).stdout.strip()
conn = r.http.client.HTTPConnection
r.http.client.HTTPConnection = lambda host,port,**opts: conn(host,8080,**opts)
r.mounted = lambda: r.validate(path.read_text().strip())
initial = r.hs('create','-e','5m')
other = r.hs('create','-e','90d')
path.write_text(initial)
r.validate(initial)
ok = r.mounted
def broken():
    raise RuntimeError('test failure')
r.mounted = broken
assert r.main() == 1
assert path.read_text().strip() == initial
r.validate(initial)
r.mounted = ok
assert r.main() == 0
active = path.read_text().strip()
assert initial != active
assert r.main() == 0 and path.read_text().strip() == active
r.validate(other)
try:
    r.validate(initial)
except RuntimeError:
    pass
else:
    sys.exit('old credential still accepted')
assert os.stat(path).st_mode & 0o777 == 0o400
print('Scoped API rotation, rollback and revocation OK')
