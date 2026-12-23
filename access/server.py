#!/usr/bin/env python3
"""Add one server tag and explicit client addresses to an existing JSON policy."""
import argparse
from copy import deepcopy
import ipaddress
import json
import re
import sys


def extend(current, name, sources, ports):
    if not isinstance(current, dict) or not isinstance(current.get("acls"), list):
        raise ValueError("Expected a JSON policy with an explicit ACL list")
    if not re.fullmatch(r"[a-z][a-z0-9-]{0,45}[a-z0-9]|[a-z]", name):
        raise ValueError("Invalid server name")
    tag = "tag:islet-server-" + name
    policy = deepcopy(current)
    if tag in json.dumps(policy):
        raise ValueError("Server tag already referenced. Review the existing policy.")
    if not ports or not sources:
        raise ValueError("At least one port and one client address are required")
    if any(type(p) is not int or not 1 <= p <= 65535 for p in ports):
        raise ValueError("Invalid TCP port")
    clients = set()
    for source in sources:
        addr = ipaddress.ip_address(source)
        if "%" in source or not any(addr in ipaddress.ip_network(net) for net in ("100.64.0.0/10","fd7a:115c:a1e0::/48")):
            raise ValueError("Use individual client overlay addresses")
        clients.add(str(addr))
    policy.setdefault("tagOwners", {})[tag] = []
    policy["acls"].append({"action":"accept", "proto":"tcp", "src":sorted(clients),
                           "dst":[tag+":"+str(p) for p in sorted(set(ports))]})
    return policy


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("name")
    parser.add_argument("--client", action="append", required=True)
    parser.add_argument("--port", action="append", type=int, required=True)
    args = parser.parse_args()
    try:
        print(json.dumps(extend(json.load(sys.stdin), args.name, args.client, args.port), indent=2))
    except (TypeError, ValueError) as exc:
        sys.exit(str(exc))
