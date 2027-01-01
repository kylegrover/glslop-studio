#!/bin/bash
# Mac release runner only. Build, check and stage exactly the three assets we publish.
set -euo pipefail
: "${RUNNER_TEMP:?}" "${APPLE_CERTIFICATE:?}" "${APPLE_CERTIFICATE_PASSWORD:?}"
: "${APPLE_API_KEY:?}" "${APPLE_API_ISSUER:?}" "${APPLE_API_PRIVATE_KEY:?}"
: "${TAURI_SIGNING_PRIVATE_KEY:?}"
[[ ${APPLE_SIGNING_IDENTITY:?} =~ ^Developer\ ID\ Application:\ .+\ \(([A-Z0-9]{10})\)$ ]] || exit 1
team=${BASH_REMATCH[1]}
[[ $APPLE_API_KEY != "$team" ]] || { echo 'Use the App Store Connect Key ID, not the Team ID'; exit 1; }

work=$(mktemp -d "$RUNNER_TEMP/apple.XXXXXXXX")
mount=$work/image
mounted=false
cleanup() {
  rm -f "$APPLE_API_KEY_PATH"
  if $mounted; then hdiutil detach "$mount" || return 1; fi
  rm -rf "$work"
}
export APPLE_API_KEY_PATH="$work/AuthKey_$APPLE_API_KEY.p8"
trap cleanup EXIT
(umask 077; printf '%s\n' "$APPLE_API_PRIVATE_KEY" > "$APPLE_API_KEY_PATH")
unset APPLE_API_PRIVATE_KEY

# Tauri imports the .p12, signs and notarizes the app, then signs (but doesn't notarize) the DMG.
npm run tauri -- build "$@"
unset APPLE_CERTIFICATE APPLE_CERTIFICATE_PASSWORD TAURI_SIGNING_PRIVATE_KEY TAURI_SIGNING_PRIVATE_KEY_PASSWORD
bundle=src-tauri/target/universal-apple-darwin/release/bundle
version=$(jq -r .version package.json)
dmg="$bundle/dmg/glslop studio_${version}_universal.dmg"
archive="$bundle/macos/glslop studio.app.tar.gz"
[[ -s $archive.sig && -s $archive && -s $dmg ]]

verify_signature() {
  codesign --verify --deep --strict --all-architectures "$1"
  codesign -dv --verbose=4 "$1" 2>&1 | grep -Fx "Authority=$APPLE_SIGNING_IDENTITY"
}
verify_app() {
  local app="$1/glslop studio.app"
  verify_signature "$app"
  codesign -dv --verbose=4 "$app" 2>&1 | grep -Fx "TeamIdentifier=$team"
  codesign -dv --verbose=4 "$app" 2>&1 | grep -F '(runtime)'
  lipo "$app/Contents/MacOS/glslop-studio" -verify_arch arm64 x86_64
  xcrun stapler validate "$app"
}
mkdir "$work/update"
tar -xzf "$archive" -C "$work/update"
verify_app "$work/update"
xcrun notarytool submit "$dmg" --key "$APPLE_API_KEY_PATH" --key-id "$APPLE_API_KEY" --issuer "$APPLE_API_ISSUER" --wait
rm -f "$APPLE_API_KEY_PATH"
xcrun stapler staple "$dmg"
xcrun stapler validate "$dmg"
verify_signature "$dmg"
hdiutil attach -readonly -nobrowse -mountpoint "$mount" "$dmg"
mounted=true
verify_app "$mount"
hdiutil detach "$mount"
mounted=false

# Preserve tauri-action's download names and the updater archive byte for byte.
out=$RUNNER_TEMP/mac-release
mkdir "$out"
cp "$dmg" "$out/glslop.studio_${version}_universal.dmg"
cp "$archive" "$out/glslop.studio_universal.app.tar.gz"
cp "$archive.sig" "$out/glslop.studio_universal.app.tar.gz.sig"
