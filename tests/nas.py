import json
import runpy
import subprocess
import sys
import unittest
from pathlib import Path

root = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(root))
from access.private_dns import records, yaml_records

nas = runpy.run_path(root / 'docker/nas/nasctl')
example = (root / 'docker/nas/example.env').read_text()


class Nas(unittest.TestCase):
    def test_contract(self):
        parse = nas['parse']
        self.assertEqual(parse(example)['APP_ALIAS'], 'web')
        for pattern, invalid in [('web', 'localhost'), ('web', '172.17.0.1'), ('web', 'site.test'),
                                 ('web', '$VAR'), ('8080', '0'), ('8080', '65536'),
                                 ('nas.mesh.', '*.'), ('nas.mesh.', 'name/path.'),
                                 ('my-app', 'islet-edge'), ('my-app', 'host'), ('my-app', 'none')]:
            with self.subTest(invalid=invalid), self.assertRaises(ValueError):
                parse(example.replace(pattern, invalid))
        with self.assertRaises(ValueError):
            parse(example + '\nAPP_PORT=8080')
        with self.assertRaises(ValueError):
            parse(example + '\nCOMPOSE_FILE=test.yaml')

    def test_config(self):
        base = {'name':'photos.mesh.test.org','type':'A','value':'100.64.0.5'}
        self.assertEqual(yaml_records([], 'mesh.test.org'), '')
        self.assertIn('value: "100.64.0.5"', yaml_records([base], 'mesh.test.org'))
        for data in [None, 1, {}, [None], [base, base], [dict(base, type='AAAA')],
                     [dict(base, type='CNAME')], [dict(base, value='192.0.2.1')],
                     [dict(base, value='100.64.0.7%eth0')], [dict(base, name='other.net')],
                     [dict(base, name='www.extra.mesh.test.org')], [dict(base, extra='field')]]:
            with self.assertRaises(ValueError):
                yaml_records(data, 'mesh.test.org')

    def test_single_family_alias_still_checks_every_host(self):
        one = dict(id=1, givenName="nas", ipAddresses=["100.64.0.5","fd7a:115c:a1e0::5"])
        two = dict(id=2, givenName="desk", ipAddresses=["100.64.0.6"])
        addresses = records([one], "mesh.test.org", ["photos=1"])
        for family, wanted in [("ipv4",addresses[:1]), ("ipv6",addresses[1:]), ("auto",addresses)]:
            self.assertEqual(records([one], "mesh.test.org", ["photos=1"], family), wanted)
        with self.assertRaises(ValueError):
            records([one,two], "mesh.test.org", ["photos=1","drive=2"], "ipv6")
        with self.assertRaises(ValueError):
            records([one], "mesh.test.org", ["photos=1"], "dual")
        with self.assertRaises(ValueError):
            records([dict(one, ipAddresses=["100.64.0.5","::1"])], "mesh.test.org", ["photos=1"], "ipv4")
        with self.assertRaises(ValueError):
            records([dict(one, ipAddresses=one["ipAddresses"] + ["100.64.0.8"])],
                    "mesh.test.org", ["photos=1"], "ipv6")

    def test_dns_cli(self):
        tool = [sys.executable, root / "access/private_dns.py", "--suffix", "mesh.test.org"]
        inventory = [{"id": 1, "givenName": "nas", "ipAddresses": ["fd7a:115c:a1e0::5", "100.64.0.5"]},
                     {"id": 2, "givenName": "phone", "ipAddresses": ["100.64.0.6"]}]
        for family, types in [([], ["A", "AAAA"]), (["ipv4"], ["A"]), (["ipv6"], ["AAAA"])]:
            args = ["--family", *family] if family else []
            data = subprocess.check_output([*tool, *args, "photos=1"], input=json.dumps(inventory), text=True)
            self.assertEqual([x["type"] for x in json.loads(data)], types)
        result = subprocess.run([*tool, "--family", "ipv6", "photos=1", "video=2"],
                                input=json.dumps(inventory), text=True, capture_output=True)
        self.assertNotEqual(result.returncode, 0)
        self.assertEqual(result.stdout, "")
        self.assertIn("video.mesh.test.org", result.stderr)

    def test_render(self):
        base = dict(id=1, givenName='nas', ipAddresses=['100.64.0.5', 'fd7a:115c:a1e0::5'])
        def render(*aliases, nodes=(base,)):
            return records({'nodes':list(nodes)}, 'mesh.test.org', aliases)
        data = render('photos=1')
        self.assertEqual(data, [{'name':'photos.mesh.test.org','type':'A','value':'100.64.0.5'},
                                {'name':'photos.mesh.test.org','type':'AAAA','value':'fd7a:115c:a1e0::5'}])
        self.assertEqual(records([{'id':'1','given_name':'nas','ip_addresses':base['ipAddresses']}],
                                 'mesh.test.org', ['photos=1']), data)
        for aliases in [('nas=1',),('photos=1', 'photos=1'),('*.test=1',),('2=1',),('app=2',),('app=00',)]:
            with self.assertRaises(ValueError):
                render(*aliases)
        for nodes in [(), (None,), (base, base), (dict(base, expiry='2024-01-01T00:00:00Z'),),
                      (dict(base, givenName='photos.mesh.test.org.'),),
                      (dict(base, ipAddresses=['192.0.2.1']),), (dict(base,ipAddresses=['::1']),),
                      (dict(base, ipAddresses=['100.64.0.5', '100.64.0.5']),),
                      (dict(base, ipAddresses=['fd7a:115c:a1e0::1%eth0']),)]:
            with self.assertRaises(ValueError):
                render('photos=1',nodes=nodes)


if __name__=='__main__':
    unittest.main()
