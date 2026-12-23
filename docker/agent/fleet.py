"""Opt-in, outbound only. Never accept commands or backend addresses from the API."""
import http.client
import json
import os
from pathlib import Path
import re
import ssl
import time
from urllib.parse import urlsplit

TOKEN = Path('/state/fleet.json')
BOOT = Path('/tmp/enroll.key')

def send(cfg, **data):
    site = urlsplit(cfg['url'])
    conn = http.client.HTTPSConnection(site.hostname, site.port, timeout=12, context=ssl.create_default_context())
    try:
        conn.request('POST', '/_islet/devices/agent',
                     json.dumps(dict(name=cfg['name'], **data)),
                     {'Content-Type':'application/json','X-Islet-Client':'agent'})
        res = conn.getresponse()
        if res.status == 403 and data.get('op') == 'claim':
            print('接入码已过期、已使用或与站点及配置不匹配。', flush=True)
            raise SystemExit(42)
        if res.status != 200:
            raise ValueError('Management request refused. Check enrollment code, service mapping and site.')
        return json.loads(res.read(8192))
    finally:
        conn.close()

def prepare(cfg, key):
    if 'services' not in cfg:
        return key
    raw = os.environ.get('TCP_SERVICES','')
    if TOKEN.exists():
        if json.loads(TOKEN.read_text())['routes'] != raw:
            raise ValueError('Managed service mapping changed. Restore the registered mapping.')
        if key.is_file() and not key.read_bytes().startswith(b'isl1-'):
            return key
        return BOOT
    if not key.is_file() or not key.read_bytes().startswith(b'isl1-'):
        return key
    result = send(cfg, op='claim', code=key.read_text().strip(), routes=raw)
    if not re.fullmatch('[a-f0-9]{64}',result['token']) or not result['key']:
        raise ValueError('Invalid enrollment response')
    BOOT.write_text(result['key'])
    TOKEN.write_text(json.dumps(dict(token=result['token'],routes=raw)))
    return BOOT

def monitor(cfg, inspect):
    token = json.loads(TOKEN.read_text())['token']
    failed = False
    while True:
        try:
            info = inspect(cfg, True)
            if info['ready']:
                BOOT.unlink(missing_ok=True)
                send(cfg, op='report', token=token, id=str(info['id']),
                     health=[entry['tcp'] for entry in info['backends']])
                if failed:
                    print('Health reporting restored')
                failed = False
        except Exception:
            if not failed:
                print('Health report unavailable. Retrying in 30s.')
            failed = True
        time.sleep(30)


def claim(cfg, key):
    # Only this transient container has a writable credentials mount.
    os.umask(0o077)
    if 'services' not in cfg or any(TOKEN.parent.iterdir()) or not key.read_bytes().startswith(b'isl1-'):
        raise ValueError('Expected fresh enrollment with an empty state volume')
    key.chmod(0o600)  # Verify write access before consuming an enrollment code.
    if prepare(cfg, key) != BOOT:
        raise ValueError('Missing enrollment result')
    key.write_bytes(BOOT.read_bytes())
    key.chmod(0o400)
    BOOT.unlink()
