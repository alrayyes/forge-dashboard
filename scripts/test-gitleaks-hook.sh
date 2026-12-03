#!/usr/bin/env bash
# The pre-commit secret hook must scan what is staged, in a linked worktree
# too. There .git is a file pointing at the common git directory, and a
# container without that directory scanned nothing and passed. This runs the
# real hook, through lefthook and the pinned image, in throwaway repositories.
# Needs Docker and `bun install`.
set -uo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")/.." || exit 1
root=$PWD
lefthook="$root/node_modules/.bin/lefthook"

failed=0
fail() {
  echo "FAIL: $1"
  sed 's/^/  | /' "$tmp/out"
  failed=1
}

tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
: >"$tmp/out"

# A hook's GIT_DIR would point the commands below at this repository, and CI
# turns lefthook off for the whole workflow.
unset GIT_DIR GIT_WORK_TREE GIT_INDEX_FILE GIT_COMMON_DIR GIT_OBJECT_DIRECTORY LEFTHOOK
export GIT_CONFIG_NOSYSTEM=1 GIT_CONFIG_GLOBAL=/dev/null
export GIT_AUTHOR_NAME=t GIT_AUTHOR_EMAIL=t@example.com
export GIT_COMMITTER_NAME=t GIT_COMMITTER_EMAIL=t@example.com

# Made up afresh on every run, so no token is ever written into this file.
token="ghp_$(LC_ALL=C tr -dc 'A-Za-z0-9' </dev/urandom | head -c 36)"

# A repository holding this one's hook config and scripts.
git init -q "$tmp/main" || exit 1
mkdir "$tmp/main/scripts"
cp lefthook.yml .gitleaks.toml "$tmp/main/"
cp scripts/*.sh "$tmp/main/scripts/"
echo first >"$tmp/main/notes.txt"
git -C "$tmp/main" add -A && git -C "$tmp/main" commit -qm first || exit 1
git -C "$tmp/main" worktree add -q "$tmp/linked" -b linked || exit 1

hook() {
  (cd "$1" && "$lefthook" run pre-commit --job gitleaks) >"$tmp/out" 2>&1
}

for checkout in linked main; do
  dir="$tmp/$checkout"
  printf 'token = "%s"\n' "$token" >"$dir/settings.txt"
  git -C "$dir" add settings.txt

  hook "$dir" && fail "$checkout checkout: a staged token should fail the hook"
  grep -q 'settings.txt' "$tmp/out" || fail "$checkout checkout: the finding should name its file"
  grep -q 'REDACTED' "$tmp/out" || fail "$checkout checkout: the finding should be shown redacted"
  grep -qF "$token" "$tmp/out" && {
    : >"$tmp/out"
    fail "$checkout checkout: the token's value was printed"
  }

  git -C "$dir" rm -qf settings.txt
  echo "$checkout" >>"$dir/notes.txt"
  git -C "$dir" add notes.txt
  hook "$dir" || fail "$checkout checkout: a clean staged change should pass"
  git -C "$dir" reset -q --hard
done

# A shared clone borrows its objects from a directory the container doesn't
# have, so git works here and reports an error in there. gitleaks exits 0.
git clone -q --shared "$tmp/main" "$tmp/shared" || exit 1
echo changed >>"$tmp/shared/notes.txt"
git -C "$tmp/shared" add notes.txt
hook "$tmp/shared" && fail "a scan during which git reported an error should fail the hook"
grep -q 'git reported an error' "$tmp/out" || fail "a scan with a git error should say so"

exit "$failed"
