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

# The case behind the bug: a trailing Refs line became "closes #N" in the notes.
check fail "Refs footer" $'fix: a thing\n\nWhy.\n\nRefs #3951'
check fail "lowercase refs" $'fix: a thing\n\nrefs #3951'
check fail "Ref, singular" $'fix: a thing\n\nRef #3951'
check fail "Refs with a colon" $'fix: a thing\n\nRefs: #3'
check fail "See in the last paragraph" $'fix: a thing\n\nWhy.\n\nSee #5'
check fail "Refs then a trailer" $'fix: a thing\n\nWhy.\n\nRefs #5\nSigned-off-by: A <a@example.com>'
check fail "a Refs beside a Closes" $'fix: a thing\n\nCloses #1\nRefs #2'
check fail "Refs, a blank, then a Co-Authored-By trailer" $'fix: a\n\nWhy.\n\nRefs #5\n\nCo-Authored-By: A <a@b.c>'
check fail "Refs, a blank, then BREAKING CHANGE" $'fix: a\n\nRefs #5\n\nBREAKING CHANGE: x'
check fail "Refs, a blank, then Closes" $'fix: a\n\nRefs #5\n\nCloses #6'
check fail "a footer straight after the subject" $'fix: a\nRefs #5'
check fail "an underscore token" $'fix: a\n\nWhy.\n\nIssue_5 #5'
check fail "no space after the colon" $'fix: a\n\nWhy.\n\nRefs:#5'

# Closing a ticket is what Closes is for.
check pass "Closes" $'fix: a thing\n\nCloses #3951'
check pass "Fixes, lowercase" $'fix: a thing\n\nfixes #3951'
check pass "Resolves with a colon" $'fix: a thing\n\nResolves: #3951'
check pass "two Closes lines" $'fix: a thing\n\nCloses #1\nCloses #2'

# Renders nothing in release-please, so it passes.
check pass "a list of tickets" $'fix: a thing\n\nWhy.\n\nRefs #1, #2'
check pass "Closes with a list" $'fix: a thing\n\nCloses #1, #2'
check pass "a cross-repo Refs" $'fix: a thing\n\nWhy.\n\nRefs alrayyes/other#12'
check pass "a Refs with a full stop" $'fix: a thing\n\nWhy.\n\nRefs #5.'
check pass "Related to is no token" $'fix: a thing\n\nWhy.\n\nRelated to #5'
check pass "a phrase is no token" $'fix: a thing\n\nWhy.\n\nFollows the approach in #5'
check pass "two spaces before the number" $'fix: a thing\n\nWhy.\n\nRefs  #5'
check pass "a space before the colon" $'fix: a thing\n\nWhy.\n\nRefs : #5'
check pass "Refs above a prose line" $'fix: a thing\n\nRefs #5\nThis is prose.'
check pass "Refs with trailing space" $'fix: a thing\n\nWhy.\n\nRefs #5 '
check pass "a mention in prose" $'fix: a thing\n\nThis follows up #3951 and goes further.'
check pass "Refs mid-body, text after" $'fix: a thing\n\nRefs #5\n\nMore about why.'
check pass "squash bullets with numbers" $'fix: a thing (#9)\n\n* fix: one (#1)\n\n* fix: two (#2)\n\n* chore: three (#3)'

# No body, a number in the subject, a lone subject that looks like a footer.
check pass "no body" "fix: a thing"
check pass "pull request number in the subject" $'fix: a thing (#12)\n\nWhy.'
check pass "a subject shaped like a footer" "Refs #12"
check pass "no ticket at all" $'fix: a thing\n\nA body with no number.'

# The hook and range modes, against a real repository.
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
script=$PWD/scripts/check-commit-refs.sh
printf 'fix: a thing\n\nWhy.\n\nRefs #1\n' >"$tmp/bad"
printf 'fix: a thing\n\nCloses #1\n' >"$tmp/good"
printf 'fix: a thing\n\nWhy.\n\nRefs #1\n\n# comment\n' >"$tmp/commented"
"$script" message "$tmp/good" >/dev/null 2>&1 || {
  echo "FAIL: message mode, Closes"
  failed=1
}
if "$script" message "$tmp/bad" >/dev/null 2>&1; then
  echo "FAIL: message mode, Refs"
  failed=1
fi

if "$script" message "$tmp/commented" >/dev/null 2>&1; then
  echo "FAIL: message mode, Refs before git's comment lines"
  failed=1
fi

printf 'fix: a thing\n\nWhy.\n\nRefs #1\n# ------------------------ >8 ------------------------\ndiff --git a/x b/x\n' >"$tmp/scissors"
printf 'fix: a thing\n\nWhy.\n# ------------------------ >8 ------------------------\nRefs #1\n' >"$tmp/scissors-after"
if "$script" message "$tmp/scissors" >/dev/null 2>&1; then
  echo "FAIL: message mode, Refs above the scissors line"
  failed=1
fi
"$script" message "$tmp/scissors-after" >/dev/null 2>&1 || {
  echo "FAIL: message mode, text below the scissors line is not the message"
  failed=1
}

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
  git commit -q --allow-empty -m "fix: partway" -m "Why." -m "Refs #2"
  git tag human
  git checkout -q -b bots good
  git -c user.email='49699333+dependabot[bot]@users.noreply.github.com' commit -q --allow-empty \
    -m "fix(deps): bump x (#9)" -m "Notes." -m "Refs #123"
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
