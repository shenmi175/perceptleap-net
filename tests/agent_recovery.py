"""Unit tests for the Docker supervisor and native local-API watchdog."""
import json
import subprocess
import sys
import unittest
from pathlib import Path
from unittest.mock import Mock, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'docker/agent'))
import agent
import fleet


class LocalHealth(unittest.TestCase):
    def test_discontinuous_local_errors_do_not_force_recovery(self):
        clock = Mock(return_value=0)
        watch = fleet.EngineWatch(clock=clock)
        watch.failed()
        clock.return_value = 89.99
        watch.failed()
        watch.success()
        clock.return_value = 120
        watch.failed()
        clock.return_value = 210
        with self.assertRaisesRegex(ValueError, "unresponsive"):
            watch.failed()

    @patch.object(agent.time, "time", return_value=1000)
    @patch.object(agent.subprocess, "run")
    def test_fresh_sample_can_be_offline(self, run, _):
        for age, valid in [(1, True), (45, True), (46, False), (-91, False)]:
            run.return_value = Mock(stdout=json.dumps({"sampleAt": 1000 * (1000 - age), "live": False}))
            self.assertEqual(agent.monitor_responding(), valid)
        for value in [b"bad", b"{}", b"null", b'{"sampleAt":null}']:
            run.return_value = Mock(stdout=value)
            self.assertFalse(agent.monitor_responding())
        run.side_effect = subprocess.TimeoutExpired("status", 4)
        self.assertFalse(agent.monitor_responding())

    @patch.object(agent.time, "monotonic")
    @patch.object(agent, "monitor_responding")
    @patch.object(agent.subprocess, "Popen")
    def test_only_restart_monitor_after_consecutive_failures(self, spawn, alive, clock):
        proc = Mock()
        proc.poll.return_value = None
        spawn.return_value = proc
        alive.side_effect = [False, False, True, False, False, False]
        monitor = agent.Monitor()
        for now in (0, 10, 25, 40, 55, 70, 84):
            clock.return_value = now
            monitor.tick()
        self.assertEqual(spawn.call_count, 1)
        proc.terminate.assert_not_called()
        clock.return_value = 85
        monitor.tick()
        self.assertEqual(spawn.call_count, 2)
        proc.terminate.assert_called_once()
        self.assertEqual(spawn.call_args.args[0], [agent.MONITOR, "container"])

    @patch.object(agent.time, "monotonic")
    @patch.object(agent.subprocess, "Popen", side_effect=OSError)
    def test_failed_launch_is_backed_off(self, spawn, clock):
        monitor = agent.Monitor()
        for now in (0, 1, 9, 10, 20, 29, 30, 69, 70):
            clock.return_value = now
            monitor.tick()
        self.assertEqual(spawn.call_count, 4)


if __name__ == "__main__":
    unittest.main()
