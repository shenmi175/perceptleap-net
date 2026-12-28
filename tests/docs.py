"""Offline checks for user guides and agent entry points. No live site needed."""
import hashlib
import os
from pathlib import Path
import re
import sqlite3
import subprocess
import sys
import tempfile
from urllib.parse import unquote
from unittest.mock import patch

root = Path(__file__).resolve().parents[1]
os.chdir(root)
guides = """README.md AGENTS.md GEMINI.md CLAUDE.md llms.txt
docs/ai-deploy.md docs/localization.md docs/build.md docs/servers.md docs/getting-started.md
docs/troubleshooting.md docs/history.md docs/pairing.md docs/net-01-07.md
packaging/TRIAL.md docs/access-033.md docs/infrastructure-035.md server/README.md server/devices/README.md
docker/agent/README.md docker/agent/SERVER.md docker/nas/README.md native/README.md mobile/android/README.md""".split()
links = 0
for name in guides:
    doc = Path(name)
    text = doc.read_text()
    assert text.count('```') % 2 == 0, name
    for ref in re.findall(r'\]\(([^)]+)\)', text):
        if name == 'llms.txt':
            ref = re.sub(r'^https://(?:github.com/shenmi175/perceptleap-net/blob|raw.githubusercontent.com/shenmi175/perceptleap-net)/main/', '', ref)
        if ref.startswith(('https://', 'http://')):
            continue
        path, _, fragment = unquote(ref).partition('#')
        target = (doc.parent / path if path else doc).resolve()
        assert root in target.parents and target.exists(), (name, ref)
        if fragment:
            body = target.read_text()
            anchors = {re.sub(r'[^\w -]', '', title.lower()).replace(' ', '-')
                       for title in re.findall(r'^#+ (.+)$', body, re.M)}
            anchors.update(re.findall(r'<a id="([^"]+)"', body))
            assert fragment in anchors, (name, ref)
        links += 1
    for shell, block in re.findall(r'^```(bash|sh)\n(.*?)^```', text, re.S | re.M):
        subprocess.run(['bash', '-n'], input=block, text=True, check=True)

prompts = re.findall(r'^```text\n(.*?)^```', Path('docs/ai-deploy.md').read_text(), re.S | re.M)
assert len(prompts) == 5
assert all('AGENTS.md' in p or 'llms.txt' in p for p in prompts)
assert all('https://github.com/shenmi175/perceptleap-net' in p for p in prompts)
print(f'{len(guides)} guides, {links} internal links and {len(prompts)} standalone prompts OK')

# Run the documented administrator example against synthetic SQLite fixtures.
# Replace the production volume path and mock chown. Never invoke SSH or Docker.
source = Path('docs/servers.md').read_text().split("<<'PY'\n", 1)[1].split('\nPY\n', 1)[0]
production = '/var/lib/docker/volumes/perceptleap-net_state/_data/db.sqlite'
assert production in source
with tempfile.TemporaryDirectory() as folder:
    os.chdir(folder)
    Path('data').mkdir()
    Path('secrets').mkdir()
    for file, sql in [
        ('data/pairing.db', """CREATE TABLE masters(subject TEXT, id TEXT, machine TEXT);
           INSERT INTO masters VALUES ('demo','123','device');"""),
        ('db.sqlite', """CREATE TABLE nodes(id INTEGER, machine_key TEXT, user_id INTEGER, deleted_at TEXT);
           CREATE TABLE users(id INTEGER, provider_identifier TEXT, deleted_at TEXT);
           INSERT INTO nodes VALUES (123,'device',1,NULL);
           INSERT INTO users VALUES (1,'demo',NULL);""")
    ]:
        db = sqlite3.connect(file)
        db.executescript(sql)
        db.close()
    code = compile(source.replace(production, str(Path('db.sqlite').resolve())), 'docs/servers.md', 'exec')
    def run(node):
        env = {}
        mask = os.umask(0o077)
        try:
            with patch.object(sys, 'argv', ['-', node]), patch.object(os, 'fchown'):
                exec(code, env)
        finally:
            if 'db' in env:
                env['db'].close()
            os.umask(mask)
    dest = Path('secrets/fleet-admin')
    try:
        run('321')
    except SystemExit:
        pass
    assert not dest.exists()
    run('123')
    assert dest.read_text() == hashlib.sha256(b'demo').hexdigest()
    try:
        run('123')
    except FileExistsError:
        pass
    else:
        raise AssertionError('existing administrator overwritten')
    os.chdir(root)
print('Administrator example matches only the registered primary and preserves existing grants')
