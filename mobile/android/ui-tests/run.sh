#!/usr/bin/env bash
# JVM-only Android views. No connected device, real network or credentials in the fixtures.
set -euo pipefail
cd "$(dirname "$0")/../../.."
src=$PWD/mobile/android
d=$PWD/.cache/android
lab=$PWD/.cache/android-ui
sdk=${ANDROID_HOME:-$HOME/Android/Sdk}
b=$sdk/build-tools/36.0.0
jar=$sdk/platforms/android-36/android.jar
[[ -s $d/clean.aar && -s $d/zxing.jar ]] || {
    echo "Run bash mobile/android/build.sh first." >&2
    exit 1
}
mkdir -p "$lab"/shots
cp "$src/ui-tests/dependencies.gradle" "$lab/build.gradle"
echo "rootProject.name='islet-android-ui'" >"$lab/settings.gradle"
"${GRADLE:-gradle}" --no-daemon -p "$lab" resolve "$@"
cd "$lab"
echo '712196356bf61fbcb186f41135c33e6d3416be31543d7be120a33bc898cc1208  deps/sdk/android-all-instrumented-8.0.0_r4-robolectric-r1-i7.jar' | sha256sum -c -
echo '16f1f751643d1d3d5592008846bbdfc1e57cff15e6ec303d26584de3b6ac25ec  deps/sdk/android-all-instrumented-16-robolectric-13921718-i7.jar' | sha256sum -c -
out=$(mktemp -d "$lab/classes.XXXXXXXX")
trap 'rm -rf "$out"' EXIT
mkdir -p "$out"/{java,jars,classes/com/android/tools,assets}
for x in deps/libs/*.aar; do unzip -p "$x" classes.jar >"$out/jars/$(basename "$x").jar"; done
unzip -p "$d/clean.aar" classes.jar >"$out/islet.jar"
cp -R "$src/res" "$out/res"
mkdir -p "$out/res/values-zh"
cp "$src/res/values/strings.xml" "$out/res/values-zh/"
sed -n '2p' "$src/../../desktop/update-public.pem" >"$out/assets/release-key.txt"
echo 'IsletLink test' >"$out/assets/NOTICE.txt"
"$b/aapt2" compile --dir "$out/res" -o "$out/res.zip"
"$b/aapt2" link -o "$out/test.apk" -A "$out/assets" --manifest "$src/AndroidManifest.xml" -I "$jar" --java "$out/java" "$out/res.zip"
cat >"$out/classes/com/android/tools/test_config.properties" <<EOF
android_resource_apk=$out/test.apk
android_merged_manifest=$src/AndroidManifest.xml
android_merged_resources=$out/res
android_merged_assets=$out/assets
android_custom_package=link.islet.app
EOF
cpj="$out/islet.jar:$d/zxing.jar:deps/libs/*:$out/jars/*"
mapfile -t sources < <(find "$src/src" "$out/java" -name '*.java')
javac --release 11 -encoding UTF-8 -cp "$jar:$cpj" -d "$out/classes" "${sources[@]}" "$src/ui-tests/AndroidFlowTest.java"
"${JAVA21:-java}" -XX:TieredStopAtLevel=1 -XX:ActiveProcessorCount=4 -Djava.awt.headless=true -Xmx1250m \
    -Drobolectric.dependency.dir="$lab/deps/sdk" -Drobolectric.offline=true -Dislet.screens="$lab/shots" \
    -cp "$out/classes:$cpj:deps/sdk/android-all-instrumented-16-robolectric-13921718-i7.jar" org.junit.runner.JUnitCore link.islet.app.AndroidFlowTest
