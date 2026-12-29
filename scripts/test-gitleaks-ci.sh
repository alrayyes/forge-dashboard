#!/usr/bin/env bash
# The CI secret scan must read the history. It once logged "dubious ownership",
# scanned 0 commits and reported no leaks. scripts/gitleaks-ci.sh trusts the
# workspace and fails a scan during which git reported an error or that read
# nothing. This drives it with a fake gitleaks, so no image is needed.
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

# A log larger than the pipe buffer, with the count near its start: a reader that
# stops at the first match must not turn the writer's broken pipe into a failure.
# Under 128 KiB, the most one environment string can hold.
filler=$(printf '%0100000d' 0)
run "12:00AM INF 482 commits scanned."$'\n'"$filler" 0 ||
  fail "a large log that names 482 commits should pass"

run "12:00AM INF 0 commits scanned." 0 && fail "a scan of 0 commits should fail"
grep -q 'scanned nothing' "$tmp/out" || fail "a zero-commit scan should say it scanned nothing"

run "fatal: detected dubious ownership" 0 && fail "a scan with no commit count should fail"

run "12:00AM INF 482 commits scanned. WRN leaks found: 2" 1 && fail "a scan that finds leaks should fail"

# A git error doesn't change gitleaks' exit code. These lines are what the
# pinned 8.30.1 image logged, colours and all, over a repository with a blob
# missing from its oldest commit: one commit read, no leaks, exit 0.
partial=$'\e[90m1:05PM\e[0m \e[31mERR\e[0m \e[1m[git] fatal: unable to read 89b24ecec50c07aef0d6640a2a9f6dc354a33125\e[0m
\e[90m1:05PM\e[0m \e[31mERR\e[0m \e[36merror=\e[0m\e[31m\e[1m"stderr is not empty"\e[0m\e[0m
\e[90m1:05PM\e[0m \e[32mINF\e[0m \e[1m1 commits scanned.\e[0m
\e[90m1:05PM\e[0m \e[32mINF\e[0m \e[1mscanned ~7 bytes (7 bytes) in 26.8ms\e[0m
\e[90m1:05PM\e[0m \e[32mINF\e[0m \e[1mno leaks found\e[0m'
run "$partial" 0 && fail "a scan during which git reported an error should fail"
grep -q 'git reported an error' "$tmp/out" || fail "a scan with a git error should say so"

run "$partial" 7
[ $? -eq 7 ] || fail "gitleaks' own exit code should win over the git error"

# The same image logged these with diff.renameLimit=1. gitleaks knows them as
# harmless, so they carry no "[git]" tag.
skipped=$'\e[90m1:12PM\e[0m \e[33mWRN\e[0m \e[1mwarning: exhaustive rename detection was skipped due to too many files.\e[0m
\e[90m1:12PM\e[0m \e[33mWRN\e[0m \e[1mwarning: you may want to set your diff.renameLimit variable to at least 4 and retry the command.\e[0m
\e[90m1:12PM\e[0m \e[32mINF\e[0m \e[1m2 commits scanned.\e[0m
\e[90m1:12PM\e[0m \e[32mINF\e[0m \e[1mno leaks found\e[0m'
run "$skipped" 0 || fail "a scan with only a skipped rename detection should pass"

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

# git shows no diff for a merge unless it's asked to, so a line typed while
# resolving one would go unread. The fake gitleaks below reports a leak when the
# patch the script's log options select adds the token, which exists in no
# commit but the merge.
mkdir "$tmp/mergebin"
cat >"$tmp/mergebin/gitleaks" <<'FAKE'
#!/usr/bin/env bash
for arg in "$@"; do
  case "$arg" in
    --log-opts=*) read -ra opts <<<"${arg#--log-opts=}" ;;
  esac
done
git log -p -U0 "${opts[@]}" >"$FAKE_GITLEAKS_PATCH" || exit 2
echo "12:00AM INF $(grep -c '^commit ' "$FAKE_GITLEAKS_PATCH") commits scanned."
# A whole added line: a combined diff, which gitleaks can't read, marks it "++".
if grep -qxF "+token = \"$FAKE_GITLEAKS_TOKEN\"" "$FAKE_GITLEAKS_PATCH"; then
  echo "12:00AM WRN leaks found: 1"
  exit 1
fi
FAKE
chmod +x "$tmp/mergebin/gitleaks"

# Made up afresh on every run, so no token is ever written into this file.
token="ghp_$(LC_ALL=C tr -dc 'A-Za-z0-9' </dev/urandom | head -c 36)"

# merge_scan <repo> <conflict|clean>: builds a repository whose HEAD is a merge,
# with the token typed into the resolution of a conflict, or a merge git
# completes by itself, and runs the CI scan on it.
merge_scan() (
  unset GIT_DIR GIT_WORK_TREE GIT_INDEX_FILE GIT_COMMON_DIR GIT_OBJECT_DIRECTORY
  export GIT_CONFIG_NOSYSTEM=1 GIT_CONFIG_GLOBAL=/dev/null HOME="$tmp/home"
  export GIT_AUTHOR_NAME=t GIT_AUTHOR_EMAIL=t@example.com
  export GIT_COMMITTER_NAME=t GIT_COMMITTER_EMAIL=t@example.com
  commit() { echo "$2" >"$1" && git add "$1" && git commit -qm "$2"; }
  git init -q "$1" && cd "$1" || exit 99
  commit settings base || exit 99
  git branch other
  if [ "$2" = conflict ]; then
    commit settings ours || exit 99
    git checkout -q other && commit settings theirs || exit 99
    git checkout -q --detach '@{-1}'
    git merge -q other >/dev/null 2>&1 && exit 99
    commit settings "token = \"$token\"" || exit 99
  else
    commit ours ours || exit 99
    git checkout -q other && commit theirs theirs || exit 99
    git checkout -q --detach '@{-1}'
    git merge -q --no-edit other || exit 99
  fi
  git rev-parse -q --verify 'HEAD^2' >/dev/null || exit 99
  git rev-parse HEAD >"$1.head"
  PATH="$tmp/mergebin:$PATH" GITHUB_WORKSPACE="$1" \
    FAKE_GITLEAKS_TOKEN="$token" FAKE_GITLEAKS_PATCH="$1.patch" "$script" >"$tmp/out" 2>&1
)

merge_scan "$tmp/conflict" conflict
status=$?
[ "$status" -eq 1 ] ||
  fail "a token typed while resolving a merge conflict should fail the scan (exit $status)"

merge_scan "$tmp/clean" clean
status=$?
[ "$status" -eq 0 ] || fail "a merge git completed by itself should pass the scan (exit $status)"
grep -qxF "commit $(cat "$tmp/clean.head")" "$tmp/clean.patch" ||
  fail "the clean merge should be in the walk"
grep -q '^diff --git a/ours ' "$tmp/clean.patch" ||
  fail "the clean merge's parents should still be read"
[ "$(grep -c '^diff --git ' "$tmp/clean.patch")" -eq 3 ] ||
  fail "a clean merge should add no diff of its own"

grep -q 'scripts/gitleaks-ci.sh' .github/workflows/gitleaks.yml ||
  fail "gitleaks.yml should run scripts/gitleaks-ci.sh, not gitleaks directly"

exit "$failed"
