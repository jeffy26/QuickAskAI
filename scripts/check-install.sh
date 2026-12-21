#!/bin/bash
set -euo pipefail
image=$(find package -name '*.dmg' -print -quit)
volume="/Volumes/QuickAskAI-CI-$$"
bundle="$volume/QuickAskAI.app"
installed="$HOME/Applications/QuickAskAI.app"
test ! -e "$installed"
hdiutil attach "$image" -mountpoint "$volume" -readonly -nobrowse -quiet
pid=''
finish() {
  if [[ -n "$pid" ]]; then
    kill "$pid" || true
    wait "$pid" || true
    pid=''
  fi
}
cleanup() {
  finish
  hdiutil detach "$volume" -quiet
}
trap cleanup EXIT
swiftc scripts/test-macos-login.swift -o "$RUNNER_TEMP/button"
start() {
  "$1/Contents/MacOS/quickaskai" &
  pid=$!
  sleep 4
}
button() {
  "$RUNNER_TEMP/button" "$pid" "$1" "$2"
}
start "$bundle"
button 'Install now' press
button 'Open QuickAskAI' check
codesign --verify --deep --strict "$installed"
finish
echo 'PASS: DMG install and installed bundle signature'
start "$bundle"
button 'Sign in DeepSeek' check
finish
echo 'PASS: same DMG reopens to the chat, without Update now'
start "$installed"
button 'Sign in DeepSeek' press
for i in {1..25}; do
  worker=$(pgrep -P "$pid" -f 'quickask-node' | head -1 || true)
  if [[ -n "$worker" ]] && pgrep -P "$worker" -f 'Google Chrome|Microsoft Edge|Chromium' >/dev/null; then
    sleep 3
    kill -0 "$worker"
    echo "PASS: installed desktop -> sign-in -> Node -> Chromium"
    exit 0
  fi
  sleep 1
done
echo "::error::No live login browser found"
exit 1
