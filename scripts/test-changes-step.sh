#!/usr/bin/env bash
# Runs ci.yml's `changed areas` step as GitHub would, against a stub git. A
# diff that fails inside a pipe reads as "nothing changed": every job it gates
# is skipped, and a skipped job satisfies `ci result`.
set -uo pipefail

cd "$(dirname "$0")/.." || exit 1
workflow=.github/workflows/ci.yml
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
failed=0

step=$(awk '/^      - name: /{found = ($0 == "      - name: changed areas")} found' "$workflow")
awk '/^        run: \|$/{body = 1; next} body && /^ {0,9}[^ ]/{exit} body{sub(/^ {10}/, ""); print}' \
  <<<"$step" >"$tmp/step.sh"
if ! grep -q 'git diff' "$tmp/step.sh"; then
  echo "FAIL: no 'changed areas' step that runs git diff in $workflow" >&2
  exit 1
fi
# GitHub's default shell is `bash -e`; `shell: bash` adds `-o pipefail`.
flags=(-e)
grep -qx '        shell: bash' <<<"$step" && flags=(-eo pipefail)

# run_step <stub git body> [directory to run in]
run_step() {
  printf '#!/bin/sh\n%s\n' "$1" >"$tmp/git"
  chmod +x "$tmp/git"
  : >"$tmp/output"
  (cd "${2:-.}" && PATH="$tmp:$PATH" EVENT=pull_request BASE=base HEAD=head \
    GITHUB_OUTPUT="$tmp/output" bash "${flags[@]}" "$tmp/step.sh") >/dev/null 2>&1
}

fail() {
  echo "FAIL: $1" >&2
  failed=1
}

run_step 'exit 128' && fail "a failed git diff passes the step"

run_step 'echo LICENSE' || fail "a diff that works fails the step"
grep -qx 'go=false' "$tmp/output" || fail "an unrelated change doesn't write go=false"
run_step 'echo go.mod' || fail "a diff that works fails the step"
grep -qx 'go=true' "$tmp/output" || fail "a go.mod change doesn't write go=true"

mkdir -p "$tmp/broken/scripts"
printf '#!/bin/sh\nexit 1\n' >"$tmp/broken/scripts/changed-areas.sh"
chmod +x "$tmp/broken/scripts/changed-areas.sh"
run_step 'echo go.mod' "$tmp/broken" && fail "a failed mapping script passes the step"

exit "$failed"
