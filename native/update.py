#!/usr/bin/python3
"""Native Linux updater. Only install a locally trusted, newer signed release."""
import fcntl
import hashlib
import http.client
import json
import os
from pathlib import Path
import re
import shutil
import ssl
import subprocess
import sys
import tarfile
import tempfile
import time
from urllib.parse import urlsplit

ROOT = Path('/opt/isletlink-native')
STATE = Path('/var/lib/isletlink-native')
PIN = Path('/etc/isletlink-native/update-public.pem')
PACKAGE = 'isletlink-native-linux-amd64'
LIMIT = 160 * 1024 * 1024
FILES = ('isletctl', 'tailscale', 'tailscaled', 'fleet.py', 'LICENSE', 'VERSION', 'update.py')


def version(s):
    if not isinstance(s, str) or not re.fullmatch(r'(0|[1-9]\d{0,5})(\.(0|[1-9]\d{0,5})){2}', s):
        raise ValueError('invalid version')
    return tuple(map(int, s.split('.')))


def fetch(part, dest, maximum):
    cfg = json.loads((STATE / 'binding.json').read_text())
    site = urlsplit(cfg['url'])
    if site.scheme != 'https' or not site.hostname:
        raise ValueError('invalid site')
    token = json.loads((STATE / 'fleet.json').read_text())['token']
    conn = http.client.HTTPSConnection(site.hostname, site.port, timeout=45, context=ssl.create_default_context())
    try:
        conn.request('POST', '/_islet/devices/agent', json.dumps(dict(
            op='update', part=part, name=cfg['name'], token=token)),
            {'Content-Type': 'application/json', 'X-Islet-Client': 'agent'})
        res = conn.getresponse()
        if res.status != 200:
            raise ValueError('release unavailable')
        with dest.open('xb') as out:
            while chunk := res.read(131072):
                if out.tell() + len(chunk) > maximum:
                    raise ValueError('oversize release')
                out.write(chunk)
    finally:
        conn.close()


def digest(path):
    h = hashlib.sha256()
    with path.open('rb') as source:
        for block in iter(lambda: source.read(131072), b''):
            h.update(block)
    return h.hexdigest()


def stage(folder):
    meta, sig, archive = (folder / p for p in ('manifest', 'signature', 'archive'))
    fetch('manifest', meta, 4096)
    fetch('signature', sig, 256)
    subprocess.run(['openssl', 'pkeyutl', '-verify', '-pubin', '-inkey', PIN,
                    '-rawin', '-in', meta, '-sigfile', sig], check=True, stdout=subprocess.DEVNULL)
    info = json.loads(meta.read_text())
    current = version((ROOT / 'VERSION').read_text().strip())
    candidate = version(info['version'])
    if info['package'] != PACKAGE or candidate < current:
        raise ValueError('wrong target or downgrade')
    if candidate == current:
        return False
    fetch('archive', archive, LIMIT)
    if digest(archive) != info['sha256']:
        raise ValueError('archive mismatch')
    with tarfile.open(archive, 'r:gz') as tar:
        for name in FILES:
            member = tar.getmember(PACKAGE + '/' + name)
            if not member.isfile() or not 0 < member.size <= LIMIT:
                raise ValueError('invalid archive entry')
            with tar.extractfile(member) as inp, (folder / name).open('xb') as out:
                shutil.copyfileobj(inp, out)
            (folder / name).chmod(0o755 if name in ('isletctl','tailscale','tailscaled') else 0o644)
    if version((folder / 'VERSION').read_text().strip()) != candidate:
        raise ValueError('version mismatch')
    return True


def identity():
    data = json.loads(subprocess.check_output([ROOT / 'isletctl', 'status'], timeout=12, stderr=subprocess.DEVNULL))
    if not data['ready'] or not data['id'] or not data['addresses']:
        raise ValueError('engine not ready')
    return data['id'], sorted(data['addresses'])


def restart(expected):
    subprocess.run(['systemctl', 'restart', 'isletlink-native.service'], check=True, timeout=75)
    for _ in range(40):
        time.sleep(2)
        try:
            if identity() == expected:
                return
        except (ValueError, OSError, subprocess.SubprocessError):
            continue
    raise ValueError('identity or health mismatch')


def apply(folder):
    expected = identity()
    backup = ROOT / '.previous'
    backup.mkdir(exist_ok=True, mode=0o700)
    for name in FILES:
        shutil.copy2(ROOT / name, backup / name)
    marker = ROOT / '.updating'
    marker.write_text(json.dumps(expected))
    try:
        for name in FILES:
            os.replace(folder / name, ROOT / name)
        restart(expected)
    except Exception:
        rollback()
        raise
    marker.unlink()


def rollback():
    marker = ROOT / '.updating'
    expected = tuple(json.loads(marker.read_text()))
    for name in FILES:
        shutil.copy2(ROOT / '.previous' / name, ROOT / '.restore')
        os.replace(ROOT / '.restore', ROOT / name)
    restart(expected)
    marker.unlink()


def main():
    from fleet import text
    os.umask(0o077)
    with (ROOT / '.update-lock').open('a') as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        if (ROOT / '.updating').exists():
            rollback()
            return
        with tempfile.TemporaryDirectory(dir=ROOT) as tmp:
            folder = Path(tmp)
            if stage(folder):
                apply(folder)
                print(text('updated'))
            else:
                print(text('current'))


if __name__ == '__main__':
    main()
