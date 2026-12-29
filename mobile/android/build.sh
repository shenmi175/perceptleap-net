#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/../.."
src=$PWD/mobile/android
d=$PWD/.cache/android
export ANDROID_HOME=${ANDROID_HOME:-$HOME/Android/Sdk}
export ANDROID_NDK_HOME=${ANDROID_NDK_HOME:-$ANDROID_HOME/ndk/28.2.13676358}
export GOPATH=$PWD/.cache/gopath GOCACHE=$PWD/.cache/gobuild GOBIN=$d/bin
export PATH=$PWD/.cache/gosdk/go/bin:$GOBIN:$PATH GOTOOLCHAIN=local
b=$ANDROID_HOME/build-tools/36.0.0
jar=$ANDROID_HOME/platforms/android-36/android.jar
rev=cadacfb7853254c140c8d4f64d0b9876e0d5a24e
mkdir -p "$d"
tmp=$(mktemp -d /tmp/islet-apk.XXXXXXXX)
trap 'rm -rf "$tmp"' EXIT
if [[ ! -s $d/zxing.jar ]]; then
    curl -fsSL https://repo.maven.apache.org/maven2/com/google/zxing/core/3.5.3/core-3.5.3.jar -o "$tmp/zxing.jar"
    mv "$tmp/zxing.jar" "$d/"
fi
echo "8d8064c1636fdaef7189dd9055c7d59950a8940a12f2293956446ec3c109fd82  $d/zxing.jar" | sha256sum -c -
go test "$src"/bridge/*.go
fingerprint=$({ echo "$rev-trim"; go version; cat "$src"/bridge/{engine.mod,engine.sum,site.go,directory.go}; } | sha256sum)
if [[ ! -s $d/clean.aar || ! -f $d/stable/go.mod || $(cat "$d/fingerprint" 2>/dev/null || true) != "$fingerprint" ]]; then
    test -d "$d/upstream/.git" || git init -q "$d/upstream"
    git -C "$d/upstream" cat-file -e "$rev" 2>/dev/null || git -C "$d/upstream" fetch --depth=1 https://github.com/tailscale/tailscale-android.git "$rev"
    mkdir "$tmp/core"
    git -C "$d/upstream" archive "$rev" libtailscale go.mod go.sum LICENSE PATENTS | tar -xC "$tmp/core"
    cp "$src/bridge/site.go" "$tmp/core/libtailscale/islet.go"
    cp "$src/bridge/directory.go" "$tmp/core/libtailscale/islet_directory.go"
    for suffix in mod sum; do cp "$src/bridge/engine.$suffix" "$tmp/core/go.$suffix"; done
    (
      cd "$tmp/core"
      go install golang.org/x/mobile/cmd/{gomobile,gobind}
      GOFLAGS="-trimpath -buildvcs=false" gomobile bind -trimpath -target android/arm64 -androidapi 26 -tags=ts_omit_cachenetmap -ldflags="-s -w -linkmode=external -extldflags=-Wl,-z,max-page-size=16384" -o "$tmp/clean.aar" ./libtailscale
    )
    if [[ -d $d/stable ]]; then mv "$d/stable" "$tmp/old"; fi
    mv "$tmp/core" "$d/stable"
    mv "$tmp/clean.aar" "$d/"
    echo "$fingerprint" > "$d/fingerprint"
fi
mkdir -p "$tmp"/{assets,java,classes,lib/arm64-v8a}
(cd "$d/stable"; CGO_ENABLED=1 GOOS=android GOARCH=arm64 CC="$ANDROID_NDK_HOME/toolchains/llvm/prebuilt/linux-x86_64/bin/aarch64-linux-android26-clang" go list -deps -tags ts_omit_cachenetmap -f '{{with .Module}}{{.Path}} {{.Dir}}{{end}}' ./libtailscale golang.org/x/mobile/bind/seq) | sed '/^$/d' | python3 "$src/notices.py" "$(go env GOROOT)" > "$tmp/assets/NOTICE.txt"
sed -n "2p" desktop/update-public.pem > "$tmp/assets/release-key.txt"
unzip -p "$d/clean.aar" classes.jar > "$tmp/islet.jar"
unzip -p "$d/clean.aar" jni/arm64-v8a/libgojni.so > "$tmp/lib/arm64-v8a/libgojni.so"
# Let a zh,en preferred list select Chinese before Android tries English.
# Keep one editable Chinese catalog for both the default and the zh qualifier.
cp -R "$src/res" "$tmp/res"
mkdir -p "$tmp/res/values-zh"
cp "$src/res/values/strings.xml" "$tmp/res/values-zh/strings.xml"
"$b/aapt2" compile --dir "$tmp/res" -o "$tmp/res.zip"
"$b/aapt2" link -o "$tmp/app.apk" -A "$tmp/assets" --manifest "$src/AndroidManifest.xml" -I "$jar" --java "$tmp/java" "$tmp/res.zip"
mapfile -t sources < <(find "$src/src" "$tmp/java" -name '*.java')
cpj="$jar:$tmp/islet.jar:$d/zxing.jar"
javac --release 11 -encoding UTF-8 -cp "$cpj" -d "$tmp/classes" "${sources[@]}"
javac --release 11 -cp "$tmp/classes:$cpj" -d "$tmp/test" "$src"/tests/*.java
java -ea -cp "$tmp/test:$tmp/classes:$cpj" link.islet.app.JoinTest
java -ea -cp "$tmp/test:$tmp/classes:$cpj" link.islet.app.UpdateTransferTest
node -e "console.log(require('./desktop/qr')('isletlink://pair/net.test.org/000000000/'+'ab'.repeat(32)+'#ABCDEFGH2345').join('\n'))" > "$tmp/matrix"
java -ea -cp "$tmp/test:$tmp/classes:$cpj" link.islet.app.QrTest "$tmp/matrix"
jar cf "$tmp/java.jar" -C "$tmp/classes" .
"$b/d8" --min-api 26 --release --lib "$jar" --output "$tmp" "$tmp/java.jar" "$tmp/islet.jar" "$d/zxing.jar"
(cd "$tmp"; zip -q -0 app.apk classes*.dex lib/arm64-v8a/libgojni.so)
"$b/zipalign" -f -P 16 4 "$tmp/app.apk" "$tmp/aligned.apk"
if unzip -p "$tmp/aligned.apk" | LC_ALL=C grep -aF "$HOME/" >/dev/null; then echo "Local paths detected" >&2; exit 1; fi
keys=$PWD/.local/android
if [[ ! -e $keys ]]; then
    (umask 077
     mkdir -p "$keys"
     openssl rand -hex 32 > "$keys/password"
     keytool -genkeypair -alias islet -dname "CN=IsletLink Android" -validity 10000 -keyalg RSA -keysize 3072 -keystore "$keys/release.p12" -storetype PKCS12 -storepass:file "$keys/password")
fi
"$b/apksigner" sign --ks "$keys/release.p12" --ks-pass "file:$keys/password" --ks-key-alias islet --out "$tmp/signed.apk" --v4-signing-enabled false "$tmp/aligned.apk"
"$b/apksigner" verify --verbose "$tmp/signed.apk"
"$b/zipalign" -c -P 16 4 "$tmp/signed.apk"
"$b/aapt" dump badging "$tmp/signed.apk" | grep -E '^package|^native-code|sdkVersion|^launchable'
v=$(sed -n 's/.*android:versionName="\([^"]*\)".*/\1/p' "$src/AndroidManifest.xml")
apk=IsletLink-Android-$v-arm64.apk
mkdir -p "dist/$v"
cp "$tmp/signed.apk" "dist/$v/$apk"
(cd "dist/$v"; sha256sum "$apk" | tee "$apk.sha256")
