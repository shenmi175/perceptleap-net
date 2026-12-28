"""Single writer. One manifest commits both schedule and recovery points."""
import datetime as dt
import fcntl
import json
import os
from pathlib import Path
import re
import secrets
import shutil
import socketserver
import tempfile
import time
import traceback

from archive import BASE, LIMIT, M, encode, require, seal, sha, snapshot

ROOT = Path('/var/lib/isletlink-backup')
CONF = Path('/etc/isletlink-backup')
ZONE = dt.timezone(dt.timedelta(hours=8))
# The old desktop reads failure as a label. Store stable codes and keep the
# v1 label on the wire while earlier clients and old manifests are supported.
V1_FAILURE = {'busy':'部署或轮换中，请稍后重试','snapshot':'请检查空间、限额与快照一致性'}


def following(s,now):
    t = dt.datetime.fromtimestamp(now,ZONE)
    hour,minute = map(int,s['time'].split(':'))
    when = t.replace(hour=hour,minute=minute,second=0,microsecond=0)
    if s['period']==168:
        when += dt.timedelta(days=6-when.weekday())
    if s['period']==12:
        when = when.replace(hour=hour%12)
    while when<=t:
        when += dt.timedelta(hours=s['period'])
    return int(when.timestamp())


def space():
    require(shutil.disk_usage(ROOT).free>1024*M+48*M)


def commit(path,data):
    tmp = ROOT/'pending'
    with tmp.open('wb') as f:
        f.write(data)
        f.flush()
        os.fsync(f.fileno())
    require(sha(tmp.read_bytes())==sha(data))
    tmp.replace(path)
    fd = os.open(ROOT,os.O_DIRECTORY)
    try:
        os.fsync(fd)
    finally:
        os.close(fd)


class Agent:
    def __init__(self):
        self.pin = (CONF/'pin').read_text().strip()
        self.manifest = ROOT/'manifest.json'
        if not self.manifest.exists():
            require(not any(ROOT.glob('*.ilb')))
            self.save(dict(enabled=False,keep=3,period=24,time='04:30',points=[],next=None,failure=''))
        self.clean(self.load())

    def load(self):
        s = json.loads(self.manifest.read_bytes())
        require(s['site']==self.pin and len(s['points'])<=3)
        for p in s['points']:
            require(re.fullmatch('[0-9a-f]{32}',p['id']))
        return s

    def clean(self,s):
        (ROOT/'pending').unlink(missing_ok=True)
        referenced = {p['id']+'.ilb' for p in s['points']}
        for path in ROOT.glob('*.ilb'):
            if path.name not in referenced and re.fullmatch(r'[a-f0-9]{32}\.ilb',path.name):
                path.unlink()
        for path in ROOT.glob('work-*'):
            shutil.rmtree(path)

    def save(self,s):
        s.update(revision=secrets.token_hex(16),site=self.pin)
        commit(self.manifest,json.dumps(s).encode())
        self.clean(s)

    def create(self,s,source):
        space()
        require(sum(f.stat().st_size for f in ROOT.glob('*.ilb'))<=3*LIMIT)
        with (BASE/'.deploy.lock').open('r') as lock:
            fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
            with tempfile.TemporaryDirectory(dir=ROOT,prefix='work-') as work:
                data,signer = snapshot(Path(work),self.pin)
                blob = seal(data,signer,s['keys'])
        require(len(blob)<=LIMIT)
        space()
        point = dict(at=int(time.time()),id=secrets.token_hex(16),size=len(blob),sha256=sha(blob),source=source)
        commit(ROOT/(point['id']+'.ilb'),blob)
        s['points'].insert(0,point)
        s['failure']=''

    def run(self,c):
        s = self.load()
        op = c['op']
        now = int(time.time())
        if op=='tick' and (not s['enabled'] or now<s['next']):
            return
        if op in ('check','export'):
            point = next(p for p in s['points'] if p['id']==c['id'])
            path = ROOT/(point['id']+'.ilb')
            require(path.stat().st_size==point['size']<=LIMIT)
            data = path.read_bytes()
            require(sha(data)==point['sha256'])
            if op=='check':
                return dict(ok=True,checked=True)
            return dict(ok=True,blob=encode(data),sha256=point['sha256'])
        if op in ('manual','save','tick'):
            if op!='tick' and c.get('revision')!=s['revision']:
                return dict(error='stale')
            source = 'manual' if op=='manual' else 'scheduled'
            if op=='save':
                require(c['keep'] in (2,3) and c['period'] in (12,24,168) and type(c['enabled']) is bool)
                require(re.fullmatch(r'([01]\d|2[0-3]):[0-5]\d',c['time']))
                source = 'initial' if c['enabled'] and not s['enabled'] else None
                for k in ('keep','period','time','enabled'):
                    s[k] = c[k]
            if source:
                if 'keys' not in s:
                    require(set(c['keys'])=={'pub','wrapped'})
                    s['keys'] = c['keys']
                try:
                    self.create(s,source)
                except Exception as e:
                    traceback.print_exc()
                    s = self.load()
                    s['failure'] = 'busy' if isinstance(e,BlockingIOError) else 'snapshot'
                    if op=='tick':
                        s['next']=now+300
                    self.save(s)
                    return self.status(s)
            if op!='manual':
                s['next']=following(s,now+(3600 if source else 0)) if s['enabled'] else None
            s['points']=s['points'][:s['keep']]
            self.save(s)
        else:
            require(op=='status')
        return self.status(s)

    def status(self,s):
        value=s.get('failure','')
        code=value if value in V1_FAILURE else next((k for k,v in V1_FAILURE.items() if v==value),'')
        return {**{k:v for k,v in s.items() if k not in ('keys','site')},
                'failureCode':code,'failure':V1_FAILURE.get(code,value),
                'ok':True,'used':sum(p['size'] for p in s['points']),'ready':'keys' in s}


class Handler(socketserver.StreamRequestHandler):
    def handle(self):
        self.connection.settimeout(5)
        try:
            line=self.rfile.readline(4097)
            require(len(line)<=4096)
            cmd=json.loads(line)
            require(cmd['op'] in ('status','manual','save','check','export'))
            result=agent.run(cmd)
        except Exception:
            result=dict(error='backupFailed')
        self.wfile.write(json.dumps(result).encode())


if __name__=='__main__':
    os.umask(0o077)
    agent=Agent()
    sock=BASE/'bridge/backup.sock'
    sock.unlink(missing_ok=True)
    with socketserver.UnixStreamServer(str(sock),Handler) as server:
        os.chown(sock,65432,65432)
        sock.chmod(0o600)
        server.timeout=15
        while True:
            agent.run({'op':'tick'})
            server.handle_request()
