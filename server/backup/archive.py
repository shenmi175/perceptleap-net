"""ILB1. Offline verification requires an independently trusted site fingerprint."""
import base64
import contextlib
import getpass
import hashlib
import io
import json
import os
from pathlib import Path
import shutil
import sqlite3
import sys
import tempfile
import time
import zipfile

from cryptography.hazmat.primitives import hashes, serialization as ser
from cryptography.hazmat.primitives.asymmetric import padding, rsa
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from cryptography.hazmat.primitives.kdf.scrypt import Scrypt

M = 1024**2
LIMIT = 16*M
BASE = Path('/opt/isletlink-devices')
CONTROL = Path('/opt/perceptleap-net')
VOLUME = Path('/var/lib/docker/volumes/perceptleap-net_state/_data')
FILES = {
    **{'state/'+n: VOLUME/n for n in ('db.sqlite','noise_private.key','derp_server_private.key')},
    **{'devices/'+n: BASE/n for n in ('compose.yaml','data/devices.db','data/pairing.db',
       'data/site-key.pem','data/site-enrolled','secrets/headscale','secrets/backup-admin')},
    **{'control/'+n: CONTROL/n for n in ('compose.yaml','config.yaml','secrets/oidc')},
    'nginx/control.conf': Path('/etc/nginx/conf.d/perceptleap-net.conf'),
    'nginx/devices.conf': Path('/etc/nginx/isletlink/devices-net.conf'),
    'images.json': Path('/etc/isletlink-backup/images.json')
}
DATABASES = ('state/db.sqlite','devices/data/devices.db','devices/data/pairing.db')
OAEP = padding.OAEP(mgf=padding.MGF1(hashes.SHA256()), algorithm=hashes.SHA256(), label=None)


def require(condition):
    if not condition:
        raise ValueError('Invalid archive or inconsistent source')


def sha(data):
    return hashlib.sha256(data).hexdigest()


def encode(data):
    return base64.b64encode(data).decode()


def decode(data):
    return base64.b64decode(data, validate=True)


def pub(key):
    return key.public_key().public_bytes(ser.Encoding.DER,ser.PublicFormat.SubjectPublicKeyInfo)


def validate(paths, pin):
    signer = ser.load_pem_private_key(paths['devices/data/site-key.pem'].read_bytes(),None)
    require(sha(pub(signer)) == pin == json.loads(paths['devices/data/site-enrolled'].read_bytes())[2])
    with contextlib.closing(sqlite3.connect(':memory:')) as db:
        for schema,name in zip(('hs','notes','pairing'),DATABASES):
            db.execute(f'ATTACH DATABASE ? AS {schema}', (str(paths[name]),))
            require(db.execute(f'PRAGMA {schema}.integrity_check').fetchall()==[('ok',)])
        db.execute('SELECT device,note FROM notes.notes LIMIT 0')
        require(not db.execute('''SELECT 1 FROM pairing.masters m
            LEFT JOIN hs.nodes n ON m.id=n.id AND m.machine=n.machine_key AND n.deleted_at IS NULL
            LEFT JOIN hs.users u ON n.user_id=u.id AND u.provider_identifier=m.subject AND u.deleted_at IS NULL
            WHERE u.id IS NULL LIMIT 1''').fetchone())
    return signer


def snapshot(work,pin,files=None):
    files = files or FILES
    paths = {}
    deadline = time.monotonic()+12
    def progress(status,left,total):
        require(time.monotonic()<deadline)
    with contextlib.ExitStack() as stack:
        sources = {}
        remaining = 32*M
        for name,path in files.items():
            require(path.is_file() and not path.is_symlink() and path.resolve()==path)
            if name in DATABASES:
                db = stack.enter_context(contextlib.closing(sqlite3.connect(path.as_uri()+'?mode=ro',uri=True)))
                sources[name] = db, db.execute('pragma data_version').fetchone()
        for name,path in files.items():
            target = work/name
            target.parent.mkdir(parents=True,exist_ok=True)
            if name in sources:
                db = sources[name][0]
                pages = db.execute('pragma page_count').fetchone()[0]
                page_size = db.execute('pragma page_size').fetchone()[0]
                require(pages*page_size<=remaining)
                with contextlib.closing(sqlite3.connect(target)) as dest:
                    db.backup(dest,pages=128,progress=lambda s,l,t: progress(s,l,t) if t*page_size<=remaining else require(False))
                    if name=='devices/data/pairing.db':
                        dest.executescript('PRAGMA secure_delete=ON; DROP TABLE IF EXISTS invitations; DROP TABLE IF EXISTS receipts;')
            else:
                require(0<path.stat().st_size<=min(remaining,M))
                with os.fdopen(os.open(path,os.O_RDONLY|os.O_NOFOLLOW),'rb') as src:
                    data = src.read(M+1)
                require(0<len(data)<=min(remaining,M))
                target.write_bytes(data)
            remaining -= target.stat().st_size
            require(remaining>=0)
            paths[name] = target
        for db,version in sources.values():
            require(db.execute('pragma data_version').fetchone()==version)
    signer = validate(paths,pin)
    out = io.BytesIO()
    with zipfile.ZipFile(out,'w',zipfile.ZIP_DEFLATED) as z:
        for name,path in paths.items():
            z.write(path,name)
    return out.getvalue(),signer


def seal(data,signer,keys):
    recipient = ser.load_der_public_key(decode(keys['pub']))
    require(isinstance(recipient,rsa.RSAPublicKey) and recipient.key_size==3072)
    require(1500<len(decode(keys['wrapped']))<2100)
    key,iv = os.urandom(32),os.urandom(12)
    header = json.dumps(dict(version=1,site=encode(pub(signer)),wrapped=keys['wrapped'],
        iv=encode(iv),key=encode(recipient.encrypt(key,OAEP)),at=int(time.time()))).encode()+b'\n'
    body = header+AESGCM(key).encrypt(iv,data,header)
    return signer.sign(body)+body


def unseal(blob,password,pin):
    require(len(blob)<=LIMIT)
    signature,body = blob[:64],blob[64:]
    line,payload = body.split(b'\n',1)
    require(len(line)<8192)
    header = json.loads(line)
    public = decode(header['site'])
    require(header['version']==1 and sha(public)==pin)
    ser.load_der_public_key(public).verify(signature,body)
    w = decode(header['wrapped'])
    key = Scrypt(salt=w[:16],length=32,n=131072,r=8,p=1).derive(password.encode())
    private = AESGCM(key).decrypt(w[16:28],w[44:]+w[28:44],None)
    data_key = ser.load_der_private_key(private,None).decrypt(decode(header['key']),OAEP)
    return AESGCM(data_key).decrypt(decode(header['iv']),payload,line+b'\n')


def restore(blob,password,pin,output=None):
    parent = output.parent if output else Path(tempfile.gettempdir())
    require(shutil.disk_usage(parent).free>1024*M+64*M)
    if output:
        require(not output.exists() and not output.is_symlink())
    data = unseal(blob,password,pin)
    with tempfile.TemporaryDirectory(dir=parent) as tmp, zipfile.ZipFile(io.BytesIO(data)) as z:
        root = Path(tmp)/'restore'
        require(sorted(z.namelist())==sorted(FILES))
        require(sum(i.file_size for i in z.infolist())<=32*M)
        paths = {}
        for name in FILES:
            target = root/name
            target.parent.mkdir(parents=True,exist_ok=True)
            target.write_bytes(z.read(name))
            paths[name] = target
        validate(paths,pin)
        if output:
            output.mkdir(mode=0o700)
            root.rename(output)


# Recovery can be run from just this one file, without a desktop installation.
RESTORE_TEXT = {
    'zh-Hans': {'password':'恢复口令 ', 'verified':'签名、解密、站点及数据库检查通过'},
    'en': {'password':'Recovery passphrase: ', 'verified':'Signature, decryption, site and database checks passed.'},
}


def restore_text(key):
    raw = next((os.environ[k] for k in ('ISLETLINK_LANG','LC_ALL','LC_MESSAGES','LANG') if os.environ.get(k)), '')
    lang = raw.lower().replace('_','-').split('-')[0].split('.')[0].split('@')[0]
    code = next((name for name in RESTORE_TEXT if name.split('-')[0]==lang),'zh-Hans')
    return RESTORE_TEXT[code][key]


if __name__=='__main__':
    os.umask(0o077)
    if len(sys.argv) not in (3,4):
        sys.exit('archive.py FILE.ilb TRUSTED_SHA256 [NEW_DIRECTORY]')
    path = Path(sys.argv[1])
    require(path.stat().st_size<=LIMIT)
    restore(path.read_bytes(),getpass.getpass(restore_text('password')),sys.argv[2],Path(sys.argv[3]) if len(sys.argv)==4 else None)
    print(restore_text('verified'))
