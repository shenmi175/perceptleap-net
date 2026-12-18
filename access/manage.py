#!/usr/bin/env python3
"""Validate, back up and conditionally replace one database-backed Headscale policy."""
import argparse
import os
from pathlib import Path
import subprocess
import sys
import tempfile


def manage(command, operation, folder):
    def hs(*args, data=None):
        return subprocess.run([*command, "policy", *args], input=data,
                              stdout=subprocess.PIPE, check=True, timeout=30).stdout

    def check(data):
        if not data.strip():
            raise ValueError("Empty policy refused")
        hs("check", "-f", "/dev/stdin", data=data)

    previous = folder / "previous.hujson"
    proposed = folder / "candidate.hujson"
    if operation == "plan":
        check(proposed.read_bytes())
        data = hs("get")
        check(data)
        with previous.open("xb") as backup:
            backup.write(data)
        print("Validated. Review both files before applying:", folder)
        return

    current, next_file = (previous, proposed) if operation == "apply" else (proposed, previous)
    before, after = current.read_bytes(), next_file.read_bytes()
    check(after)
    if hs("get").strip() != before.strip():
        raise ValueError("Active policy changed. Create and review a new plan.")
    hs("set", "-f", "/dev/stdin", data=after)
    if hs("get").strip() != after.strip():
        raise ValueError("Policy readback mismatch. Inspect live policy before continuing.")
    print("Policy readback verified:", operation)


if __name__ == "__main__":
    os.umask(0o077)
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("operation", choices=["plan", "apply", "rollback"])
    parser.add_argument("path", type=Path, help="Policy file for plan, plan directory otherwise")
    parser.add_argument("--compose", default="/opt/perceptleap-net/compose.yaml")
    args = parser.parse_args()
    try:
        folder = args.path
        if args.operation == "plan":
            root = Path(__file__).resolve().parent / "backups"
            root.mkdir(mode=0o700, exist_ok=True)
            folder = Path(tempfile.mkdtemp(dir=root))
            (folder / "candidate.hujson").write_bytes(args.path.read_bytes())
        manage(["docker", "compose", "-f", args.compose, "exec", "-T", "headscale", "headscale"],
               args.operation, folder)
    except (ValueError, OSError, subprocess.SubprocessError) as exc:
        sys.exit(str(exc))
