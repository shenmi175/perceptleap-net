"""Docker path checks use memory only, the state volume holds the opt-in."""
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch, Mock

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "docker/agent"))
import keepalive as ka


def peer(number, **changes):
    data = dict(ID=str(number), UserID=3, InEngine=True, Online=True, InNetworkMap=True,
                TailscaleIPs=["100.64.0."+str(number)], RxBytes=0, TxBytes=0)
    data.update(changes)
    return data


def state(**changes):
    data = dict(BackendState="Running", Self=peer(1), Peer={"test": peer(2)})
    data.update(changes)
    return data


def transfer(s):
    for p in s["Peer"].values():
        p.update(RxBytes=4096, TxBytes=65536, InEngine=True)


def active():
    paths, s = ka.RecentPaths(), state()
    paths.select(s, 0, 1000)
    transfer(s)
    for now in range(5, 50, 5):
        assert paths.select(s, now, 1000+now) is None
    return paths, s


class Scheduler(unittest.TestCase):
    def test_activity_gates_rechecks_and_small_probes_cannot_extend_a_path(self):
        p, s = active()
        self.assertEqual(p.select(s, 50, 1050)[2], "100.64.0.2")
        for now in range(55, 605, 5):
            row = s["Peer"]["test"]
            row["RxBytes"] += 90
            row["TxBytes"] += 90
            self.assertIsNotNone(p.select(s, now, 1000+now))
        self.assertIsNone(p.select(s, 605, 1605))
        self.assertFalse(p.active)
        self.assertIsNone(p.select(state(), 610, 1610))

    def test_offline_withdrawn_or_changed_peers_are_immediately_forgotten(self):
        for update in [
            {"Online": False}, {"Expired": True}, {"KeyExpiry": "1970-01-01T00:17:31.004521Z"},
            {"KeyExpiry": "unknown"}, {"InNetworkMap": False}, {"InEngine": False}, {"ID": "1"},
            {"ID": "3"}, {"UserID": 6}, {"RxBytes": 0}, {"TailscaleIPs": ["100.64.0.9"]},
            {"TailscaleIPs": ["127.0.0.1"]}, {"TailscaleIPs": ["100.64.0.1"]},
            {"TailscaleIPs": ["fd7a:115c:a1e0::9%zone"]}]:
            p, s = active()
            s["Peer"]["test"].update(update)
            self.assertIsNone(p.select(s, 50, 1050), update)
            self.assertFalse(p.active)
        for update in [dict(Self=peer(8)), dict(Health=["control unavailable"]),
                       dict(Self=peer(1, Online=False)), dict(Peer={}), dict(BackendState="Stopped")]:
            p, s = active()
            self.assertIsNone(p.select({**s, **update}, 50, 1050))
            self.assertFalse(p.active)
        p, s = active()
        self.assertIsNone(p.select(s, 70, 1070))
        self.assertIsNone(p.select(s, 50, 1080))

    def test_busy_peers_need_no_probes_and_capacity_is_bounded(self):
        p = ka.RecentPaths()
        s = state(Peer={str(i): peer(i, InEngine=False) for i in range(2, 50)})
        p.select(s, 0, 1000)
        transfer(s)
        for now in range(5, 95, 5):
            for q in s["Peer"].values():
                q["RxBytes"] += 10240
                q["TxBytes"] += 10240
            self.assertIsNone(p.select(s, now, now+1000))
            self.assertEqual(len(p.active), ka.MAX_ACTIVE)
        self.assertEqual(ka.address(peer(2,TailscaleIPs=["fd7a:115c:a1e0::7"])), "fd7a:115c:a1e0::7")

    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        path = Path(folder.name)
        self.addCleanup(folder.cleanup)
        change = patch.multiple(ka, FLAG=path/"enabled", STATS=path/"stats")
        change.start()
        self.addCleanup(change.stop)
        self.config = {"services":{"443":"web:8443"}}

    def test_disabled_by_default_and_opt_out_clears_previous_targets(self):
        runner = Mock()
        keeper = ka.Keeper(runner)
        self.addCleanup(keeper.close)
        keeper.paths, s = active()
        self.assertFalse(ka.command(self.config, "status")["enabled"])
        keeper.tick(s)
        runner.assert_not_called()
        self.assertTrue(ka.command(self.config, "on")["enabled"])
        keeper.tick(s)
        self.assertFalse(keeper.paths.active)
        keeper.paths, s = active()
        self.assertTrue(ka.command(self.config, "on")["enabled"])
        with patch.object(ka.time, "monotonic", return_value=50):
            keeper.tick(s)
            self.assertTrue(keeper.job.result(timeout=2))
            keeper.tick(s)
        runner.assert_called_once_with("ping", "--tsmp", "--c=1", "--timeout=2s", "100.64.0.2", timeout=4)
        info = ka.command(self.config, "status")
        self.assertEqual(info, dict(enabled=True,active=1,sent=1,answered=1))
        self.assertNotIn("100.64.", ka.STATS.read_text())
        self.assertFalse(ka.command(self.config, "off")["enabled"])
        keeper.tick(s)
        self.assertFalse(keeper.paths.active)
        self.assertFalse(ka.command(self.config, "status")["sent"])
        for cfg, action in [({}, "on"), ({"services": {}}, "on"), (self.config, "bad")]:
            self.assertRaises(ValueError, ka.command, cfg, action)

    def test_probe_timeout_never_restarts_a_tunnel_or_creates_a_queue(self):
        runner = Mock(side_effect=subprocess.TimeoutExpired("test", 4))
        keeper = ka.Keeper(runner)
        self.addCleanup(keeper.close)
        ka.command(self.config, "on")
        keeper.tick(state())
        keeper.paths, s = active()
        with patch.object(ka.time, "monotonic", return_value=50):
            keeper.tick(s)
            self.assertFalse(keeper.job.result(timeout=2))
            keeper.tick(s)
        self.assertEqual(keeper.sent, 1)
        self.assertEqual(keeper.answered, 0)
        self.assertFalse(keeper.paths.active)
        keeper.tick({"Self": "bad"})
        self.assertFalse(keeper.paths.active)


if __name__ == "__main__":
    unittest.main()
