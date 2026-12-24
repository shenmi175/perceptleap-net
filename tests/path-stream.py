"""One bounded long-lived TCP connection, including verified payloads during path changes."""
import sys,socket,time,os,hashlib
mode,ip=sys.argv[1:3]
if mode=='listen':
    with socket.create_server((ip,24821)) as listener:
        while True:
            s,_=listener.accept()
            with s:
                while data:=s.recv(65536):
                    s.sendall(data)
else:
    with socket.create_connection((ip,24821),timeout=15) as s:
        s.settimeout(55)
        reader=s.makefile("rb")
        data=os.urandom(1024*1024)
        count=0
        start=time.monotonic()
        worst=0
        while time.monotonic()-start < int(sys.argv[3]):
            tick=time.monotonic()
            for off in range(0,len(data),65536):
                block=data[off:off+65536]
                s.sendall(block)
                assert reader.read(len(block))==block
            count+=1
            worst=max(worst,time.monotonic()-tick)
            print('Verified MiB per direction',count,'max round',round(worst,3),flush=True)
            if os.path.exists('/tmp/finish'):break
            time.sleep(.5)
