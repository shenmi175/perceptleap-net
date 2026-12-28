#!/usr/bin/env python3
"""Render a reviewed Headscale extra_records JSON array from a node inventory."""
import argparse
from datetime import datetime, timezone
import ipaddress
import json
import re
import sys

LABEL = r"[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?"
PREFIXES = [ipaddress.ip_network("100.64.0.0/10"), ipaddress.ip_network("fd7a:115c:a1e0::/48")]
FAMILIES = {"auto": (4, 6), "ipv4": (4,), "ipv6": (6,)}


def yaml_records(entries, suffix):
    """Render only reviewed A/AAAA records. No public or arbitrary YAML values."""
    if not isinstance(entries, list) or len(entries) > 256:
        raise ValueError("Expected zero to 256 private DNS records.")
    items = {}
    for entry in entries:
        if not isinstance(entry, dict) or set(entry) != {"name", "type", "value"} or not all(
                isinstance(v, str) for v in entry.values()):
            raise ValueError("Invalid private DNS record.")
        name = entry["name"]
        label, _, zone = name.partition(".")
        if zone != suffix or len(name) > 253 or not re.fullmatch(LABEL, label):
            raise ValueError("DNS alias must be directly under your private domain.")
        kind = entry["type"]
        value = entry["value"]
        ip = ipaddress.ip_address(value)
        if (kind != ("A" if ip.version == 4 else "AAAA") or "%" in value or
                not any(ip in p for p in PREFIXES) or (name, kind) in items):
            raise ValueError("Expected one private mesh address per name and address family.")
        items[(name, kind)] = str(ip)
    if not items:
        return ""
    return "  extra_records:\n" + "".join(
        f'    - name: "{name}"\n      type: "{kind}"\n      value: "{ip}"\n'
        for (name, kind), ip in sorted(items.items())
    )


def records(inventory, suffix, aliases, family="auto"):
    if family not in FAMILIES:
        raise ValueError("Expected auto, ipv4 or ipv6.")
    nodes = inventory.get("nodes") if isinstance(inventory, dict) else inventory
    if not isinstance(nodes, list) or not re.fullmatch(r"(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}", suffix):
        raise ValueError("Use a valid private DNS suffix and a Headscale JSON node list.")
    if any(not isinstance(n, dict) for n in nodes):
        raise ValueError("Expected a list of node objects.")
    used = {str(n.get("given_name") or n.get("givenName") or n.get("name") or "").lower().rstrip(".")
            for n in nodes}
    used.update(name.split(".", 1)[0] for name in tuple(used) if name.endswith("." + suffix))
    result = []
    for mapping in sorted(aliases):
        label, _, node_id = mapping.partition("=")
        if not re.fullmatch(LABEL, label) or not re.fullmatch(r"[1-9][0-9]{0,19}", node_id):
            raise ValueError("Expected alias=numeric-node-id.")
        name = label + "." + suffix
        if label in used or name in used or len(name) > 253:
            raise ValueError("Duplicate node or alias name, or DNS name too long.")
        used.add(label)
        selected = [n for n in nodes if str(n.get("id")) == node_id]
        if len(selected) != 1:
            raise ValueError("No unique target node.")
        node, = selected
        expiry = node.get("expiry")
        if expiry and not expiry.startswith("0001-") and datetime.fromisoformat(
              expiry.replace("Z", "+00:00")) <= datetime.now(timezone.utc):
            raise ValueError("Expired target node.")
        values = node.get("ip_addresses") or node.get("ipAddresses")
        if not isinstance(values, list) or not values:
            raise ValueError("Node missing mesh addresses.")
        if any(not isinstance(v, str) for v in values):
            raise ValueError("Expected numeric mesh addresses.")
        addresses = {}
        for value in sorted(values):
            ip = ipaddress.ip_address(value)
            if "%" in value or not any(ip in prefix for prefix in PREFIXES):
                raise ValueError("Target outside private mesh prefixes.")
            if ip.version in addresses:
                raise ValueError("Duplicate address family on target node.")
            addresses[ip.version] = ip
        selected_ips = [addresses[v] for v in FAMILIES[family] if v in addresses]
        if not selected_ips:
            raise ValueError("No matching private address for " + name)
        for ip in selected_ips:
            result.append({"name": name, "type": "A" if ip.version == 4 else "AAAA", "value": str(ip)})
    yaml_records(result, suffix)
    return result


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--suffix", required=True)
    parser.add_argument("--family", choices=tuple(FAMILIES), default="auto",
                        help="select the address family of each alias (default: all available)")
    parser.add_argument("aliases", nargs="+", help="alias=node_id")
    args = parser.parse_args()
    try:
        print(json.dumps(records(json.load(sys.stdin), args.suffix, args.aliases, args.family), sort_keys=True, indent=2))
    except (AttributeError, TypeError, ValueError) as exc:
        sys.exit("Cannot produce DNS records: " + str(exc))
