"""IsletLink userspace node. Only expose explicitly declared TCP services."""
import fcntl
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
            raise ValueError("Expected TCP_SERVICES like 443=web:8443,8080=api:8080")
        port, alias, dest = match.groups()
        if max(int(port), int(dest)) > 65535 or port in result:
            raise ValueError("Invalid or duplicate listen port")
        if alias in ("localhost", "agent", "ip6-localhost") or alias.isdigit():
            raise ValueError("Use a dedicated Docker backend alias")
        result[port] = alias + ":" + dest
    return result


def settings(env):
    url = env.get("CONTROL_URL", "")
    if not re.fullmatch(r"https://" + LABEL + r"(?:\." + LABEL + r")+(?::[1-9][0-9]{0,4})?", url):
        raise ValueError("CONTROL_URL must be an explicit HTTPS origin")
    host = url[8:].split(":")[0]
    if ":" in url[8:] and int(url.rsplit(":", 1)[1]) > 65535:
        raise ValueError("Invalid controller port")
    if host.endswith((".example.com", ".tailscale.com")) or len(host) > 253:
        raise ValueError("Use your private controller")
    name = env.get("NODE_NAME", "")
    if not re.fullmatch(LABEL, name):
        raise ValueError("Invalid NODE_NAME")
    role = env.get("ROLE", "app")
    if role == "server":
        if not re.fullmatch(r"[a-z][a-z0-9-]{0,45}[a-z0-9]|[a-z]", name):
            raise ValueError("Use a server name starting with a letter, up to 47 characters")
        return dict(url=url, name=name, tag="tag:islet-server-" + name,
                    services=routes(env.get("TCP_SERVICES", "")))
    if role == "app":
        target = env.get("APP_TARGET", "")
        if not re.fullmatch(LABEL + r":[1-9][0-9]{0,4}", target) or int(target.split(":")[1]) > 65535:
            raise ValueError("APP_TARGET must be a Docker service name and port")
        port = "443"
    elif role == "storage":
        port, target = "445", "127.0.0.1:445"
    else:
        raise ValueError("Invalid ROLE")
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
        raise ValueError("Controller or node tag mismatch. Check the single-tag enrollment key.")
    return True


def serving(cfg):
    config = json.loads(cli("debug", "localapi", "GET", ENDPOINT)) or {}
    return (config.get("TCP") or {}) == expected(cfg) and not any(config.get(k) for k in ("Web", "AllowFunnel", "Services", "Foreground"))


def run(cfg):
    os.umask(0o077)
    lock = (STATE / "lock").open("a")
    fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
    binding = STATE / "binding.json"
    if binding.exists():
        if json.loads(binding.read_text()) != binding_for(cfg):
            raise ValueError("State belongs to another configuration. Use the original settings or a new volume.")
    else:
        if (STATE / "tailscaled.state").exists() or not KEY.is_file():
            raise ValueError("Provide a fresh state volume and credentials/auth.key for enrollment")
        binding.write_text(json.dumps(binding_for(cfg)))
    import fleet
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
        monitor = subprocess.Popen(["/usr/local/bin/isletlink-agent", "container"])
        attempted = False
        previous = None
        while proc.poll() is None:
            if monitor.poll() is not None:
                raise ValueError("Monitoring service stopped")
            try:
                snap = status()
            except (subprocess.SubprocessError, json.JSONDecodeError):
                time.sleep(1)
                continue
            state = snap["BackendState"]
            if previous != state:
                print("Engine:", state)
                previous = state
            if state == "NeedsLogin" and not attempted:
                if (STATE / "enrolled").exists() or not key.is_file():
                    raise ValueError("Login required. Inspect expiry or revocation before re-enrolling.")
                attempted = True
                cli("up", "--login-server=" + cfg["url"], "--hostname=" + cfg["name"],
                    "--auth-key=file:" + str(key), "--accept-dns=false", "--accept-routes=false",
                    "--timeout=45s", timeout=50)
                continue
            if verify(cfg, snap):
                if not READY.exists() or not serving(cfg):
                    READY.unlink(missing_ok=True)
                    cli("set", "--update-check=false")
                    cli("debug", "localapi", "POST", ENDPOINT, "-",
                        data=json.dumps({"TCP": expected(cfg)}))
                    if not serving(cfg):
                        raise ValueError("Forwarding configuration failed verification")
                    (STATE / "enrolled").touch()
                    READY.touch()
                    print("Ready:", cfg["tag"], "TCP", ",".join(expected(cfg)) or "none")
            else:
                READY.unlink(missing_ok=True)
            time.sleep(5)
        raise ValueError("Network engine stopped")
    finally:
        # Do not retain old listeners across a planned change of backend.
        if "services" in cfg and proc.poll() is None and READY.exists():
            try:
                cli("debug", "localapi", "POST", ENDPOINT, "-", data="{}", timeout=3)
            except (OSError, subprocess.SubprocessError):
                pass
        if "monitor" in locals() and monitor.poll() is None:
            monitor.terminate()
            try:
                monitor.wait(timeout=8)
            except subprocess.TimeoutExpired:
                monitor.kill()
                monitor.wait()
        if proc.poll() is None:
            proc.terminate()
            try:
                proc.wait(timeout=6)
            except subprocess.TimeoutExpired:
                proc.kill()
                proc.wait()


if __name__ == "__main__":
    try:
        config = settings(os.environ)
        if sys.argv[1:] == ["claim"]:
            import fleet
            fleet.claim(config, Path("/claim/auth.key"))
            sys.exit(0)
        if sys.argv[1:] == ["validate"]:
            print(json.dumps(config))
            sys.exit(0)
        if sys.argv[1:] in (["status"], ["check"]):
            sys.exit(report(config, sys.argv[1] == "check"))
        if sys.argv[1:] == ["health"]:
            subprocess.run(["/usr/local/bin/isletlink-agent", "container-status"], check=True, timeout=4, stdout=subprocess.DEVNULL)
            snap = status()
            sys.exit(0 if READY.exists() and verify(config, snap) and snap["Self"].get("Online") and serving(config) else 1)
        if sys.argv[1:]:
            sys.exit("Expected validate, status, check or health")
        run(config)
    except ValueError as exc:
        sys.exit(str(exc))
    except (OSError, KeyError, TypeError, subprocess.SubprocessError) as exc:
        sys.exit("Agent stopped. Check credentials, volume and network. Error: " + type(exc).__name__)
