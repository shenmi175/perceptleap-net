"""Offline integration of signed release verification, staging and rollback."""
import importlib.util
import json
from pathlib import Path
import shutil
import subprocess
import tempfile
from unittest.mock import Mock
import unittest

spec = importlib.util.spec_from_file_location('updater', 'native/update.py')
u = importlib.util.module_from_spec(spec)
spec.loader.exec_module(u)


class TestUpdate(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.TemporaryDirectory()
        cls.home = Path(cls.tmp.name)
        cls.key = cls.home / 'key'
        u.PIN = cls.home / 'public'
        subprocess.run(['openssl', 'genpkey', '-algorithm', 'ED25519', '-out', cls.key], check=True)
        subprocess.run(['openssl', 'pkey', '-in', cls.key, '-pubout', '-out', u.PIN], check=True)
        cls.archive = Path('dist') / (u.PACKAGE + '.tar.gz')
        cls.meta = dict(package=u.PACKAGE, sha256=u.digest(cls.archive), version=Path('native/VERSION').read_text().strip())

    @classmethod
    def tearDownClass(cls):
        cls.tmp.cleanup()

    def setUp(self):
        tmp = tempfile.TemporaryDirectory(dir=self.home)
        self.addCleanup(tmp.cleanup)
        folder = Path(tmp.name)
        self.folder = folder / 'files'
        self.folder.mkdir()
        u.ROOT = folder / 'current'
        u.ROOT.mkdir()
        for name in u.FILES:
            (u.ROOT / name).write_text('0.32.0')
        manifest = folder / 'manifest'
        manifest.write_text(json.dumps(self.meta))
        subprocess.run(['openssl','pkeyutl','-sign','-rawin','-inkey',self.key,'-in',manifest,'-out',folder/'signature'],check=True)
        u.fetch = lambda part, dest, size: shutil.copyfile(self.archive if part=='archive' else folder/part, dest)
        u.identity = lambda: ('81',['100.64.0.81'])
        u.restart = Mock()

    def test_upgrade(self):
        self.assertTrue(u.stage(self.folder))
        u.apply(self.folder)
        self.assertEqual((u.ROOT/'VERSION').read_text().strip(), self.meta['version'])
        self.assertEqual((u.ROOT/'.previous/VERSION').read_text(),'0.32.0')
        u.restart.assert_called_once_with(u.identity())

    def test_rollback(self):
        self.assertTrue(u.stage(self.folder))
        u.restart.side_effect = [ValueError('health'),None]
        with self.assertRaises(ValueError):
            u.apply(self.folder)
        self.assertEqual(u.restart.call_count,2)
        for name in u.FILES:
            self.assertEqual((u.ROOT/name).read_text(),'0.32.0')

    def test_current(self):
        (u.ROOT/'VERSION').write_text(self.meta['version'])
        self.assertFalse(u.stage(self.folder))
        self.assertFalse((self.folder/'archive').exists())

    def test_tampered(self):
        (self.folder.parent/'manifest').write_text('{}')
        with self.assertRaises(subprocess.CalledProcessError):
            u.stage(self.folder)

    def test_corrupt(self):
        self.archive = self.folder.parent/'bad'
        self.archive.write_bytes(b'bad package')
        with self.assertRaisesRegex(ValueError,'mismatch'):
            u.stage(self.folder)

    def test_downgrade(self):
        (u.ROOT/'VERSION').write_text('9.0.0')
        with self.assertRaisesRegex(ValueError,'downgrade'):
            u.stage(self.folder)


if __name__ == '__main__':
    unittest.main()
