#!/usr/bin/env bash
# Offline handoff only. Never publish or touch the running installation.
set -euo pipefail
cd "$(dirname "$0")/.."
version=$(node -p "require('./desktop/package.json').version")
[[ $version =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]]
dir=dist/$version
mkdir -p "$dir"
case ${1:-build} in
 build) unset PLATFORM; ./build.sh; mobile/android/build.sh ;;
 collect) ;;
 *) echo "Use build or collect" >&2; exit 2 ;;
esac
deb=perceptleap-net_amd64.deb
exe=PerceptLeap-Net-Setup-x64.exe
apk=IsletLink-Android-$version-arm64.apk
tools=${ANDROID_HOME:-$HOME/Android/Sdk}/build-tools/36.0.0
[[ $(dpkg-deb -f dist/$deb Version) == "$version" ]]
(cd dist; sha256sum -c SHA256SUMS)
"$tools/apksigner" verify "$dir/$apk"
"$tools/aapt" dump badging "$dir/$apk" | grep -F "versionName='$version'"
seven=.cache/7zip/usr/lib/7zip/7z
test -x "$seven" || seven=7z
"$seven" t "dist/$exe" >/dev/null
"$seven" e -so "dist/$exe" 'resources/app/package.json' | node -e '
let pkg=JSON.parse(require("fs").readFileSync(0,"utf8"))
if(pkg.version!==process.argv[1])process.exit(1)' "$version"
cp dist/{"$deb","$exe"} "$dir/"
(cd "$dir"; sha256sum "$deb" "$exe" "$apk" >SHA256SUMS; sha256sum -c SHA256SUMS)
