"""Opt-in Docker server path checks. No service connections or stored peer list."""
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime
from ipaddress import ip_address, ip_network
import json
from pathlib import Path
import re
import subprocess
import time

FLAG = Path("/state/path-keepalive")
STATS = Path("/tmp/path-keepalive.json")
V4 = ip_network("100.64.0.0/10")
V6 = ip_network("fd7a:115c:a1e0::/48")
IDLE_SECONDS = 45
RETIRE_SECONDS = 600
MAX_ACTIVE = 8
MIN_DATA = 16 * 1024


def command(cfg, action):
    if "services" not in cfg or action not in {"status", "on", "off"}:
        raise ValueError('keepalive_usage')
    if action == "on":
        if not cfg["services"]:
            raise ValueError('keepalive_service')
        if not FLAG.is_file():
            FLAG.touch(mode=0o600, exist_ok=False)
    elif action == "off":
        FLAG.unlink(missing_ok=True)
    enabled = FLAG.is_file()
    result = dict(enabled=enabled, active=0, sent=0, answered=0)
    if enabled and action == "status":
        try:
            data = json.loads(STATS.read_text())
            if data["generation"] == FLAG.stat().st_mtime_ns and abs(time.time()-data["at"]) < 20:
                result.update({k: int(data[k]) for k in ("active", "sent", "answered")})
        except (OSError, ValueError, TypeError, KeyError):
            pass
    return result


def eligible(node, now):
    if not (node.get("ID") and node.get("Online") and node.get("InNetworkMap")) or node.get("Expired"):
        return False
    expiry = node.get("KeyExpiry")
    if not expiry:
        return True
    try:
        stamp = re.sub(r"\.\d+", "", expiry).replace("Z", "+00:00")
        parsed = datetime.fromisoformat(stamp)
        return parsed.tzinfo is not None and parsed.timestamp() > now+8
    except (TypeError, ValueError, OverflowError):
        return False


def address(node):
    for raw in node.get("TailscaleIPs") or []:
        if not isinstance(raw, str) or "%" in raw:
            continue
        try:
            ip = ip_address(raw)
        except ValueError:
            continue
        if ip in V4 or ip in V6:
            return str(ip)


class RecentPaths:
    """Only real two-way activity arms a path. Probes cannot renew the lease."""
    def __init__(self):
        self.prev = {}
        self.active = {}
        self.owner = self.last = None

    def select(self, status, now, wall):
        me = status.get("Self") or {}
        owner = (me.get("ID"), address(me))
        valid = (status.get("BackendState") == "Running" and not status.get("Health")
                 and owner[1] and eligible(me, wall))
        if not valid or self.owner != owner or self.last is None or not 0 <= now-self.last <= 20:
            self.prev.clear()
            self.active.clear()
        self.owner, self.last = owner, now
        if not valid:
            return
        current, paths = {}, {}
        for peer in (status.get("Peer") or {}).values():
            if not eligible(peer, wall) or peer["ID"] == owner[0]:
                continue
            ip = address(peer)
            if not ip or ip in me["TailscaleIPs"]:
                continue
            key = peer["ID"], peer.get("UserID"), ip
            rx, tx = peer.get("RxBytes", 0), peer.get("TxBytes", 0)
            if not all(isinstance(n, int) and n >= 0 for n in (rx, tx)):
                continue
            current[key] = rx, tx
            if not peer.get("InEngine") or key not in self.prev:
                continue
            before_rx, before_tx = self.prev[key]
            if rx < before_rx or tx < before_tx:
                continue
            if rx > before_rx and tx > before_tx and (rx - before_rx) + (tx - before_tx) >= MIN_DATA:
                paths[key] = now+RETIRE_SECONDS, now+IDLE_SECONDS
            elif key in self.active and self.active[key][0] > now:
                paths[key] = self.active[key]
        self.prev = current
        # Prefer recent transfers. Among those, service the oldest due path.
        self.active = dict(sorted(paths.items(), key=lambda item: -item[1][0])[:MAX_ACTIVE])
        return min((key for key, (_, due) in self.active.items() if due <= now),
                   key=lambda key: self.active[key][1], default=None)


class Keeper:
    """Optional, independent of the engine watchdog and the Go monitor."""
    def __init__(self, cli):
        self.cli = cli
        self.worker = ThreadPoolExecutor(max_workers=1)
        self.job = self.generation = None
        self.paths = RecentPaths()
        self.sent = self.answered = 0

    def send(self, ip):
        try:
            self.cli("ping", "--tsmp", "--c=1", "--timeout=2s", ip, timeout=4)
            return True
        except (OSError, subprocess.SubprocessError):
            return False

    def tick(self, status):
        try:
            generation = FLAG.stat().st_mtime_ns if FLAG.is_file() else None
            if generation != self.generation:
                self.generation = generation
                self.paths = RecentPaths()
                self.sent = self.answered = 0
            if not generation:
                return
            now, wall = time.monotonic(), time.time()
            if self.job and self.job.done():
                if self.issued == generation:
                    if self.job.result():
                        self.answered += 1
                    else:
                        # Let a new transfer re-arm the peer after a failed check.
                        self.paths.active.pop(self.last_key, None)
                self.job = None
            key = self.paths.select(status, now, wall)
            if key and not self.job:
                self.job = self.worker.submit(self.send, key[2])
                self.issued, self.last_key = generation, key
                self.sent += 1
                self.paths.active[key] = self.paths.active[key][0], now+IDLE_SECONDS
            tmp = STATS.with_suffix(".tmp")
            tmp.write_text(json.dumps(dict(generation=generation, at=wall,
                           active=len(self.paths.active), sent=self.sent, answered=self.answered)))
            tmp.replace(STATS)
        except (OSError, TypeError, KeyError, RuntimeError, ValueError, AttributeError):
            # A malformed sample or an unavailable stats file must not restart
            # a healthy tunnel or leave an old path eligible.
            self.paths = RecentPaths()

    def close(self):
        self.worker.shutdown(wait=False, cancel_futures=True)
