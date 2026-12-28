"""Compare first HTTPS requests after idle intervals inside the synthetic NAS lab."""
import hashlib
import http.client
import json
import os
from pathlib import Path
import socket
import ssl
import subprocess
import sys
import time

host = os.environ["LAB_DOMAIN"]
variant, rounds, seconds = sys.argv[1:]
assert variant in {"cold4", "cold6", "check4", "check6", "server4", "server6"}
ip = {"4": "100.64.0.3", "6": "fd7a:115c:a1e0::3"}[variant[-1]]
assert ip in {info[4][0] for info in socket.getaddrinfo(host,443)}
expected = Path("/tmp/expected").read_text().strip()
ctx = ssl.create_default_context(cafile="/tmp/private-ca.crt")


def log(*data):
    print(time.strftime("%FT%TZ", time.gmtime()), variant, *data, flush=True)


def snapshot():
    raw = subprocess.check_output(["/engine/tailscale","status","--json"],timeout=7)
    n, = [p for p in json.loads(raw)["Peer"].values() if ip in p["TailscaleIPs"]]
    return n.get("Online"), bool(n.get("CurAddr")), n.get("LastHandshake")


def fetch():
    start = time.monotonic()
    stage = "TCP"
    try:
        with socket.create_connection((ip,443),timeout=12) as conn:
            stage = "TLS"
            tcp = time.monotonic()
            with ctx.wrap_socket(conn,server_hostname=host) as tls:
                stage = "HTTP"
                secure = time.monotonic()
                tls.sendall(f"GET /objects/lab HTTP/1.1\r\nHost: {host}\r\nConnection: close\r\n\r\n".encode("ascii"))
                response = http.client.HTTPResponse(tls)
                response.begin()
                assert response.status==200 and hashlib.sha256(response.read()).hexdigest()==expected
                end = time.monotonic()
                return [round(v,3) for v in (tcp-start,secure-tcp,end-secure)]
    except (TimeoutError, ConnectionError) as error:
        log("failure",stage,type(error).__name__,*snapshot())
        return None


assert fetch()
failed = 0
for i in range(1, int(rounds)+1):
    time.sleep(int(seconds))
    probe = "-"
    if variant.startswith("check"):
        begin = time.monotonic()
        code = subprocess.run(["/engine/tailscale","ping","--tsmp","--timeout=5s","--c=1",ip],
                              timeout=9,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL).returncode
        probe = round(time.monotonic()-begin,3) if not code else "timeout"
    result = fetch()
    if result is None:
        failed += 1
        time.sleep(2)
        retry = fetch()
        log("second GET",i,probe,retry)
    else:
        log("round",i,probe,*result)
log("summary",rounds,"failed",failed)
sys.exit(int(bool(failed)))
