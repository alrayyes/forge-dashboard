#!/usr/bin/env bash
# The CI secret scan must read the history. It once logged "dubious ownership",
# scanned 0 commits and reported no leaks. scripts/gitleaks-ci.sh trusts the
# workspace and fails a scan that read nothing. This drives it with a fake
# gitleaks, so no image is needed.
set -uo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")/.." || exit 1

failed=0
fail() {
  echo "FAIL: $1"
  failed=1
}

tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
mkdir "$tmp/bin" "$tmp/home"

# A fake gitleaks that prints what the test hands it and exits as told.
cat >"$tmp/bin/gitleaks" <<'FAKE'
#!/usr/bin/env bash
git config --get-all safe.directory >"$FAKE_GITLEAKS_TRUST" 2>/dev/null
printf '%s\n' "$FAKE_GITLEAKS_OUT"
exit "${FAKE_GITLEAKS_STATUS:-0}"
FAKE
chmod +x "$tmp/bin/gitleaks"

run() {
  PATH="$tmp/bin:$PATH" HOME="$tmp/home" GIT_CONFIG_NOSYSTEM=1 \
    FAKE_GITLEAKS_OUT="$1" FAKE_GITLEAKS_STATUS="$2" FAKE_GITLEAKS_TRUST="$tmp/trust" \
    scripts/gitleaks-ci.sh >"$tmp/out" 2>&1
}

[ -x scripts/gitleaks-ci.sh ] || {
  fail "scripts/gitleaks-ci.sh is missing or not executable"
  exit 1
}

run "12:00AM INF 482 commits scanned." 0 || fail "a scan of 482 commits with no leaks should pass"

run "12:00AM INF 0 commits scanned." 0 && fail "a scan of 0 commits should fail"
grep -q 'scanned nothing' "$tmp/out" || fail "a zero-commit scan should say it scanned nothing"

run "fatal: detected dubious ownership" 0 && fail "a scan with no commit count should fail"

run "12:00AM INF 482 commits scanned. WRN leaks found: 2" 1 && fail "a scan that finds leaks should fail"

run "12:00AM INF 482 commits scanned." 0
grep -qxF "$PWD" "$tmp/trust" || fail "git should trust the workspace while gitleaks runs"

grep -q 'scripts/gitleaks-ci.sh' .github/workflows/gitleaks.yml ||
  fail "gitleaks.yml should run scripts/gitleaks-ci.sh, not gitleaks directly"

exit "$failed"
