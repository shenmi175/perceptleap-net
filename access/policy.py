#!/usr/bin/env python3
"""Render a standalone NAS policy. Never implicitly update a live network."""
import argparse
import ipaddress
import json
import re
import sys
from pathlib import Path

WEB = "tag:islet-app"
SMB = "tag:islet-storage"


def render(config):
    if not isinstance(config, dict) or set(config) != {"web_users", "storage_addresses"}:
        raise ValueError("Expected web_users and storage_addresses")
    users, addresses = config["web_users"], config["storage_addresses"]
    if not isinstance(users, list) or not isinstance(addresses, list):
        raise ValueError("Both fields must be arrays")
    for user in users:
        if not isinstance(user, str) or not re.fullmatch(r"[a-zA-Z0-9_.+-]+@[a-zA-Z0-9.-]*", user):
            raise ValueError("Expected Headscale user@ or email address")
    hosts = []
    for address in addresses:
        if not isinstance(address, str) or '%' in address:
            raise ValueError("Expected individual overlay addresses")
        ip = ipaddress.ip_address(address)
        if not any(ip in ipaddress.ip_network(net) for net in ("100.64.0.0/10", "fd7a:115c:a1e0::/48")):
            raise ValueError("Storage clients must be inside the configured overlay")
        hosts.append(str(ip))
    rules = [{"action": "accept", "src": ["autogroup:member"], "dst": ["autogroup:self:*"]}]
    policy = {"tagOwners": {WEB: [], SMB: []}, "acls": rules}
    if users:
        policy["groups"] = {"group:islet-web": sorted(set(users))}
        rules.append({"action": "accept", "proto": "tcp", "src": ["group:islet-web"], "dst": [WEB + ":443"]})
    if hosts:
        rules.append({"action": "accept", "proto": "tcp", "src": sorted(set(hosts)), "dst": [SMB + ":445"]})
    return policy


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("config", type=Path)
    args = parser.parse_args()
    try:
        policy = render(json.loads(args.config.read_text()))
    except (OSError, ValueError) as exc:
        sys.exit(str(exc))
    print(json.dumps(policy, indent=2))
