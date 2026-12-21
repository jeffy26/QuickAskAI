#!/bin/bash
set -euo pipefail
log="$HOME/Library/Application Support/ai.quickask.desktop/engine-startup.log"
"$1/Contents/MacOS/quickaskai" --quickask-portable &
pid=$!
cleanup() {
  if [[ -f "$log" ]]; then
    grep -E 'Error|Cannot|FATAL|permission|SIG|Node.js|failed|dyld' "$log" | cut -c 1-180 | head -n 12 || true
  fi
  kill "$pid" || true
  wait "$pid" || true
}
trap cleanup EXIT
sleep 4
swift scripts/test-macos-login.swift "$pid"
for i in {1..25}; do
  worker=$(pgrep -P "$pid" -f 'quickask-node' | head -1 || true)
  if [[ -n "$worker" ]] && pgrep -P "$worker" -f 'Google Chrome|Microsoft Edge|Chromium' >/dev/null; then
    sleep 2
    kill -0 "$worker"
    echo "PASS: Desktop -> Node -> Chromium login browser"
    exit 0
  fi
  sleep 1
done
echo "::error::No live login browser found"
exit 1
