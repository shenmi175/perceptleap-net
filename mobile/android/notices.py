"""Collect licenses for the packages linked into the Android binary."""
from pathlib import Path
import sys

def include(name, path):
    print('\n---', name, path.name, '---\n')
    print(path.read_text(errors='replace'))

include('IsletLink',Path('LICENSE'))
include('Go',Path(sys.argv[1])/'LICENSE')
print('Google Material Design Icons, Copyright Google LLC (Apache-2.0).')
print('Source: @material-design-icons/svg 0.14.15. Converted to Android VectorDrawable.')
print('ZXing Core 3.5.3, Copyright ZXing authors')
include('ZXing',Path('/usr/share/common-licenses/Apache-2.0'))
for line in sorted(set(sys.stdin)):
    module, root = line.strip().split(' ', 1)
    for file in sorted(Path(root).iterdir()):
        if file.is_file() and file.suffix != ".go" and file.name.upper().startswith(('LICENSE','COPYING','NOTICE','PATENTS')):
            include(module, file)
