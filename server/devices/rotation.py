"""Run as root on the control host. Never expose a key in argv, logs or JSON."""
import fcntl
import http.client
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import time

ROOT = Path('/opt/isletlink-devices')
CONTROL = Path('/opt/perceptleap-net')
DAY = 86400


def hs(*args):
    return subprocess.run(['docker', 'compose', 'exec', '-T', 'headscale', 'headscale', 'apikeys', *args],
                          cwd=CONTROL, capture_output=True, check=True, timeout=30).stdout.decode().strip()


def match(key):
    rows = json.loads(hs('list', '-o', 'json'))
    # 0.29 masks the suffix with three asterisks. Require an unambiguous match.
    matches = [r for r in rows if len(r['prefix'].removesuffix('***')) >= 12 and
               key.startswith(r['prefix'].removesuffix('***'))]
    if len(matches) != 1:
        raise ValueError('unrecognized key')
    row = matches[0]
    return int(row['id']), int(row['expiration']['seconds'])


def validate(key):
    conn = http.client.HTTPConnection('127.0.0.1', 18780, timeout=8)
    try:
        conn.request('GET', '/api/v1/node', headers={'Authorization': 'Bearer '+key})
        response = conn.getresponse()
        if response.status != 200 or not isinstance(json.load(response), dict):
            raise RuntimeError('control check')
    finally:
        conn.close()


def mounted():
    # Exercise the same read-only mount, module and internal route as the app.
    subprocess.run(['docker', 'compose', 'exec', '-T', 'devices', 'node', '--input-type=module', '-e',
                    "import {headscale} from './inventory.mjs';import {readFileSync} from 'node:fs';"
                    "await headscale('http://headscale:8080',readFileSync('/run/secrets/headscale','utf8').trim())('node')"],
                   cwd=ROOT, capture_output=True, check=True, timeout=20)


def write(path, value, owner=None):
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as f:
        tmp = Path(f.name)
        try:
            f.write(value.encode())
            f.flush()
            if owner:
                os.fchown(f.fileno(), owner.st_uid, owner.st_gid)
            os.fchmod(f.fileno(), 0o400)
            os.fsync(f.fileno())
            os.replace(tmp, path)
        finally:
            tmp.unlink(missing_ok=True)
    fd = os.open(path.parent, os.O_DIRECTORY)
    try:
        os.fsync(fd)
    finally:
        os.close(fd)


def expire(id_):
    hs('expire', '--id', str(id_), '--force')


def check():
    path = ROOT/'secrets/headscale'
    journal = ROOT/'.rotation-pending'
    owner = path.stat()
    key = path.read_text().strip()
    old, expiry = match(key)
    if journal.exists():
        previous, candidate = json.loads(journal.read_text())
        if old not in (previous, candidate):
            raise RuntimeError('binding changed')
        mounted()
        expire(previous if old == candidate else candidate)
        journal.unlink()
    if expiry > time.time()+14*DAY:
        mounted()
        return expiry, 'healthy'
    candidate = hs('create', '-e', '90d')
    new, until = match(candidate)
    if new == old or until <= time.time()+80*DAY:
        raise RuntimeError('invalid replacement')
    write(journal, json.dumps([old, new]))
    try:
        validate(candidate)
        write(path, candidate+'\n', owner)
        mounted()
    except Exception:
        write(path, key+'\n', owner)
        expire(new)
        journal.unlink()
        raise
    expire(old)
    journal.unlink()
    return until, 'rotated'


def main():
    os.umask(0o077)
    with (ROOT/'.deploy.lock').open('a') as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        status = ROOT/'secrets/rotation.json'
        try:
            expiry, state = check()
        except Exception as error:
            print('Device key check failed:', type(error).__name__, file=sys.stderr)
            state, expiry = 'failed', None
            if status.exists():
                expiry = json.loads(status.read_text()).get('expiresAt')
        write(status, json.dumps(dict(state=state, checkedAt=int(time.time()), expiresAt=expiry)),
              (ROOT/'secrets/headscale').stat())
        print('Device API key:', state, 'expiry:', expiry)
        return int(state == 'failed')


if __name__ == '__main__':
    sys.exit(main())
