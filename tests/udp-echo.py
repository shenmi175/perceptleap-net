import errno
import os
import socket
import sys
mode, ip, port = sys.argv[1:]
addr = (ip, int(port))
with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
    if mode == 'listen':
        s.bind(addr)
        while True:
            msg, peer = s.recvfrom(128)
            s.sendto(msg, peer)
    try:
        s.connect(addr)
    except OSError as exc:
        if mode == "deny" and exc.errno in (errno.ENETUNREACH,errno.EHOSTUNREACH):
            print("UDP route withdrawn")
            sys.exit(0)
        raise
    s.settimeout(1)
    for _ in range(4):
        payload = os.urandom(32)
        s.send(payload)
        try:
            assert s.recv(128) == payload and mode == 'allow'
            break
        except socket.timeout:
            continue
    else:
        assert mode == 'deny'
    print('UDP', mode, 'verified')
