"""Exercise a single authorized TCP session across changes in a disposable site."""
import json
from pathlib import Path
import socket
import socketserver
import sys
import time

addr = ("100.64.0.3", 19443)


class Echo(socketserver.BaseRequestHandler):
    def handle(self):
        with self.request as client:
            client.settimeout(5)
            client.sendall(b"lab")
            while payload := client.recv(32):
                client.sendall(payload)


def update(state, n):
    temp = path.with_suffix(".tmp")
    temp.write_text(json.dumps([time.monotonic(), state, n]))
    temp.replace(path)


mode = sys.argv[1]
if mode == "listen":
    with socketserver.ThreadingTCPServer(addr, Echo) as service:
        service.serve_forever()
    sys.exit()

path = Path("/tmp/echo-" + sys.argv[2])
if mode == "start":
    with socket.create_connection(addr, timeout=4) as client:
        assert client.recv(3, socket.MSG_WAITALL) == b"lab"
        for block in range(1, 481):
            data = block.to_bytes(8, "big")
            try:
                client.sendall(data)
                reply = client.recv(8, socket.MSG_WAITALL)
            except OSError:
                reply = b""
            if not reply:
                update("stopped", block - 1)
                sys.exit()
            assert data == reply
            update("receiving", block)
            time.sleep(.25)
        update("ended", block)
    sys.exit("Expected control change within 120 seconds")

assert mode in {"started", "snapshot", "stopped"}
for _ in range(55):
    if path.is_file():
        at, state, n = json.loads(path.read_text())
        fresh = state == "receiving" and n >= 5 and time.monotonic() - at < 1
        if mode == state or fresh and mode == "started" or mode == "snapshot" and (fresh or state == "stopped"):
            print("Session", sys.argv[2], mode, "state", state, "blocks", n)
            sys.exit()
    time.sleep(.2)
raise TimeoutError("No matching TCP session state for " + mode)
