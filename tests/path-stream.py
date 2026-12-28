"""A bounded, verified, full-duplex echo workload on the isolated test network."""
import os
import socket
import sys
import time


def listen(ip):
    with socket.create_server((ip, 24821)) as listener:
        while True:
            conn, _ = listener.accept()
            with conn:
                while data := conn.recv(65536):
                    conn.sendall(data)


def send(ip, timeout, period):
    if not 0.05 <= period <= 5:
        raise ValueError("interval outside 0.05–5 s")
    with socket.create_connection((ip, 24821), timeout=15) as conn:
        conn.settimeout(55)
        start = time.monotonic()
        count = 0
        worst = 0
        with conn.makefile("rb") as reader:
            while time.monotonic() - start < timeout:
                tick = time.monotonic()
                # Every block is distinct. A replay of an old buffer must fail.
                for _ in range(16):
                    block = os.urandom(65536)
                    conn.sendall(block)
                    if reader.read(len(block)) != block:
                        raise IOError(f"corrupt or truncated payload at {count} MiB")
                count += 1
                now = time.monotonic()
                worst = max(worst, now - tick)
                print("Verified MiB per direction", count, "max round", round(worst, 3),
                      "elapsed", round(now-start, 1), flush=True)
                if os.path.exists("/tmp/finish"):
                    return
                time.sleep(period)
        raise TimeoutError("test harness did not signal completion")


if __name__ == "__main__":
    if sys.argv[1] == "listen":
        listen(sys.argv[2])
    else:
        send(sys.argv[2], int(sys.argv[3]), float(sys.argv[4]))
