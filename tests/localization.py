"""Offline language contract checks. Add --packages after packaging/trial.sh bundle."""
import argparse
import ast
from collections import Counter
import json
import os
from pathlib import Path
import re
import shutil
import string
import subprocess
import sys
import tarfile
import tempfile
import unittest
from xml.etree import ElementTree as ET

ROOT = Path(__file__).resolve().parents[1]
LOCAL = ROOT / 'desktop/locales'
ANDROID = ROOT / 'mobile/android'
JAVA = ANDROID / 'src/link/islet/app'
NSIS = ROOT / 'packaging/windows'
sys.path.insert(0, str(ROOT / 'docker/agent'))
import fleet

def fields(text):
    return sorted(name for _, name, _, _ in string.Formatter().parse(text) if name)

def unique(items):
    obj = dict(items)
    if len(obj) != len(items):
        raise ValueError('Duplicate message keys')
    return obj

def java_fields(text):
    return sorted(re.findall(r'%(\d+\$[ds])', text))

def android_catalog(folder):
    doc = ET.parse(ANDROID / 'res' / folder / 'strings.xml')
    table = {}
    for entry in doc.getroot():
        key = entry.tag + '/' + entry.attrib['name']
        if key in table:
            raise ValueError('Duplicate ' + key)
        table[key] = ({n.attrib['quantity']:n.text for n in entry} if entry.tag == 'plurals'
                      else {'other':entry.text})
    return table

def command(*args, **kwargs):
    return subprocess.run(args, capture_output=True, text=True, cwd=ROOT, timeout=30, **kwargs)

class Localization(unittest.TestCase):
    def test_desktop_catalog_files(self):
        manifest = json.loads((LOCAL/'manifest.json').read_text())
        self.assertEqual(len(manifest), len(set(manifest)))
        self.assertEqual(set(manifest), {f.name for f in LOCAL.iterdir() if f.is_dir()})
        reference = {f.name for f in (LOCAL/'zh-Hans').glob('*.json')}
        for locale in manifest:
            folder = LOCAL / locale
            self.assertEqual({f.name for f in folder.glob('*.json')}, reference)
            for name in reference:
                with self.subTest(locale=locale, name=name):
                    self.assertTrue(json.loads((folder/name).read_text(),object_pairs_hook=unique))
        for f in (ROOT/'agent').glob('*.go'):
            if not f.name.endswith('_test.go'):
                self.assertNotRegex(f.read_text(),r'[\u4e00-\u9fff]', f.name)

    def test_android_resources(self):
        default = android_catalog('values')
        english = android_catalog('values-en')
        self.assertEqual(english.keys(),default.keys())
        self.assertEqual(set(english['plurals/days_remaining']),{'one','other'})
        for locale in (default,english):
            for key,variants in locale.items():
                for text in variants.values():
                    with self.subTest(key=key):
                        self.assertTrue(text)
                        self.assertEqual(java_fields(text),java_fields(default[key]['other']))
                        self.assertNotRegex(text,r'%(?!\d+\$[ds])')
        self.assertIn('android:label="@string/app_name"', (ANDROID / 'AndroidManifest.xml').read_text())
        exported = ET.parse(ANDROID/'res/xml/locales_config.xml').getroot()
        self.assertEqual({next(iter(n.attrib.values())) for n in exported},{'zh-Hans','en'})
        referenced = {'string/app_name'}
        for f in JAVA.glob('*.java'):
            body = f.read_text()
            self.assertNotRegex(body,r'[\u4e00-\u9fff]', f.name)
            referenced |= {kind+'/'+key for kind,key in re.findall(r'\bR\.(string|plurals)\.(\w+)',body)}
        self.assertEqual(referenced,default.keys())

    def test_windows_language_tables(self):
        definitions = (NSIS/'locales.nsh').read_text()
        entries = re.findall(r'^LangString (\w+) \$\{LANG_(\w+)\} "(.+)"$', definitions, re.M)
        values = unique([((name,lang),text) for name,lang,text in entries])
        names = {name for name,_,_ in entries}
        self.assertTrue(names)
        for name in names:
            with self.subTest(name=name):
                tokens = r'\$(?:\{\w+\}|[A-Za-z0-9]+|\\[rn])'
                self.assertEqual(Counter(re.findall(tokens, values[name,'SIMPCHINESE'])),
                                 Counter(re.findall(tokens, values[name,'ENGLISH'])))
        script = (NSIS/'setup.nsi').read_text() + (NSIS/'reinstall.nsh').read_text()
        self.assertEqual(names,set(re.findall(r'\$\((\w+)\)', script)))
        self.assertNotRegex(script, r'(?:DetailPrint|MessageBox).+[\u4e00-\u9fff]')
        for lang in ('English','SimpChinese'):
            self.assertIn('!insertmacro MUI_LANGUAGE "'+lang+'"', script)
        self.assertIn('$OldVersion != "0.35.0"', script)

    def test_command_catalogs(self):
        for name,constant in [('docker/agent/fleet.py','MESSAGES'),('docker/nas/nasctl','MESSAGES'),
                             ('configure.py','MESSAGES'),('server/backup/archive.py','RESTORE_TEXT'),
                             ('server/backup/agent.py','V1_FAILURE')]:
            module=ast.parse((ROOT/name).read_text())
            entry, = [n.value for n in module.body if isinstance(n,ast.Assign) and
                      getattr(n.targets[0],'id',None)==constant]
            data=ast.literal_eval(entry)
            if constant=='V1_FAILURE':
                self.assertEqual(data,json.loads((LOCAL/'legacy.v1.json').read_text())['backup'])
                continue
            self.assertEqual(data['zh-Hans'].keys(),data['en'].keys(),name)
            for key,phrase in data['en'].items():
                self.assertEqual(fields(phrase),fields(data['zh-Hans'][key]),key)
                self.assertTrue(phrase and data['zh-Hans'][key])
        self.assertEqual(fleet.language({'LANG':'en_GB.UTF-8'}),'en')
        self.assertEqual(fleet.language({'LC_ALL':'zh_CN.UTF-8','LANG':'en_US.UTF-8'}),'zh-Hans')
        self.assertEqual(fleet.language({'ISLETLINK_LANG':'en','LC_ALL':'zh_CN.UTF-8'}),'en')
        self.assertEqual(fleet.language({'ISLETLINK_LANG':'invalid'}),'zh-Hans')
        self.assertNotIn('sensitive',fleet.failure(ValueError('sensitive'),'agent_failed'))

    def test_standalone_shell_catalogs(self):
        # These files can be copied to a server on their own. Check every
        # message statically without running an installer or opening a tunnel.
        for file in ('admin.sh','native/install.sh','docker/agent/install-agent.sh','docker/agent/serverctl'):
            source=(ROOT/file).read_text()
            subprocess.run(['bash','-n',ROOT/file],check=True)
            defined=re.findall(r'^    (\w+)\) zh="(.+)"; en="(.+)" ;;$',source,re.M)
            messages=unique([(key,(zh,en)) for key,zh,en in defined])
            self.assertTrue(messages,file)
            self.assertEqual(set(messages),set(re.findall(r'\bislet_message (\w+)',source)),file)
            for key,(zh,en) in messages.items():
                with self.subTest(file=file, key=key):
                    self.assertNotRegex(en,r'[\u4e00-\u9fff]')
                    args=r'\$(?:\d+|\{\d+\})'
                    self.assertEqual(Counter(re.findall(args,zh)),Counter(re.findall(args,en)))

    def test_cli_labels_and_protocol(self):
        records = []
        for lang in ('en','zh-Hans'):
            env = dict(os.environ, ISLETLINK_LANG=lang, ROLE='server', CONTROL_URL='https://mesh.test',
                       NODE_NAME='demo', TCP_SERVICES='443=app:8443')
            result = command(sys.executable,'docker/agent/agent.py','validate',env=env)
            self.assertEqual(result.returncode,0,result.stderr)
            records.append(json.loads(result.stdout))
            env['TCP_SERVICES']='443=app:8443,443=web:8443'
            failure = command(sys.executable,'docker/agent/agent.py','validate',env=env)
            self.assertNotEqual(failure.returncode,0)
            self.assertIn('listen port' if lang=='en' else '端口',failure.stderr)
            # No arguments print usage before the installer contacts Docker.
            usage = command('bash','docker/agent/install-agent.sh',env=env)
            self.assertEqual(usage.returncode,2)
            self.assertIn('Usage' if lang=='en' else '用法',usage.stderr)
            guide = command(sys.executable,'docker/nas/nasctl','--help',env=env)
            self.assertIn('Manage an isolated' if lang=='en' else '私网 HTTPS',guide.stdout)
        self.assertEqual(records[0],records[1])

def verify_packages():
    """Read-only comparison. The build host must have the packaging tools."""
    version = json.loads((ROOT/'desktop/package.json').read_text())['version']
    directory = ROOT/'dist'/version
    seven = ROOT/'.cache/7zip/usr/lib/7zip/7z'
    sdk = Path(os.environ.get('ANDROID_HOME',Path.home()/'Android/Sdk'))/'build-tools/36.0.0'
    apk = directory / f'IsletLink-Android-{version}-arm64.apk'
    table = subprocess.check_output([sdk/'aapt2','dump','resources',apk],text=True)
    for name in android_catalog('values'):
        _,found,remaining = table.partition(' '+name+'\n')
        if not found:
            raise AssertionError('Missing APK resource '+name)
        segment = remaining.split('    resource ',1)[0]
        if not all(x in segment for x in ('()','(en)','(zh)')):
            raise AssertionError(name)
    subprocess.run([sdk/'apksigner','verify',apk],check=True)
    # A new catalog with an old view or preload can still show stale messages.
    # Compare all application code and static templates shipped on both OSes.
    desktop = LOCAL.parent
    files = {f.relative_to(desktop).as_posix():f for f in desktop.rglob('*')
             if f.is_file() and f.suffix in ('.js','.html','.css') and 'vendor' not in f.relative_to(desktop).parts}
    files.update({f.relative_to(desktop).as_posix():f for f in LOCAL.rglob('*.json')})
    files.update({'legacy-events.json':ROOT/'agent/legacy-events.json','package.json':desktop/'package.json'})
    with tempfile.TemporaryDirectory() as tmp:
        work = Path(tmp)
        subprocess.run([seven if seven.exists() else shutil.which('7z'),'x','-y','-o'+str(work),
                        directory/'PerceptLeap-Net-Setup-x64.exe','resources/app/*'],
                       stdout=subprocess.DEVNULL,check=True)
        for name,f in files.items():
            if (work/'resources/app'/name).read_bytes()!=f.read_bytes():
                raise AssertionError('Windows '+name)
    seen = set()
    with subprocess.Popen(['dpkg-deb','--fsys-tarfile',directory/'perceptleap-net_amd64.deb'],stdout=subprocess.PIPE) as proc:
        with tarfile.open(fileobj=proc.stdout, mode='r|') as contents:
            for member in contents:
                if not member.isfile():
                    continue
                name = member.name.removeprefix('./opt/perceptleap-net/resources/app/')
                if name in files:
                    if contents.extractfile(member).read()!=files[name].read_bytes():
                        raise AssertionError('Ubuntu '+name)
                    seen.add(name)
                elif name.endswith('/perceptleap-net.desktop'):
                    if b'Name[en]=IsletLink\n' not in contents.extractfile(member).read():
                        raise AssertionError('Ubuntu launcher')
                    seen.add('launcher')
        proc.stdout.read()
        if proc.wait()!=0 or seen!=set(files)|{'launcher'}:
            raise AssertionError('Ubuntu payload')
    print(len(files),'runtime files per desktop package and Android language resources verified for',version)

if __name__=='__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--packages',action='store_true')
    options = parser.parse_args()
    suite = unittest.defaultTestLoader.loadTestsFromTestCase(Localization)
    if not unittest.TextTestRunner(verbosity=2).run(suite).wasSuccessful():
        sys.exit(1)
    if options.packages:
        verify_packages()
