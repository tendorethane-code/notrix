#!/usr/bin/env bash
# Downloads Chrome for Testing builds matching old Android System WebViews (113 = Android 14 emulator image,
# 124 = Android 15 emulator image) and prints OLD_CHROMES for test/compat.test.mjs.
# Usage: eval "$(bash scripts/old-chromes.sh <dir>)"
set -euo pipefail
dir="${1:-${TMPDIR:-/tmp}/old-chromes}"
mkdir -p "$dir"
paths=()
for v in 113.0.5672.63 124.0.6367.207; do
  d="$dir/$v"
  if [ ! -x "$d/chrome-linux64/chrome" ]; then
    mkdir -p "$d"
    curl -sSfL --retry 3 -o "$d/c.zip" "https://storage.googleapis.com/chrome-for-testing-public/$v/linux64/chrome-linux64.zip" >&2
    (cd "$d" && unzip -q c.zip && rm c.zip) >&2
  fi
  paths+=("$d/chrome-linux64/chrome")
done
echo "export OLD_CHROMES=$(IFS=,; echo "${paths[*]}")"
