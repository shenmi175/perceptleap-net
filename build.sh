#!/bin/bash

set -euo pipefail
cd "$(dirname "$0")"
if [[ -e .configured ]]; then echo "Build only from the repository root" >&2; exit 1; fi
version=$(node -p "require('./desktop/package.json').version")
mkdir -p dist .cache
# The installers and Agent binaries share output paths. Hold the lock through
# cleanup so a second build cannot reclaim a live staging directory.
staging="$PWD/.cache/desktop-staging"
mkdir -p "$staging"
[[ ! -L "$staging" ]] || exit 1
exec 9<"$staging"
flock 9
work=
cleanup_build() {
    if [[ -n "$work" ]]; then
        rm -rf -- "$work"
        work=
    fi
}
trap cleanup_build EXIT
trap 'exit 129' HUP
trap 'exit 130' INT
trap 'exit 143' TERM
# Recover only our own temporary directories after power loss or SIGKILL.
find "$staging" -mindepth 1 -maxdepth 1 -type d -name 'build.??????' -exec rm -rf -- {} +
sha256sum -c packaging/hashes
case "${PLATFORM:-}" in win32) agent/build.sh windows;;linux) agent/build.sh linux;;*) agent/build.sh linux windows;;esac
while read -r hash file; do
    file=${file#\*}
    if [[ -n "${PLATFORM:-}" && "$file" != *"-$PLATFORM-x64.zip" ]]; then continue; fi
    if ! test -f ".cache/$file"; then
        curl -fLSs --retry 3 "https://github.com/electron/electron/releases/download/v45.8.1/$file" -o ".cache/$file"
    fi
    echo "$hash  .cache/$file" | sha256sum -c -
    work=$(mktemp -d "$staging/build.XXXXXX")
    dest=$work/opt/perceptleap-net
    mkdir -p "$dest/resources/app"
    unzip -qo ".cache/$file" -d "$dest"
    mkdir -p "$dest/resources/app/shell"
    mkdir -p "$dest/resources/app/settings"
    cp -r desktop/fleet desktop/locales desktop/i18n.js agent/legacy-events.json "$dest/resources/app/"
    cp -r desktop/vendor desktop/qr.js "$dest/resources/app/"
    cp desktop/settings/{view.js,style.css} "$dest/resources/app/settings/"
    cp desktop/shell/{window.js,mini-preload.js,mini.html,mini.js,mini.css,commands.js,layout.css} "$dest/resources/app/shell/"
    mkdir -p "$dest/resources/app/devices"
    mkdir -p "$dest/resources/app/overview"
    mkdir -p "$dest/resources/app/background"
    cp desktop/background/{policy,scheduler,agent,runtime,pair-watch,view}.js "$dest/resources/app/background/"
    cp desktop/overview/{events.js,board.js,board.css,traffic.js,quality.js,probe.js,health.js,insights.js,insights.css,view.js,style.css} "$dest/resources/app/overview/"
    cp desktop/devices/{shortcuts.js,client.js,view.js,controls.js,service.js,reach.js,style.css} "$dest/resources/app/devices/"
    cp desktop/{backup.js,backup-view.js,lifetime.js,auth.js,sessions.js,discovery.js,pair-keys.js,pairing.js,pair-view.js,setup.js,engine.js,index.html,main.js,network.js,package.json,preload.js,render.js,site.js,style.css,tray.js,workspace.css,desktop-tools.js,update-route.js,updates.js,icon.png,update-public.pem} "$dest/resources/app/"
    if [[ "$file" == *win32* ]]; then
        mv "$dest/electron.exe" "$dest/PerceptLeap Net.exe"
        cp tests/windows.ps1 "$dest/Verify.ps1"
        seven=.cache/7zip/usr/lib/7zip/7z
        if ! test -x "$seven"; then seven=7z; fi
        mkdir "$work/engine"
        "$seven" e -y "-o$work/engine" .cache/tailscale.msi ClientCmd Service WinTunApiLib >/dev/null
        mv "$work/engine/ClientCmd" "$work/engine/tailscale.exe"
        mv "$work/engine/Service" "$work/engine/tailscaled.exe"
        mv "$work/engine/WinTunApiLib" "$work/engine/wintun.dll"
        cp .cache/linux-engine/LICENSE "$work/engine/"
        # Only delete files shipped with this version, even in a custom folder.
        (cd "$dest"
         find . -type f -printf '%P\n' | tr / '\\' | while IFS= read -r f; do printf 'Delete /REBOOTOK "$INSTDIR\\%s"\n' "$f"; done
         find . -depth -mindepth 1 -type d -printf '%P\n' | tr / '\\' | while IFS= read -r d; do printf 'RMDir /REBOOTOK "$INSTDIR\\%s"\n' "$d"; done) > "$work/remove.nsh"
        export NSISDIR="$PWD/.cache/nsis/usr/share/nsis"
        .cache/nsis/usr/bin/makensis -V2 "-DVERSION=$version" "-DPAYLOAD=$dest" "-DENGINE=$work/engine" "-DNOTICES=$PWD/agent/NOTICES.txt" "-DAGENT=$PWD/.cache/agent/isletlink-agent.exe" "-DREMOVE=$work/remove.nsh" "-DOUT=$PWD/dist/PerceptLeap-Net-Setup-x64.exe" packaging/windows/setup.nsi
    else
        mv "$dest/electron" "$dest/perceptleap-net"
        chmod 4755 "$dest/chrome-sandbox"
        mkdir -p "$work/DEBIAN" "$work/usr/share/applications"
        install -d "$dest/engine"
        install -m755 .cache/linux-engine/{tailscale,tailscaled} "$dest/engine/"
        install -m644 .cache/linux-engine/LICENSE "$dest/engine/"
        install -m644 agent/NOTICES.txt "$dest/engine/agent-NOTICES.txt"
        install -m755 .cache/agent/isletlink-agent "$dest/engine/"
        install -Dm644 packaging/linux/isletlink-agent@.service "$work/lib/systemd/system/isletlink-agent@.service"
        install -m644 packaging/linux/isletlink-dns@.{path,service} "$work/lib/systemd/system/"
        install -m755 packaging/linux/{agent-control,wait-dns,authorize,launch,configure,import-site} "$dest/"
        install -m755 packaging/linux/{preinst,postinst,prerm,postrm} "$work/DEBIAN/"
        install -Dm644 packaging/linux/perceptleap-net.service "$work/lib/systemd/system/perceptleap-net.service"
        install -Dm644 desktop/icon.png "$work/usr/share/icons/hicolor/256x256/apps/perceptleap-net.png"
        cat > "$work/DEBIAN/control" <<CTRL
Package: perceptleap-net
Version: $version
Architecture: amd64
Maintainer: IsletLink
Conflicts: tailscale
Depends: python3, pkexec, systemd, libgtk-3-0, libnss3, libasound2t64, libgbm1
Description: IsletLink private network client
CTRL
        cat > "$work/usr/share/applications/perceptleap-net.desktop" <<ENTRY
[Desktop Entry]
Name=IsletLink | 屿连
Name[zh]=IsletLink | 屿连
Name[en]=IsletLink
GenericName=私有网络
GenericName[en]=Private Network
Comment=连接设备与私网服务
Comment[en]=Connect devices and private services
Type=Application
Exec=/opt/perceptleap-net/launch
Icon=perceptleap-net
StartupWMClass=perceptleap-net
Categories=Network;
ENTRY
        chmod 755 "$work"
        dpkg-deb --root-owner-group -Zgzip -z2 --build "$work" dist/perceptleap-net_amd64.deb
    fi
    cleanup_build
done < desktop/checksums
(cd dist && shopt -s nullglob && files=(*.deb *.exe) && (( ${#files[@]} )) && sha256sum "${files[@]}" > SHA256SUMS)
