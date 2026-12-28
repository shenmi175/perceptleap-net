"""Render server templates and a standalone client site file."""
from pathlib import Path
import ipaddress
import json
import os
import re
import shutil

MESSAGES = {
    "zh-Hans": {
        "config": "请复制 config.example.json 为 local.json 并填写自己的配置。",
        "object": "配置必须是 JSON 对象。",
        "region": "DERP 区域或名称无效。",
        "fields": "请使用 config.example.json 中定义的字符串字段。",
        "domain": "请使用自己的小写域名，不含协议、端口或路径。",
        "separate": "请使用独立域名，控制服务器域名必须在 MagicDNS 域以外。",
        "ipv4": "需要公网单播 IPv4 地址。",
        "host": "需要 SSH 配置中的主机别名，例如 net-host。",
        "overlap": "私网别名与已有站点地址重叠。",
        "archive": "请先归档原 .local 目录，然后重新运行 configure.py。",
        "dns": "找不到 DNS 配置段。",
        "complete": "部署模板已生成到 .local/，请妥善保管此目录。"
    },
    "en": {
        "config": "Copy config.example.json to local.json and set your own values.",
        "object": "Expected a JSON object",
        "region": "Invalid DERP region or name",
        "fields": "Expected exactly the string fields in config.example.json.",
        "domain": "Use your own lowercase DNS names without scheme, port or path.",
        "separate": "Use distinct DNS names. Keep the control host outside MagicDNS.",
        "ipv4": "Expected a public unicast IPv4 address.",
        "host": "Expected an SSH config alias, such as net-host.",
        "overlap": "Private alias overlaps an existing site address.",
        "archive": "Archive the old .local directory first, then rerun configure.py.",
        "dns": "Missing DNS config section",
        "complete": "Deployment templates ready in .local/. Keep this directory private."
    }
}


def message(key, **values):
    raw = next((os.environ[k] for k in ('ISLETLINK_LANG','LC_ALL','LC_MESSAGES','LANG') if os.environ.get(k)), '')
    lang = re.split(r'[-_.@]', raw, 1)[0].lower()
    code = next((name for name in MESSAGES if name.split('-')[0]==lang),'zh-Hans')
    return MESSAGES[code][key].format(**values)


root = Path(__file__).resolve().parent
template = json.loads((root / "config.example.json").read_text())
local = root / "local.json"
if not local.is_file():
    raise SystemExit(message('config'))
cfg = json.loads(local.read_text())
if not isinstance(cfg, dict):
    raise SystemExit(message('object'))
dns_entries = cfg.pop("private_dns", [])
region = cfg.pop("derp_region", "priv")
label = cfg.pop("derp_name", "Private Relay")
if (not isinstance(region, str) or not re.fullmatch(r"[a-z][a-z0-9-]{0,15}", region)
        or not isinstance(label, str) or not re.fullmatch(r"[A-Za-z][A-Za-z0-9 -]{0,62}", label)):
    raise SystemExit(message('region'))
if cfg.keys() != template.keys() or not all(isinstance(v, str) for v in cfg.values()):
    raise SystemExit(message('fields'))
domains = [cfg[k] for k in ("network", "identity", "magic_dns")]
for host in domains:
    if (len(host) > 253 or "." not in host or host.endswith(".example.com")
        or not re.search(r"\.[a-z]{2,63}$", host) or not all(
            re.fullmatch(r"[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?", part)
            for part in host.split("."))):
        raise SystemExit(message('domain'))
if len(set(domains)) != 3 or domains[0].endswith("." + domains[2]):
    raise SystemExit(message('separate'))
if not ipaddress.IPv4Address(cfg["ipv4"]).is_global or ipaddress.IPv4Address(cfg["ipv4"]).is_multicast:
    raise SystemExit(message('ipv4'))
if not re.fullmatch(r"[A-Za-z][A-Za-z0-9_-]{0,62}", cfg["ssh_host"]):
    raise SystemExit(message('host'))

extra_dns = ""
if dns_entries != []:
    from access.private_dns import yaml_records
    try:
        extra_dns = yaml_records(dns_entries, cfg["magic_dns"])
        if any(entry["name"] in domains for entry in dns_entries):
            raise ValueError(message('overlap'))
    except ValueError as exc:
        raise SystemExit(str(exc)) from exc

out = root / ".local"
out.mkdir(mode=0o700, exist_ok=True)
marker = out / ".configured"
if (out / "build.sh").exists():
    raise SystemExit(message('archive'))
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
    *("server/devices/" + f + ".mjs" for f in ("audit", "catalog", "fleet", "groups", "peers", "retire", "policy", "backup", "discovery", "http", "messages", "inventory", "main", "pairing", "session")),
]
for name in files:
    source, target = root/name, out/name
    target.parent.mkdir(parents=True, exist_ok=True)
    text = pattern.sub(lambda m:mapping[m[0]], source.read_text())
    if name == "server/config.yaml":
        if extra_dns:
            if text.count("\ndns:\n") != 1:
                raise SystemExit(message('dns'))
            text = text.replace("\ndns:\n", "\ndns:\n" + extra_dns)
        text = text.replace("region_code: priv", "region_code: " + region)
        text = text.replace("region_name: Private Relay", "region_name: " + label)
    target.write_text(text)
    shutil.copymode(source,target)
marker.touch()
print(message('complete'))
