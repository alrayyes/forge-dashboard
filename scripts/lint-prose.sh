#!/usr/bin/env bash
# Holds the prose this repository owns to house style.
#
# One script rather than a block in the workflow and a copy in the hook, so
# the hook and CI cannot end up checking different files or disagreeing about
# what is worth failing on.
#
# Not under .github/ despite the workflow that calls it too. A git hook is the
# main caller, and filing hook infrastructure under .github/ is what suggests
# it only runs in CI.
set -uo pipefail

cd "$(dirname "$0")/.."

# One place decides how Vale runs, binary or pinned image: scripts/vale.sh.
vale() { scripts/vale.sh "$@"; }

# Vale ships no opinions of its own; the styles it checks against are
# downloaded rather than committed. Without them it reports nothing at all and
# exits 0, which reads exactly like a pass.
styles_present() { [ -d styles/Google ] && [ -d styles/proselint ]; }

# The download fails now and then, and one miss must not read as bad prose.
if ! styles_present; then
  echo "Fetching Vale's style packages"
  tries=5
  delay=${VALE_SYNC_DELAY:-5}
  for ((try = 1; try <= tries; try++)); do
    if vale sync && styles_present; then
      break
    fi
    if [ "$try" -eq "$tries" ]; then
      echo "Couldn't download Vale's style packages after $tries tries" >&2
      exit 1
    fi
    echo "Download failed, trying again in ${delay}s"
    sleep "$delay"
    delay=$((delay * 2))
  done
fi

# The prose this repository wrote. A bare `vale .` also reads the generated
# changelog and the README of every downloaded style package, and holds all of
# them to house rules they were never written to. openspec/changes/** and
# openspec/specs/** are excluded for the same reason .claude/** is: OpenSpec's
# own template, not this repo's prose — its required "### Requirement: <Name>"
# and "#### Scenario: <Name>" headings trip Google.Colons on every one of
# them, and the technical vocabulary (groupBy, bundler, globals) isn't
# something to keep re-arguing with a spell checker on every future change.
files=$(git ls-files '*.md' | grep -v '^CHANGELOG.md$' | grep -v '^\.claude/' | grep -v '^openspec/changes/' | grep -v '^openspec/specs/')

echo "Checking:"
echo "$files"

# VALE_REPORT is where CI wants a copy for the job summary. Locally there is
# nowhere to put one, and the terminal already has it.
# shellcheck disable=SC2086
vale --output=line $files | tee "${VALE_REPORT:-/dev/null}"

# Errors are the tier worth failing on — a misspelt product name, or a term
# this repository has already decided how to spell. Warnings are advice, and
# style advice that blocks a commit teaches people to skip the hooks.
#
# Decided by a second run rather than by reading the output above: the line
# format prints file, position, rule and message and no severity at all, so
# grepping it for ":error:" matched nothing and this could not fail however
# wrong the prose was.
# shellcheck disable=SC2086
if ! vale --minAlertLevel=error --output=line $files >/dev/null; then
  echo "Vale reported errors"
  exit 1
fi
