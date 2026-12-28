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
 collect|bundle) ;;
 *) echo "Use build, collect or bundle" >&2; exit 2 ;;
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

# Bundle is for a complete offline trial. Desktop update signatures cover
# the usual three clients only. Never add site inputs to either manifest.
if [[ ${1:-} == bundle ]];then
    agent=$(sed -n 's/^version=//p' docker/agent/install-agent.sh)
    [[ $agent =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]]
    folder=agent-$agent
    docker=IsletLink-Agent-linux-amd64.tar.gz
    native=isletlink-native-linux-amd64.tar.gz
    nas=IsletLink-NAS-HTTPS.tar.gz
    (cd dist; sha256sum -c "$native.sha256" "$nas.sha256"; cd "$folder"; sha256sum -c SHA256SUMS)
    [[ $(tar -xOzf "dist/$native" isletlink-native-linux-amd64/VERSION) == "$version" ]]
    [[ $(sed -n 's/^version=//p' "dist/$folder/install-agent.sh") == "$agent" ]]
    grep -Fq "$(sha256sum "dist/$folder/$docker" | cut -d' ' -f1)" "dist/$folder/install-agent.sh"
    [[ ! -L $dir && ! -L $dir/$folder ]]
    mkdir -p "$dir/$folder"
    cp -T "dist/$native" "$dir/$native"
    cp -T "dist/$nas" "$dir/$nas"
    cp dist/{"$nas","$native"}.sha256 "$dir/"
    cp "dist/$folder/"{"$docker",install-agent.sh,SHA256SUMS} "$dir/$folder/"
    sed "s/\[compose.yaml\](compose.yaml)/compose.yaml/" docker/nas/README.md >"$dir/NAS.md"
    cp packaging/TRIAL.md "$dir/README.md"
    (cd "$dir"
        sha256sum "$deb" "$exe" "$apk" "$nas" "$native" "$folder/"{"$docker",install-agent.sh,SHA256SUMS} README.md NAS.md >SHA256SUMS.all
        sha256sum -c SHA256SUMS.all)
fi
