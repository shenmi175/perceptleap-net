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
        if res.status in (403, 409, 410, 429) and data.get('op') in ('pairStart', 'pairPoll'):
            print('配对未获批准、组网码已失效或请求过于频繁。', flush=True)
            raise SystemExit(42)
        if res.status != 200:
            raise ValueError('请检查站点版本、网络和服务配置。')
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
        return key if key.is_file() else BOOT
    return key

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


def claim(cfg, key, entry=None):
    import sys
    os.umask(0o077)
    if 'services' not in cfg or any(TOKEN.parent.iterdir()) or key.exists():
        raise ValueError('Expected fresh enrollment with an empty state volume')
    host, sep, value = (entry if entry is not None else sys.stdin.readline(320)).strip().rpartition('/')
    code = value.upper().replace('-', '')
    if not re.fullmatch('[2-9A-HJ-NP-Z]{12}', code) or (sep and host.lower() != urlsplit(cfg['url']).hostname):
        print('请检查组网码和安装时配置的站点。', flush=True)
        raise SystemExit(42)
    raw = os.environ.get('TCP_SERVICES', '')
    invite = send(cfg, op='pairStart', number='000000000', routes=raw, code=code, kind=cfg.get('kind','docker'))
    if not re.fullmatch('[0-9]{9}', invite['number']) or not re.fullmatch('[a-f0-9]{48}', invite['ticket']):
        raise ValueError('Invalid pairing response')
    req = dict(number=invite['number'], routes=raw)
    print('等待主设备批准加入…', flush=True)
    deadline = time.monotonic() + 310
    while time.monotonic() < deadline:
        time.sleep(2)
        try:
            result = send(cfg, op='pairPoll', ticket=invite['ticket'], **req)
        except (OSError, http.client.HTTPException):
            continue
        if result.get('state') == 'pending':
            continue
        if not re.fullmatch('[a-f0-9]{64}', result['token']) or not result['key']:
            raise ValueError('Invalid enrollment response')
        with key.open('x') as stream:
            stream.write(result['key'])
        key.chmod(0o400)
        TOKEN.write_text(json.dumps(dict(token=result['token'], routes=raw)))
        print('已批准，正在启动 Agent。', flush=True)
        return
    print('配对等待超时。', flush=True)
    raise SystemExit(42)
