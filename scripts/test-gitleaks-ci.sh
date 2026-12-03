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
# With FAKE_GITLEAKS_WALK set, record the commits the log options select.
if [ -n "${FAKE_GITLEAKS_WALK:-}" ]; then
  for arg in "$@"; do
    case "$arg" in
      --log-opts=*)
        read -ra opts <<<"${arg#--log-opts=}"
        git log --format=%H "${opts[@]}" >"$FAKE_GITLEAKS_WALK"
        ;;
    esac
  done
fi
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

# On a pull request the checkout is detached on a merge commit no branch or tag
# reaches, and tagged history keeps the count above zero, so the walk must
# start at HEAD too. Other refs, refs/pull/* among them, stay out.
script="$PWD/scripts/gitleaks-ci.sh"
(
  # A hook's GIT_DIR would point these commands at this repository.
  unset GIT_DIR GIT_WORK_TREE GIT_INDEX_FILE GIT_COMMON_DIR GIT_OBJECT_DIRECTORY
  # No global config at all: XDG_CONFIG_HOME would otherwise still supply one.
  export GIT_CONFIG_NOSYSTEM=1 GIT_CONFIG_GLOBAL=/dev/null HOME="$tmp/home"
  export GIT_AUTHOR_NAME=t GIT_AUTHOR_EMAIL=t@example.com
  export GIT_COMMITTER_NAME=t GIT_COMMITTER_EMAIL=t@example.com
  git init -q "$tmp/repo" && cd "$tmp/repo" || exit 1
  git commit -q --allow-empty -m tagged && git tag v1
  git checkout -q --detach
  git commit -q --allow-empty -m rewritten && git update-ref refs/pull/1/head HEAD
  git rev-parse HEAD >"$tmp/other"
  git checkout -q v1
  git commit -q --allow-empty -m proposed
  git rev-parse HEAD >"$tmp/proposed"
  PATH="$tmp/bin:$PATH" GITHUB_WORKSPACE="$tmp/repo" \
    FAKE_GITLEAKS_OUT="12:00AM INF 2 commits scanned." FAKE_GITLEAKS_TRUST="$tmp/trust" \
    FAKE_GITLEAKS_WALK="$tmp/walk" "$script" >"$tmp/out" 2>&1
) || fail "the scan of a detached checkout should run"
grep -qxF "$(cat "$tmp/proposed")" "$tmp/walk" ||
  fail "the scan should walk the commit only a detached HEAD reaches"
grep -qxF "$(cat "$tmp/other")" "$tmp/walk" &&
  fail "the scan shouldn't walk refs/pull/*"

grep -q 'scripts/gitleaks-ci.sh' .github/workflows/gitleaks.yml ||
  fail "gitleaks.yml should run scripts/gitleaks-ci.sh, not gitleaks directly"

exit "$failed"
