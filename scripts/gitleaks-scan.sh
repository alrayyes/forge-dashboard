#!/usr/bin/env bash
# `gitleaks git`, run inside the pinned image by the CI scan (gitleaks-ci.sh)
# and the pre-commit hook (gitleaks-hook.sh), so both judge it the same way.
# The arguments say what to scan.
#
# A git that refuses or fails doesn't change gitleaks' exit code: it can scan
# part of the history, or nothing, and report no leaks. So the workspace is
# trusted, since the container's user may not own it, and a scan during which
# git reported an error fails.
set -uo pipefail

# Set through the environment, so nothing is written to a $HOME the container's
# user may not own. git reads it as command-line config.
export GIT_CONFIG_COUNT=1
export GIT_CONFIG_KEY_0=safe.directory
export GIT_CONFIG_VALUE_0="${GITHUB_WORKSPACE:-$PWD}"

out=$(gitleaks git --redact --no-banner "$@" 2>&1)
status=$?
printf '%s\n' "$out"

if [ "$status" -ne 0 ]; then
  exit "$status"
fi

# gitleaks logs each line git writes to stderr as a "[git]" error. The lines it
# knows are harmless, such as a skipped rename detection, are logged without
# that tag. Matched as fixed text, since the log's colour codes surround it.
if grep -qF '[git] ' <<<"$out"; then
  echo "git reported an error during the scan, so not everything may have been read" >&2
  exit 1
fi
