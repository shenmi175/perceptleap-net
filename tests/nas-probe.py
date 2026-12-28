"""Synthetic private app and client for the internal Docker test only."""
import hashlib
import http.client
import http.server
import os
from pathlib import Path
import socket
import ssl
import sys
import time

mode = sys.argv[1]
DOMAIN = os.getenv("LAB_DOMAIN", "nas.mesh.example.com")
blob = Path("/store/content")
if mode == "serve":
    class Handler(http.server.BaseHTTPRequestHandler):
        def check(self):
            assert self.path == "/objects/lab"
            assert self.headers["X-Forwarded-Proto"] == "https"
            assert self.headers["Host"] == DOMAIN

        def do_PUT(self):
            self.check()
            size = int(self.headers["Content-Length"])
            assert size == 1048576
            blob.write_bytes(self.rfile.read(size))
            self.send_response(204)
            self.end_headers()

        def do_GET(self):
            self.check()
            content = blob.read_bytes()
            self.send_response(200)
            self.send_header("Content-Length", str(len(content)))
            self.end_headers()
            self.wfile.write(content)

    http.server.ThreadingHTTPServer(("0.0.0.0", 8080), Handler).serve_forever()
else:
    host = DOMAIN
    target, target6 = sys.argv[2:4]
    if mode == "deny":
        for ip in [target, target6]:
            try:
                socket.create_connection((ip, 443), timeout=3).close()
            except OSError:
                continue
            raise AssertionError("unexpected access")
        print("Private IPv4 + IPv6 denied")
        sys.exit()
    addresses = {v[4][0] for v in socket.getaddrinfo(host, 443)}
    family = os.environ.get("LAB_DNS_FAMILY", "auto")
    if family == "ipv6":
        assert addresses == {target6}, addresses
    elif family == "ipv4":
        assert addresses == {target}, addresses
    else:
        assert target in addresses and addresses <= {target, target6}, addresses
    if mode == "ready":
        with socket.create_connection((host, 443), timeout=4):
            sys.exit()
    trusted = ssl.create_default_context(cafile="/tmp/private-ca.crt")
    def log(*args):
        print(time.strftime("%FT%TZ", time.gmtime()), *args, flush=True)

    class TimedHTTPS(http.client.HTTPSConnection):
        """No proxy or redirects. Time transport separately from the gateway."""
        def connect(self):
            self.stage = "DNS+TCP"
            http.client.HTTPConnection.connect(self)
            self.tcp = time.monotonic()
            self.family = "IPv6" if self.sock.family == socket.AF_INET6 else "IPv4"
            self.stage = "TLS"
            self.sock = trusted.wrap_socket(self.sock, server_hostname=host)
            self.tls = time.monotonic()

    def fetch(method, data=None):
        conn = TimedHTTPS(host, timeout=12, context=trusted)
        start = time.monotonic()
        try:
            conn.connect()
            cert = conn.sock.getpeercert()
            conn.stage = "headers"
            conn.request(method, "/objects/lab", body=data)
            response = conn.getresponse()
            assert response.status == (204 if method == "PUT" else 200), response.status
            conn.stage = "body"
            body = response.read()
            end = time.monotonic()
            if mode == "watch" and (end-start >= 2 or os.getenv("LAB_TIMINGS") == "1"):
                log("Round", conn.family, "TCP", round(conn.tcp-start, 3),
                    "TLS", round(conn.tls-conn.tcp, 3), "HTTP", round(end-conn.tls, 3))
            return cert["serialNumber"], body
        except (TimeoutError, ConnectionError) as exc:
            log("Transport failure", conn.stage, getattr(conn,"family","unknown"),
                type(exc).__name__, "elapsed", round(time.monotonic()-start, 3))
            raise
        finally:
            conn.close()
    expected = Path("/tmp/expected")
    if mode == "dual":
        # Test both authorized routes explicitly. Address selection by a
        # resolver alone may never exercise the IPv6 packet filter.
        for ip in [target,target6]:
            with socket.create_connection((ip,443),timeout=12) as sock:
                with trusted.wrap_socket(sock,server_hostname=host) as tls:
                    tls.sendall(f"GET /objects/lab HTTP/1.1\r\nHost: {host}\r\nConnection: close\r\n\r\n".encode("ascii"))
                    resp=http.client.HTTPResponse(tls)
                    resp.begin()
                    assert resp.status==200 and hashlib.sha256(resp.read()).hexdigest()==expected.read_text()
        print("Private IPv4 + IPv6, trusted HTTPS and 1 MiB content verified")
        sys.exit()
    if mode == "put":
        for sni, ctx in ((host, ssl.create_default_context()), ("other.mesh.example.com", trusted)):
            try:
                with socket.create_connection((target, 443), timeout=5) as sock:
                    ctx.wrap_socket(sock, server_hostname=sni).close()
            except ssl.SSLError:
                continue
            raise AssertionError("wrong host or CA accepted")
        data = os.urandom(1048576)
        expected.write_text(hashlib.sha256(data).hexdigest())
        fetch("PUT", data)
    def verify():
        serial, data = fetch("GET")
        assert hashlib.sha256(data).hexdigest() == expected.read_text()
        return serial
    first = verify()
    log("DNS + trusted HTTPS + 1 MiB content OK, serial", first)
    if mode == "watch":
        goal, timeout, period = map(int, sys.argv[4:7])
        start, total, checked, interrupted = time.monotonic(), 0, 0, 0
        while total < goal:
            if time.monotonic() - start >= timeout:
                raise TimeoutError("certificate renewal not observed")
            time.sleep(period)
            try:
                serial = verify()
            except (TimeoutError, ConnectionError):
                # Keep observing the certificate lifecycle after a transient
                # failure. Do not forgive the failed check, retry a PUT, or
                # catch TLS validation, authorization or integrity failures.
                if os.getenv("LAB_TIMINGS") != "1":
                    raise
                interrupted += 1
                time.sleep(2)
                serial = verify()
                log("Verified new GET after interruption", interrupted)
            checked += 1
            if serial != first:
                first = serial
                total += 1
                log("Automatic leaf renewal", total, "serial", serial)
            if checked % 12 == 0:
                log("Verified reads", checked)
        log("Trusted renewals", total, "verified reads", checked)
        if interrupted:
            log("INTERRUPTIONS", interrupted)
