import importlib.util
import sys
from pathlib import Path
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "docker/agent"))
spec = importlib.util.spec_from_file_location("agent", Path(__file__).resolve().parents[1] / "docker/agent/agent.py")
agent = importlib.util.module_from_spec(spec)
spec.loader.exec_module(agent)
env = dict(CONTROL_URL="https://control.mesh.test", NODE_NAME="nas-app", APP_TARGET="proxy:8443")


class Config(unittest.TestCase):
    def test_role_owns_listener(self):
        self.assertEqual(agent.expected(agent.settings(env)), {"443": {"TCPForward": "proxy:8443"}})
        storage = agent.settings(dict(env, ROLE="storage", APP_TARGET="unused:9000"))
        self.assertEqual(agent.expected(storage), {"445": {"TCPForward": "127.0.0.1:445"}})

    def test_reject_missing_or_arbitrary_config(self):
        for changes in ({"CONTROL_URL": ""}, {"CONTROL_URL": "https://net.example.com"},
                        {"CONTROL_URL": "http://plain.test"}, {"CONTROL_URL": "https://user@site.test"},
                        {"ROLE": "router"}, {"NODE_NAME": "bad name"}, {"APP_TARGET": "proxy:65536"},
                        {"APP_TARGET": "10.0.0.1:80"}, {"APP_TARGET": "remote.test:443"}):
            with self.assertRaises(ValueError):
                agent.settings(dict(env, **changes))

    def test_only_matching_control_and_single_tag(self):
        cfg = agent.settings(env)
        snapshot = {"BackendState": "Running", "Self": {"Tags": ["tag:islet-app"]}}
        with patch.object(agent, "cli", return_value='{"ControlURL":"https://control.mesh.test"}'):
            self.assertTrue(agent.verify(cfg, snapshot))
            for tags in ([], ["tag:islet-storage"], ["tag:islet-app", "tag:islet-storage"]):
                with self.assertRaises(ValueError):
                    agent.verify(cfg, dict(snapshot, Self={"Tags": tags}))
        with patch.object(agent, "cli", return_value='{"ControlURL":"https://another.mesh.test"}'):
            with self.assertRaises(ValueError):
                agent.verify(cfg, snapshot)


if __name__ == "__main__":
    unittest.main()
