#!/usr/bin/env bash
# One case per way a commit message can name a ticket, for check-commit-refs.sh
# (rules/ci.md: give the filter a test with one case per path). Each case is a
# message and whether the check should pass.
set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")/.."

failed=0

check() {
  local want=$1 name=$2 msg=$3 code=0
  printf '%s\n' "$msg" | scripts/check-commit-refs.sh text >/dev/null 2>&1 || code=$?
  local got=pass
  [ "$code" -eq 0 ] || got=fail
  if [ "$got" != "$want" ]; then
    echo "FAIL: [$name]: want $want, got $got"
    failed=1
  fi
}

# The case behind the bug: a Refs footer became "closes #N" in the notes.
check fail "Refs footer" $'fix: a thing\n\nWhy.\n\nRefs #3951'
check fail "lowercase refs" $'fix: a thing\n\nrefs #3951'
check fail "Ref, singular" $'fix: a thing\n\nRef #3951'
check fail "Related to" $'fix: a thing\n\nRelated to #3951'
check fail "a bare mention in prose" $'fix: a thing\n\nThis follows up #3951 and goes further.'
check fail "a cross-repo mention" $'fix: a thing\n\nRefs alrayyes/other#12'
check fail "a Refs beside a Closes" $'fix: a thing\n\nCloses #1\nRefs #2'
check fail "a mention inside a Closes line" $'fix: a thing\n\nCloses #1, refs #2'

# Closing a ticket is what Closes is for.
check pass "Closes" $'fix: a thing\n\nCloses #3951'
check pass "Fixes, lowercase" $'fix: a thing\n\nfixes #3951'
check pass "Resolves with a colon" $'fix: a thing\n\nResolves: #3951'
check pass "Closes two" $'fix: a thing\n\nCloses #1, #2'
check pass "Closes two with and" $'fix: a thing\n\nCloses #1 and #2'
check pass "Closes a cross-repo ticket" $'fix: a thing\n\nCloses alrayyes/other#12'
check pass "two Closes lines" $'fix: a thing\n\nCloses #1\nCloses #2'

# Not a mention: no body, a number in the subject, git's comment lines.
check pass "no body" "fix: a thing"
check pass "pull request number in the subject" $'fix: a thing (#12)\n\nWhy.'
check pass "git comment lines" $'fix: a thing\n\nWhy.\n\n# Please enter the commit message\n#123 is a comment'
check pass "no ticket at all" $'fix: a thing\n\nA body with no number.'
check pass "a number that is no reference" $'fix: a thing\n\nBumps v1.2 to 3.'

# The hook and range modes, against a real repository.
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
script=$PWD/scripts/check-commit-refs.sh
printf 'fix: a thing\n\nRefs #1\n' >"$tmp/bad"
printf 'fix: a thing\n\nCloses #1\n' >"$tmp/good"
"$script" message "$tmp/good" >/dev/null 2>&1 || {
  echo "FAIL: message mode, Closes"
  failed=1
}
if "$script" message "$tmp/bad" >/dev/null 2>&1; then
  echo "FAIL: message mode, Refs"
  failed=1
fi

git init -q "$tmp/repo"
(
  cd "$tmp/repo"
  git config user.email t@example.com
  git config user.name t
  git config commit.gpgsign false
  git commit -q --allow-empty -m "chore: base"
  git tag base
  git commit -q --allow-empty -m "fix: finish it" -m "Closes #1"
  git tag good
  git commit -q --allow-empty -m "fix: partway" -m "Refs #2"
  git tag human
  git checkout -q -b bots good
  git -c user.email='49699333+dependabot[bot]@users.noreply.github.com' commit -q --allow-empty \
    -m "fix(deps): bump x (#9)" -m "Release notes: fixed a crash (#123)"
)
(cd "$tmp/repo" && "$script" range base good >/dev/null 2>&1) || {
  echo "FAIL: range mode, Closes"
  failed=1
}
(cd "$tmp/repo" && "$script" range good bots >/dev/null 2>&1) || {
  echo "FAIL: range mode, a bot commit naming a ticket"
  failed=1
}
if (cd "$tmp/repo" && "$script" range base human >/dev/null 2>&1); then
  echo "FAIL: range mode, Refs"
  failed=1
fi

if [ "$failed" -eq 0 ]; then echo "check-commit-refs: all cases pass"; fi
exit "$failed"
