#!/usr/bin/env bash
set -euo pipefail

ROOT=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
MAC="$ROOT/assets/brand/logo-icon.svg"
IOS="$ROOT/assets/brand/logo-icon-ios.svg"
ANDROID="$ROOT/assets/brand/logo-icon-android.svg"
ANDROID_GROUND="$ROOT/assets/brand/logo-icon-android-ground.svg"
TEMPLATE="$ROOT/assets/brand/logo-template.svg"
ICONS="$ROOT/src-tauri/icons"
CATALOG="$ROOT/src-tauri/gen/apple/Assets.xcassets/AppIcon.appiconset"
MSIX="$ROOT/packaging/msix/Assets"
RES="$ROOT/src-tauri/gen/android/app/src/main/res"

fail() {
  echo "brand-icons: $*" >&2
  exit 1
}

need_tools() {
  local tool
  for tool in "$@"; do
    command -v "$tool" >/dev/null 2>&1 || fail "$tool is not installed (brew install librsvg jq; sips ships with macOS; --android needs only rsvg-convert, on Linux from librsvg2-bin)"
  done
}

need_files() {
  local file
  for file in "$@"; do
    [[ -f $file ]] || fail "$file is missing"
  done
}

check_opaque() {
  local pngs=("$CATALOG"/*.png "$ICONS"/ios/*.png)
  local report alpha opaque
  report=$(sips -g hasAlpha "${pngs[@]}")
  alpha=$(awk '/^\// { file = $0 } /hasAlpha: yes/ { print file }' <<<"$report")
  opaque=$(awk '/hasAlpha: no/ { n++ } END { print n + 0 }' <<<"$report")
  [[ -z $alpha ]] || fail "these iOS icons have an alpha channel, and App Store icons must not:
$alpha"
  [[ $opaque -eq ${#pngs[@]} ]] || fail "sips reported hasAlpha: no for $opaque of ${#pngs[@]} iOS icons"
  echo "brand-icons: all ${#pngs[@]} iOS icons report hasAlpha: no"
}

make_msix() {
  local out=$1 spec name base scale px form
  mkdir "$out"
  for spec in Square44x44Logo:44 Square150x150Logo:150 StoreLogo:50; do
    name=${spec%%:*}
    base=${spec##*:}
    rsvg-convert -w "$base" -h "$base" "$MAC" -o "$out/$name.png"
    for scale in 125 150 200 400; do
      px=$(((base * scale + 50) / 100))
      rsvg-convert -w "$px" -h "$px" "$MAC" -o "$out/$name.scale-$scale.png"
    done
  done
  for px in 16 20 24 30 32 36 40 48 60 64 72 80 96 256; do
    rsvg-convert -w "$px" -h "$px" "$MAC" -o "$out/Square44x44Logo.targetsize-$px.png"
    for form in unplated lightunplated; do
      cp "$out/Square44x44Logo.targetsize-$px.png" "$out/Square44x44Logo.targetsize-${px}_altform-$form.png"
    done
  done
}

make_android() {
  local out=$1 spec dir half px
  # half is the pixels in 2 dp, because one dp is 1.5 pixels in hdpi.
  for spec in mdpi:2 hdpi:3 xhdpi:4 xxhdpi:6 xxxhdpi:8; do
    dir="$out/mipmap-${spec%%:*}"
    half=${spec##*:}
    px=$((54 * half))
    mkdir -p "$dir"
    rsvg-convert -w $((24 * half)) -h $((24 * half)) "$MAC" -o "$dir/ic_launcher.png"
    rsvg-convert -w "$px" -h "$px" "$ANDROID_GROUND" -o "$dir/ic_launcher_background.png"
    rsvg-convert -w "$px" -h "$px" "$ANDROID" -o "$dir/ic_launcher_foreground.png"
    rsvg-convert -w $((28 * half)) -h $((28 * half)) --left $((13 * half)) --top $((13 * half)) --page-width "$px" --page-height "$px" "$TEMPLATE" -o "$dir/ic_launcher_monochrome.png"
  done
  mkdir "$out/mipmap-anydpi-v26"
  cat >"$out/mipmap-anydpi-v26/ic_launcher.xml" <<'EOF'
<?xml version="1.0" encoding="utf-8"?>
<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">
    <background android:drawable="@mipmap/ic_launcher_background" />
    <foreground android:drawable="@mipmap/ic_launcher_foreground" />
    <monochrome android:drawable="@mipmap/ic_launcher_monochrome" />
</adaptive-icon>
EOF
}

put_android() {
  rm -rf "$RES"/mipmap-*
  rm -f "$RES/values/ic_launcher_background.xml"
  cp -R "$1"/mipmap-* "$RES/"
}

icns_entries() {
  node -e '
    const bytes = require("node:fs").readFileSync(process.argv[1]);
    if (bytes.toString("latin1", 0, 4) !== "icns" || bytes.readUInt32BE(4) !== bytes.length) throw new Error(`${process.argv[1]} is not a complete icns file`);
    const entries = [];
    for (let at = 8; at < bytes.length; ) {
      const size = bytes.readUInt32BE(at + 4);
      if (size < 8 || at + size > bytes.length) throw new Error(`${process.argv[1]} has a broken entry at byte ${at}`);
      entries.push(bytes.subarray(at, at + size).toString("base64"));
      at += size;
    }
    console.log(entries.sort().join("\n"));
  ' "$1"
}

if [[ ${1:-} == --check ]]; then
  need_tools sips awk
  check_opaque
  exit 0
fi
[[ $# -eq 0 || $* == --android ]] || fail "unknown arguments: $* (run with no arguments, --android or --check)"

need_tools rsvg-convert
need_files "$MAC" "$ANDROID" "$ANDROID_GROUND" "$TEMPLATE" "$RES/values/strings.xml"

OUT=$(mktemp -d)
trap 'rm -rf "$OUT"' EXIT

if [[ ${1:-} == --android ]]; then
  make_android "$OUT/android"
  put_android "$OUT/android"
  exit 0
fi

need_tools jq sips awk node npm
need_files "$IOS" "$CATALOG/Contents.json" "$ICONS/icon.icns"

SIZES=$(jq -r '.images[] | "\(.filename) \((.size | split("x")[0] | tonumber) * (.scale | rtrimstr("x") | tonumber))"' "$CATALOG/Contents.json")
[[ -n $SIZES ]] || fail "$CATALOG/Contents.json lists no images"

rsvg-convert -w 1024 -h 1024 "$MAC" -o "$OUT/icon-1024.png"
mkdir "$OUT/ios"
while read -r file px; do
  rsvg-convert -w "$px" -h "$px" "$IOS" -o "$OUT/ios/$file"
done <<<"$SIZES"

make_msix "$OUT/msix"
make_android "$OUT/android"

cp "$ICONS/icon.icns" "$OUT/before.icns"
npm --prefix "$ROOT" run tauri -- icon "$OUT/icon-1024.png"
icns_entries "$OUT/before.icns" >"$OUT/before.entries"
icns_entries "$ICONS/icon.icns" >"$OUT/after.entries"
if cmp -s "$OUT/before.entries" "$OUT/after.entries"; then
  cp "$OUT/before.icns" "$ICONS/icon.icns"
fi
put_android "$OUT/android"
rm -f "$ICONS"/Square*Logo.png "$ICONS/StoreLogo.png"
cp "$OUT"/ios/*.png "$CATALOG/"
cp "$OUT"/ios/*.png "$ICONS/ios/"
rm -rf "$MSIX"
mkdir -p "$MSIX"
cp "$OUT"/msix/*.png "$MSIX/"

check_opaque
