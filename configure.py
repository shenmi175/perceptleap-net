"""Render server templates and a standalone client site file."""
from pathlib import Path
import ipaddress
import json
import re
import shutil

root = Path(__file__).resolve().parent
template = json.loads((root / "config.example.json").read_text())
local = root / "local.json"
if not local.is_file():
    raise SystemExit("Copy config.example.json to local.json and set your own values.")
cfg = json.loads(local.read_text())
if not isinstance(cfg, dict):
    raise SystemExit("Expected a JSON object")
region = cfg.pop("derp_region", "priv")
label = cfg.pop("derp_name", "Private Relay")
if (not isinstance(region, str) or not re.fullmatch(r"[a-z][a-z0-9-]{0,15}", region)
        or not isinstance(label, str) or not re.fullmatch(r"[A-Za-z][A-Za-z0-9 -]{0,62}", label)):
    raise SystemExit("Invalid DERP region or name")
if cfg.keys() != template.keys() or not all(isinstance(v, str) for v in cfg.values()):
    raise SystemExit("Expected exactly the string fields in config.example.json.")
domains = [cfg[k] for k in ("network", "identity", "magic_dns")]
for host in domains:
    if (len(host) > 253 or "." not in host or host.endswith(".example.com")
        or not re.search(r"\.[a-z]{2,63}$", host) or not all(
            re.fullmatch(r"[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?", part)
            for part in host.split("."))):
        raise SystemExit("Use your own lowercase DNS names without scheme, port or path.")
if len(set(domains)) != 3 or domains[0].endswith("." + domains[2]):
    raise SystemExit("Use distinct DNS names. Keep the control host outside MagicDNS.")
if not ipaddress.IPv4Address(cfg["ipv4"]).is_global or ipaddress.IPv4Address(cfg["ipv4"]).is_multicast:
    raise SystemExit("Expected a public unicast IPv4 address.")
if not re.fullmatch(r"[A-Za-z][A-Za-z0-9_-]{0,62}", cfg["ssh_host"]):
    raise SystemExit("Expected an SSH config alias, such as net-host.")

out = root / ".local"
out.mkdir(mode=0o700, exist_ok=True)
marker = out / ".configured"
if (out / "build.sh").exists():
    raise SystemExit("Archive the old .local directory first, then rerun configure.py.")
marker.unlink(missing_ok=True)
mapping = {v:cfg[k] for k,v in template.items()}
mapping[r"net\.example\.com"] = cfg["network"].replace(".",r"\.")
pattern = re.compile("|".join(map(re.escape, mapping)))
# Only deployment inputs, even when running from an exported source archive.
files = [
    "deploy.sh", "admin.sh", "hs",
    *("server/" + f for f in ("compose.yaml", "config.yaml", "http.conf", "https.conf",
        "bootstrap.sh", "install.sh", "policy.json", "identity/register.py")),
    *("server/devices/" + f for f in ("callback.py", "sso.py", "rotation.py", "rotation.sh", "compose.yaml", "location.conf",
        "install.sh", "package.json", "package-lock.json")),
    *("server/devices/" + f + ".mjs" for f in ("fleet", "groups", "policy", "backup", "discovery", "http", "inventory", "main", "pairing", "session")),
]
for name in files:
    source, target = root/name, out/name
    target.parent.mkdir(parents=True, exist_ok=True)
    text = pattern.sub(lambda m:mapping[m[0]], source.read_text())
    if name == "server/config.yaml":
        text = text.replace("region_code: priv", "region_code: " + region)
        text = text.replace("region_name: Private Relay", "region_name: " + label)
    target.write_text(text)
    shutil.copymode(source,target)
marker.touch()
print("Deployment templates ready in .local/. Keep this directory private.")
