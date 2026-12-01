#!/usr/bin/env bash
# Vale runs from the ghcr.io/alrayyes/vale image, which carries the styles, so
# nothing may download Vale or a style package. The image is pinned once, in
# .github/vale/Dockerfile, where Dependabot bumps it; scripts/vale.sh reads
# that line for the hooks and for CI.
set -euo pipefail

root=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
cd "$root"

failed=0
fail() {
  echo "FAIL: $1"
  failed=1
}

pin='ghcr\.io/alrayyes/vale:[0-9.]+@sha256:[0-9a-f]{64}'
pinned=$(sed -n 's/^FROM //p' .github/vale/Dockerfile 2>/dev/null || true)
echo "$pinned" | grep -Eqx "$pin" ||
  fail ".github/vale/Dockerfile has no ghcr.io/alrayyes/vale image pinned by tag and digest"

# A fake docker on PATH, so this needs no daemon.
bin=$(mktemp -d)
trap 'rm -rf "$bin"' EXIT
printf '#!/bin/sh\necho "ran-docker $*"\n' >"$bin/docker"
chmod +x "$bin/docker"
out=$(PATH="$bin:$PATH" scripts/vale.sh x.md 2>&1 || echo "exit=$?")
case "$out" in
*ran-docker*" $pinned x.md") ;;
*) fail "scripts/vale.sh should run the pinned image: $out" ;;
esac

wiring=(.github/workflows lefthook.yml package.json scripts ':!scripts/test-vale-image.sh')
if git grep -nE 'vale sync|jdkato/vale|ghcr\.io/alrayyes/vale:' -- "${wiring[@]}"; then
  fail "only .github/vale/Dockerfile names a Vale image, and nothing runs 'vale sync'"
fi

if grep -qE '^Packages[[:space:]]*=' .vale.ini; then
  fail ".vale.ini names style packages; the image already carries them"
fi

exit "$failed"
