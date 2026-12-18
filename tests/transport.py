"""Verify standard sockets without an IsletLink API."""
import hashlib
import socket
import sys
import time

mode, v4, v6, *names = sys.argv[1:]
if names:
    resolved = {a[4][0] for a in socket.getaddrinfo(names[0], None)}
    assert resolved and resolved <= {v4, v6}, resolved
    print('DNS matched', len(resolved), 'address(es)')
for family, host in [(socket.AF_INET, v4), (socket.AF_INET6, v6)]:
    for kind in (socket.SOCK_STREAM, socket.SOCK_DGRAM):
        tcp = kind == socket.SOCK_STREAM
        data = bytes(range(256)) * (4096 if tcp else 3)
        address = (host, 24680)
        with socket.socket(family, kind) as sock:
            sock.settimeout(15)
            if mode == 'receive':
                sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
                sock.bind(address)
                if tcp:
                    sock.listen()
                    conn, _ = sock.accept()
                    with conn:
                        conn.settimeout(15)
                        digest = hashlib.sha256()
                        while block := conn.recv(65536):
                            digest.update(block)
                        conn.sendall(digest.digest())
                else:
                    block, peer = sock.recvfrom(2048)
                    sock.sendto(hashlib.sha256(block).digest(), peer)
            else:
                time.sleep(.35)
                sock.connect(address)
                sock.sendall(data)
                if tcp:
                    sock.shutdown(socket.SHUT_WR)
                assert sock.recv(32, socket.MSG_WAITALL) == hashlib.sha256(data).digest()
                print(family.name, kind.name, 'digest OK')
