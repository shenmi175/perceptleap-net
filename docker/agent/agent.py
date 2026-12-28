"""IsletLink userspace node. Only expose explicitly declared TCP services."""
import fcntl
import fleet
import json
import os
from pathlib import Path
import re
import signal
import socket
from concurrent.futures import ThreadPoolExecutor
import subprocess
import sys
import time

STATE = Path("/state")
KEY = Path("/credentials/auth.key")
READY = Path("/tmp/islet-ready")
ENDPOINT = "/localapi/v0/serve-config"
LABEL = r"[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?"


def routes(raw):
    """Public mesh port = Docker DNS alias : private backend port."""
    result = {}
    if not raw.strip():
        return result
    for field in raw.split(","):
        match = re.fullmatch(r"([1-9][0-9]{0,4})=(" + LABEL + r")[:]([1-9][0-9]{0,4})", field.strip())
        if not match:
            raise ValueError('format_ports')
        port, alias, dest = match.groups()
        if max(int(port), int(dest)) > 65535 or port in result:
            raise ValueError('invalid_ports')
        if alias in ("localhost", "agent", "ip6-localhost") or alias.isdigit():
            raise ValueError('backend_alias')
        result[port] = alias + ":" + dest
    return result


def settings(env):
    url = env.get("CONTROL_URL", "")
    if not re.fullmatch(r"https://" + LABEL + r"(?:\." + LABEL + r")+(?::[1-9][0-9]{0,4})?", url):
        raise ValueError('https_origin')
    host = url[8:].split(":")[0]
    if ":" in url[8:] and int(url.rsplit(":", 1)[1]) > 65535:
        raise ValueError('control_port')
    if host.endswith((".example.com", ".tailscale.com")) or len(host) > 253:
        raise ValueError('private_control')
    name = env.get("NODE_NAME", "")
    if not re.fullmatch(LABEL, name):
        raise ValueError('invalid_node')
    role = env.get("ROLE", "app")
    if role == "server":
        if not re.fullmatch(r"[a-z][a-z0-9-]{0,45}[a-z0-9]|[a-z]", name):
            raise ValueError('server_name')
        return dict(url=url, name=name, tag="tag:islet-server-" + name,
                    services=routes(env.get("TCP_SERVICES", "")))
    if role == "app":
        target = env.get("APP_TARGET", "")
        if not re.fullmatch(LABEL + r":[1-9][0-9]{0,4}", target) or int(target.split(":")[1]) > 65535:
            raise ValueError('target_required')
        port = "443"
    elif role == "storage":
        port, target = "445", "127.0.0.1:445"
    else:
        raise ValueError('invalid_role')
    return dict(url=url, name=name, tag="tag:islet-" + role, port=port, target=target)


def cli(*args, data=None, timeout=6):
    result = subprocess.run(["tailscale", "--socket=/tmp/engine.sock", *args],
                            input=data, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
                            timeout=timeout, check=True, text=True)
    return result.stdout


def status():
    return json.loads(cli("status", "--json"))


def expected(cfg):
    if "services" in cfg:
        return {port: {"TCPForward": target} for port, target in cfg["services"].items()}
    return {cfg["port"]: {"TCPForward": cfg["target"]}}


def binding_for(cfg):
    # Only the administrator's explicit port map is mutable across upgrades.
    return {key: value for key, value in cfg.items() if key != "services"}


def probe(item):
    port, rule = item
    alias, dest = rule["TCPForward"].split(":")
    try:
        with socket.create_connection((alias, int(dest)), timeout=3):
            state = "connected"
    except socket.gaierror:
        state = "dns-error"
    except ConnectionRefusedError:
        state = "refused"
    except TimeoutError:
        state = "timeout"
    except OSError:
        state = "unreachable"
    return dict(port=int(port), target=rule["TCPForward"], tcp=state)


def inspect_node(cfg, check):
    snap = status()
    ok = bool(READY.exists() and verify(cfg, snap) and snap["Self"].get("Online") and serving(cfg))
    own = snap.get("Self") or {}
    output = dict(ready=ok, name=cfg["name"], tag=cfg["tag"], state=snap["BackendState"],
                  id=own.get("ID"), addresses=own.get("TailscaleIPs", []),
                  dns=own.get("DNSName"), expiry=own.get("KeyExpiry"), ports=list(expected(cfg)))
    if check and ok:
        with ThreadPoolExecutor(max_workers=4) as pool:
            output["backends"] = list(pool.map(probe, expected(cfg).items()))
    return output


def report(cfg, check):
    output = inspect_node(cfg, check)
    ok = output["ready"] and all(r["tcp"] == "connected" for r in output.get("backends", []))
    print(json.dumps(output))
    return 0 if ok else 1


def verify(cfg, snapshot):
    if snapshot["BackendState"] != "Running":
        return False
    prefs = json.loads(cli("debug", "prefs"))
    if prefs.get("ControlURL", "").rstrip("/") != cfg["url"] or snapshot["Self"].get("Tags") != [cfg["tag"]]:
        raise ValueError('wrong_tag')
    return True


def serving(cfg):
    config = json.loads(cli("debug", "localapi", "GET", ENDPOINT)) or {}
    return (config.get("TCP") or {}) == expected(cfg) and not any(config.get(k) for k in ("Web", "AllowFunnel", "Services", "Foreground"))


MONITOR = "/usr/local/bin/isletlink-agent"


def monitor_responding():
    try:
        data = subprocess.run([MONITOR, "container-status"], check=True, timeout=4,
                              stdout=subprocess.PIPE, stderr=subprocess.DEVNULL)
        # Last local sample, independent of control and peer availability.
        return abs(time.time() - json.loads(data.stdout)["sampleAt"] / 1000) <= 45
    except (OSError, ValueError, KeyError, TypeError, subprocess.SubprocessError):
        return False


def terminate(child, timeout):
    if child is not None and child.poll() is None:
        child.terminate()
        try:
            child.wait(timeout=timeout)
        except subprocess.TimeoutExpired:
            child.kill()
            child.wait()


class Monitor:
    """A failed metrics process must never tear down a working tunnel."""

    def __init__(self):
        self.proc = None
        self.next = 0
        self.failures = 0
        self.strikes = 0

    def tick(self):
        now = time.monotonic()
        if now < self.next:
            return
        if self.proc is not None and self.proc.poll() is None:
            self.next = now + 15
            if monitor_responding():
                self.strikes = self.failures = 0
                return
            self.strikes += 1
            if self.strikes < 3:
                return
            terminate(self.proc, 5)
        self.strikes = 0
        self.next = now + min(90, 10 << min(self.failures, 4))
        if self.failures:
            print(fleet.text('monitor_restart'), flush=True)
        self.failures += 1
        try:
            self.proc = subprocess.Popen([MONITOR, "container"])
        except OSError:
            self.proc = None


def run(cfg):
    os.umask(0o077)
    lock = (STATE / "lock").open("a")
    fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
    binding = STATE / "binding.json"
    if binding.exists():
        if json.loads(binding.read_text()) != binding_for(cfg):
            raise ValueError('state_changed')
    else:
        if (STATE / "tailscaled.state").exists() or not KEY.is_file():
            raise ValueError('fresh_volume')
        binding.write_text(json.dumps(binding_for(cfg)))
    import threading
    key = fleet.prepare(cfg, KEY)
    READY.unlink(missing_ok=True)
    if fleet.TOKEN.exists():
        threading.Thread(target=fleet.monitor, args=(cfg, inspect_node), daemon=True).start()
    proc = subprocess.Popen(["tailscaled", "--no-logs-no-support", "--statedir=/state",
                             "--socket=/tmp/engine.sock", "--tun=userspace-networking"],
                            stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)

    def stop(*_):
        raise SystemExit(0)

    signal.signal(signal.SIGTERM, stop)
    signal.signal(signal.SIGINT, stop)
    try:
        monitor = Monitor()
        from keepalive import Keeper
        keeper = Keeper(cli) if cfg.get("services") else None
        watch = fleet.EngineWatch()
        attempted = False
        previous = None
        while proc.poll() is None:
            monitor.tick()
            try:
                snap = status()
                valid = verify(cfg, snap)
                configured = valid and READY.exists() and serving(cfg)
            except (subprocess.SubprocessError, json.JSONDecodeError, OSError):
                if keeper:
                    keeper.tick({})
                watch.failed()
                time.sleep(2)
                continue
            watch.success()
            if keeper:
                keeper.tick(snap if configured else {})
            state = snap["BackendState"]
            if previous != state:
                print(fleet.text('engine_state', state=state))
                previous = state
            if state == "NeedsLogin" and not attempted:
                if (STATE / "enrolled").exists() or not key.is_file():
                    print(fleet.text('needs_login'), flush=True)
                    attempted = True
                    READY.unlink(missing_ok=True)
                    time.sleep(5)
                    continue
                attempted = True
                cli("up", "--login-server=" + cfg["url"], "--hostname=" + cfg["name"],
                    "--auth-key=file:" + str(key), "--accept-dns=false", "--accept-routes=false",
                    "--timeout=45s", timeout=50)
                continue
            if valid:
                if not configured:
                    READY.unlink(missing_ok=True)
                    cli("set", "--update-check=false")
                    cli("debug", "localapi", "POST", ENDPOINT, "-",
                        data=json.dumps({"TCP": expected(cfg)}))
                    if not serving(cfg):
                        raise ValueError('forward_failed')
                    (STATE / "enrolled").touch()
                    READY.touch()
                    print(fleet.text('agent_ready', tag=cfg['tag'], ports=','.join(expected(cfg)) or fleet.text('no_ports')))
            else:
                READY.unlink(missing_ok=True)
            time.sleep(5)
        raise ValueError('engine_stopped')
    finally:
        if "keeper" in locals() and keeper:
            keeper.close()
        # Do not retain old listeners across a planned change of backend.
        if "services" in cfg and proc.poll() is None and READY.exists():
            try:
                cli("debug", "localapi", "POST", ENDPOINT, "-", data="{}", timeout=3)
            except (OSError, subprocess.SubprocessError):
                pass
        if "monitor" in locals():
            terminate(monitor.proc, 6)
        terminate(proc, 6)


if __name__ == "__main__":
    try:
        config = settings(os.environ)
        if sys.argv[1:] == ["claim"]:
            fleet.claim(config, Path("/claim/auth.key"))
            sys.exit(0)
        if sys.argv[1:] == ["validate"]:
            print(json.dumps(config))
            sys.exit(0)
        if sys.argv[1:] in (["status"], ["check"]):
            sys.exit(report(config, sys.argv[1] == "check"))
        if sys.argv[1:2] == ["keepalive"] and len(sys.argv) in (2, 3):
            from keepalive import command
            print(json.dumps(command(config, sys.argv[2] if len(sys.argv) == 3 else "status")))
            sys.exit(0)
        if sys.argv[1:] == ["health"]:
            if not monitor_responding():
                sys.exit(1)
            snap = status()
            sys.exit(0 if READY.exists() and verify(config, snap) and snap["Self"].get("Online") and serving(config) else 1)
        if sys.argv[1:]:
            sys.exit(fleet.text('bad_command'))
        run(config)
    except ValueError as exc:
        sys.exit(fleet.failure(exc, 'agent_failed'))
    except (OSError, KeyError, TypeError, subprocess.SubprocessError) as exc:
        sys.exit(fleet.failure(exc, 'agent_failed'))
