import importlib.util
import unittest
from pathlib import Path

spec = importlib.util.spec_from_file_location("access", Path(__file__).resolve().parents[1] / "access/policy.py")
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)


def policy(users=None, addresses=None):
    return module.render(dict(web_users=users or [], storage_addresses=addresses or []))


class Policy(unittest.TestCase):
    def test_default(self):
        self.assertEqual(len(policy()["acls"]), 1)
        self.assertEqual(policy()["tagOwners"], {"tag:islet-app": [], "tag:islet-storage": []})

    def test_narrow(self):
        rules = policy(["owner@", "owner@"], ["100.64.0.9", "fd7a:115c:a1e0::9"])["acls"]
        self.assertEqual([r["dst"] for r in rules[1:]], [["tag:islet-app:443"], ["tag:islet-storage:445"]])
        self.assertTrue(all(r["proto"] == "tcp" for r in rules[1:]))

    def test_no_wildcards(self):
        for invalid in ("*", "group:test", "tag:other", "owner@\n", "autogroup:member", "@"):
            with self.assertRaises(ValueError):
                policy([invalid])
        for invalid in ("0.0.0.0/0", "100.64.0.0/10", "127.0.0.1", "10.0.0.1", "::", "*", 123):
            with self.assertRaises(ValueError):
                policy([], [invalid])


if __name__ == "__main__":
    unittest.main()
