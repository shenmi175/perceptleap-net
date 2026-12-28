import json
import os
from pathlib import Path
import sqlite3
import subprocess
import tempfile
import unittest
from unittest.mock import patch

from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey
from cryptography.exceptions import InvalidTag

import agent
import archive as a


class TestBackup(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        root=Path(self.tmp.name)
        agent.BASE=agent.CONF=root
        agent.ROOT=root/'store'
        agent.ROOT.mkdir()
        (root/'.deploy.lock').touch()
        for name in a.FILES:
            f=a.FILES[name]=root/name
            f.parent.mkdir(parents=True,exist_ok=True)
            if name not in a.DATABASES:
                f.write_text('test')
        key=Ed25519PrivateKey.generate()
        self.pin=a.sha(a.pub(key))
        (root/'pin').write_text(self.pin)
        a.FILES['devices/data/site-key.pem'].write_bytes(key.private_bytes(a.ser.Encoding.PEM,a.ser.PrivateFormat.PKCS8,a.ser.NoEncryption()))
        a.FILES['devices/data/site-enrolled'].write_text(json.dumps(['net','id',self.pin]))
        for name,sql in zip(a.DATABASES,(
          "create table nodes(id,machine_key,user_id,deleted_at);create table users(id,provider_identifier,deleted_at);insert into nodes values (1,'machine',2,null);insert into users values (2,'user',null);",
          'create table notes(device,note);',
          "create table invitations(code);create table receipts(ticket);create table masters(subject,id,machine);insert into masters values ('user',1,'machine');")):
            db=sqlite3.connect(a.FILES[name])
            self.addCleanup(db.close)
            db.executescript('pragma journal_mode=wal;'+sql)
        self.keys=json.loads(subprocess.check_output(['node','-e',"""require('./desktop/backup').protect('local-test-passphrase').then(k=>console.log(JSON.stringify(k)))"""],cwd=Path(__file__).resolve().parents[2]))
        self.service=agent.Agent()

    def runop(self,op,**args):
        return self.service.run(dict(op=op,revision=self.service.load()['revision'],**args))

    def test_roundtrip(self):
        self.assertFalse(self.runop('status')['enabled'])
        s=self.runop('save',enabled=True,period=24,time='04:30',keys=self.keys,keep=3)
        self.assertNotIn('keys',s)
        point=s['points'][0]
        blob=a.decode(self.runop('export',id=point['id'])['blob'])
        self.assertTrue(self.runop('check',id=point['id'])['checked'])
        out=agent.BASE/'out'
        a.restore(blob,'local-test-passphrase',self.pin,out)
        with sqlite3.connect(out/a.DATABASES[2]) as conn:
            self.assertEqual(conn.execute("SELECT count(*) FROM sqlite_master WHERE name IN ('invitations','receipts')").fetchone()[0],0)
        self.assertTrue((out/'devices/data/pairing.db').exists())
        with self.assertRaises(InvalidTag):
            a.restore(blob,'incorrect',self.pin)
        with self.assertRaises(ValueError):
            a.restore(blob,'local-test-passphrase','0'*64)
        path=agent.ROOT/(point['id']+'.ilb')
        path.write_bytes(blob[:-1]+bytes([blob[-1]^1]))
        with self.assertRaises(ValueError):
            self.runop('check',id=point['id'])

    def test_failure_code_survives_upgrades(self):
        for code,v1 in agent.V1_FAILURE.items():
            for stored in (code,v1):
                result=self.service.status(dict(points=[],failure=stored))
                self.assertEqual(result['failureCode'],code)
                self.assertEqual(result['failure'],v1)
        with patch.object(self.service,'create',side_effect=BlockingIOError()),patch('traceback.print_exc'):
            busy=self.runop('manual',keys=self.keys)
            self.assertEqual(busy['failureCode'],'busy')
            self.assertEqual(self.service.load()['failure'],'busy')
        with patch.dict('os.environ',ISLETLINK_LANG='en'):
            self.assertIn('passphrase',a.restore_text('password'))
        with patch.dict('os.environ',ISLETLINK_LANG='zh-Hans'):
            self.assertIn('恢复',a.restore_text('password'))

    def test_limits(self):
        s=self.runop('manual',keys=self.keys)
        for _ in range(4):
            s=self.runop('manual')
        self.assertEqual(len(s['points']),3)
        for option in [patch.object(agent,'LIMIT',1),patch.object(agent,'space',side_effect=OSError())]:
            with option,patch('traceback.print_exc'):
                failed=self.runop('manual')
                self.assertTrue(failed['failure'])
                self.assertEqual(failed['failureCode'],'snapshot')
                self.assertEqual(s['points'],failed['points'])
        s=self.runop('save',enabled=True,time='04:30',period=12,keep=2)
        with patch('time.time',return_value=s['next']+86400):
            self.runop('tick')
            self.runop('tick')
            self.assertEqual(self.runop('status')['points'][1],s['points'][0])
        self.runop('save',enabled=False,time='04:30',period=168,keep=2)
        (agent.ROOT/'pending').touch()
        self.assertFalse(agent.Agent().load()['enabled'])
        self.assertFalse((agent.ROOT/'pending').exists())
        self.assertEqual(len(list(agent.ROOT.glob('*.ilb'))),2)


if __name__=='__main__':
    unittest.main()
