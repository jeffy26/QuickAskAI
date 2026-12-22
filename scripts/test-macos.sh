#!/bin/bash
set -euo pipefail

arch="${1:?expected arm64 or x86_64}"
images=(release-assets/*.dmg)
test "${#images[@]}" = 1
codesign --verify --strict "${images[0]}"
work=$(mktemp -d)
mount="$work/image"
mkdir "$mount"
pid=""
cleanup() {
  if [[ -n "$pid" ]]; then
    kill "$pid" 2>/dev/null || true
    wait "$pid" 2>/dev/null || true
  fi
  hdiutil detach "$mount" -quiet
}
hdiutil attach "${images[0]}" -readonly -nobrowse -mountpoint "$mount" -quiet
trap cleanup EXIT
app="$mount/QuickAskAI.app"
for target in "$app" "$app/Contents/MacOS/quickask-node"; do
  signature=$(codesign -dv --verbose=2 "$target" 2>&1)
  echo "$signature"
  grep -q 'Signature=adhoc' <<< "$signature"
done
node scripts/test-macos.mjs "$app" "$arch"

# A Finder copy outside /Applications should go straight to the chat window.
copy="$work/QuickAskAI.app"
ditto "$app" "$copy"
codesign --verify --deep --strict "$copy"
log="$work/ai.quickask.desktop/startup.log"
LOCALAPPDATA="$work" "$copy/Contents/MacOS/quickaskai" &
pid=$!
for i in {1..60}; do
  if grep -q 'Chat window ready' "$log" 2>/dev/null; then break; fi
  if ! kill -0 "$pid" 2>/dev/null; then break; fi
  sleep 1
done
cat "$log"
grep -q 'Global shortcut registered' "$log"
grep -q 'Chat window ready' "$log"
echo "Chat startup and native shortcut registration passed."
swift scripts/test-macos-shortcut.swift "$pid"
