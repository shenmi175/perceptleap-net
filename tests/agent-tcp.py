"""Synthetic service and same-network client for the isolated Agent lab."""
import socket
import ssl
import sys

mode, ip, number = sys.argv[1:4]
port = int(number)
if mode == "listen":
    server = socket.create_server((ip, port), family=socket.AF_INET6 if ":" in ip else socket.AF_INET)
    if port == 8443:
        context = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
        context.load_cert_chain("/lab.crt", "/server.key")
        server = context.wrap_socket(server, server_side=True)
    while True:
        try:
            conn, _ = server.accept()
            with conn:
                conn.sendall(b"lab")
        except OSError:
            continue
else:
    try:
        s = socket.create_connection((ip, port), timeout=3)
    except OSError:
        if mode == "deny":
            sys.exit(0)
        raise
    with s:
        if mode != "allow":
            sys.exit("Unexpected connection")
        if port == 443:
            context = ssl.create_default_context(cafile="/lab.crt")
            s = context.wrap_socket(s, server_hostname=sys.argv[4])
        assert s.recv(3, socket.MSG_WAITALL if port != 443 else 0) == b"lab"
