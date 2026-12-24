"""End-to-end offline TLS feed. No production site, credentials or service manager."""
import importlib.util
import json
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
import unittest.mock

spec = importlib.util.spec_from_file_location('updater', 'native/update.py')
u = importlib.util.module_from_spec(spec)
spec.loader.exec_module(u)
with tempfile.TemporaryDirectory() as temp:
    d = Path(temp)
    u.ROOT = u.STATE = d
    u.PIN = d/'pub'
    (d/'VERSION').write_text('0.32.0')
    def ssl(*args):
        subprocess.run(['openssl',*args],check=True,stderr=subprocess.DEVNULL)
    ssl('req','-x509','-newkey','rsa:2048','-nodes','-subj','/CN=local','-addext','subjectAltName=IP:127.0.0.1','-days','1','-keyout',d/'tls','-out',d/'cert')
    os.environ['SSL_CERT_FILE'] = str(d/'cert')
    ssl('genpkey','-algorithm','Ed25519','-out',d/'key')
    ssl('pkey','-in',d/'key','-pubout','-out',u.PIN)
    shutil.copyfile('dist/'+u.PACKAGE+'.tar.gz',d/'archive')
    (d/'manifest').write_text(json.dumps(dict(package=u.PACKAGE,version=Path('native/VERSION').read_text().strip(),sha256=u.digest(d/'archive'))))
    ssl('pkeyutl','-sign','-rawin','-inkey',d/'key','-in',d/'manifest','-out',d/'signature')
    server = subprocess.Popen(['node','tests/native-feed.mjs',temp], stdout=subprocess.PIPE)
    try:
        cfg = json.loads(server.stdout.readline())
        (d/'binding.json').write_text(json.dumps(dict(url=cfg['url'],name=cfg['name'])))
        (d/'fleet.json').write_text('{"token":"denied"}')
        try:
            u.fetch('manifest',d/'bad',4096)
        except ValueError:
            pass
        else:
            raise AssertionError('anonymous access')
        (d/'fleet.json').write_text(json.dumps(dict(token=cfg['token'])))
        folder=d/'stage'
        folder.mkdir()
        assert u.stage(folder)
        print('Authenticated native TLS feed, signature, archive and version verified')
    finally:
        server.terminate()
        server.wait()
