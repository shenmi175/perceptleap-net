"""Verify the offline handoff and match its public assets to this checkout."""
import argparse
import hashlib
import json
from pathlib import Path
import re
import subprocess
import tarfile
import tempfile


ROOT = Path(__file__).resolve().parents[1]
VERSION = json.loads((ROOT/'desktop/package.json').read_text())['version']
AGENT = re.search(r'^version=([0-9.]+)$', (ROOT/'docker/agent/install-agent.sh').read_text(), re.M)[1]
NATIVE = 'isletlink-native-linux-amd64'
DIR = ROOT/'dist'/VERSION
DOCKER = DIR/('agent-' + AGENT)
ARCHIVE = DOCKER/'IsletLink-Agent-linux-amd64.tar.gz'
NAS = 'isletlink-nas'


def digest(path):
    value = hashlib.sha256()
    with path.open('rb') as f:
        for block in iter(lambda: f.read(1 << 20), b''):
            value.update(block)
    return value.hexdigest()


def verify(folder, manifest='SHA256SUMS'):
    matched = {}
    for line in (folder/manifest).read_text().splitlines():
        expected, file = line.split('  ', 1)
        target = folder/file
        assert file not in matched and folder.resolve() in target.resolve().parents and not target.is_symlink(), target
        assert digest(target) == expected, target
        matched[file] = expected
    return matched


def extract(archive, path, folder, required):
    path.mkdir()
    dest = path/folder
    files = set()
    with tarfile.open(archive, 'r:gz') as source:
        for item in source:
            destfile = path/item.name
            if item.isdir() and destfile == dest:
                continue
            assert item.isfile() and destfile.parent == dest and destfile.name not in files, item.name
            assert destfile.name in required, item.name
            files.add(destfile.name)
            source.extract(item, path, filter='data')
    assert files == required, files ^ required
    assert set(verify(dest)) == files-{'SHA256SUMS'}
    return dest


def same(src, dest, files):
    for name in files:
        assert digest(src/name) == digest(dest/name), name


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--local-image', action='store_true', help='compare the local Docker image ID (offline)')
    args = parser.parse_args()
    assert len(verify(DIR,'SHA256SUMS.all')) == 10
    assert len(verify(DIR)) == 3 and len(verify(DOCKER)) == 2
    with tempfile.TemporaryDirectory() as tmp:
        work = Path(tmp)
        deploy = {'README.md','SERVER.md','compose.yaml','compose.host.yaml','compose.server.yaml','example.env','serverctl'}
        container = extract(ARCHIVE, work/'docker', '', deploy|{'SHA256SUMS','isletlink-agent.tar','LICENSE'})
        same(ROOT/'docker/agent', container, deploy)
        installer = (DOCKER/'install-agent.sh').read_text()
        assert installer == (ROOT/'docker/agent/install-agent.sh').read_text().replace(
            '@ARCHIVE_SHA256@', digest(ARCHIVE)).replace('@MANIFEST_SHA256@', digest(container/'SHA256SUMS'))
        with tarfile.open(container/'isletlink-agent.tar') as image:
            entry, = json.load(image.extractfile('manifest.json'))
            label = 'isletlink/agent:' + AGENT
            assert label in entry['RepoTags'] or 'docker.io/' + label in entry['RepoTags']
            data = image.extractfile(entry['Config']).read()
            info = json.loads(data)
            assert info['architecture'] == 'amd64' and info['config']['User'] == '65532:65532'
            config = 'sha256:' + hashlib.sha256(data).hexdigest()
            ids = {config}
            if 'index.json' in image.getnames():
                # With Docker's containerd store the image ID can be the
                # OCI index digest. Verify its chain to the amd64 config.
                root, = json.load(image.extractfile('index.json'))['manifests']
                def inspect(descriptor, document=True):
                    algorithm, value = descriptor['digest'].split(':')
                    assert algorithm == 'sha256' and re.fullmatch('[a-f0-9]{64}', value)
                    member = image.getmember('blobs/sha256/' + value)
                    assert member.size == descriptor['size'] and member.isfile()
                    buf = image.extractfile(member)
                    if document:
                        payload = buf.read()
                        assert hashlib.sha256(payload).hexdigest() == value
                        return json.loads(payload)
                    h = hashlib.sha256()
                    for block in iter(lambda: buf.read(1 << 20), b''):
                        h.update(block)
                    assert h.hexdigest() == value

                doc = inspect(root)
                manifest = root
                if 'manifests' in doc:
                    manifest, = [d for d in doc['manifests'] if
                                 d.get('platform', {}).get('architecture') == 'amd64'
                                 and d['platform'].get('os') == 'linux']
                    doc = inspect(manifest)
                assert doc['config']['digest'] == config
                for layer in doc['layers']:
                    inspect(layer, False)
                ids.update([root['digest'], manifest['digest']])
            if args.local_image:
                actual = subprocess.check_output(['docker','image','inspect','--format','{{.Id}}',label], text=True).strip()
                assert actual in ids
        gateway_files = {'README.md','nasctl','compose.yaml','example.env','Caddyfile'}
        gateway = extract(DIR/'IsletLink-NAS-HTTPS.tar.gz', work/'nas', NAS, gateway_files|{'SHA256SUMS','LICENSE'})
        same(ROOT/'docker/nas', gateway, gateway_files)
        (gateway/'.env').write_bytes((gateway/'example.env').read_bytes())
        subprocess.run([gateway/'nasctl','plan'],check=True)
        native_files = {'install.sh','isletctl','migrate.sh','VERSION','isletlink-native.service','isletlink-update.service',
                        'isletlink-update.timer','update.py'}
        native = extract(DIR/(NATIVE+'.tar.gz'), work/'native', NATIVE,
                         native_files|{'SHA256SUMS','tailscale','tailscaled','fleet.py','LICENSE'})
        same(ROOT/'native',native,native_files)
        same(ROOT/'docker/agent',native,['fleet.py'])
        same(ROOT/'.cache/linux-engine',native,['tailscale','tailscaled','LICENSE'])
        assert (native/'VERSION').read_text().strip() == VERSION
        for script in [native/'install.sh', native/'migrate.sh', container/'serverctl', DOCKER/'install-agent.sh']:
            subprocess.run(['bash','-n',script], check=True)
        print('Offline payloads verified:', VERSION, label, 'local image matched' if args.local_image else 'offline image verified')


if __name__ == '__main__':
    main()
