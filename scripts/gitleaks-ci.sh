#!/usr/bin/env bash
# The CI secret scan (gitleaks.yml). Two things went wrong once, silently: the
# container user didn't own the runner's workspace, so git refused it with
# "dubious ownership", and gitleaks then scanned 0 commits and reported no
# leaks. Trusting the workspace fixes the first. Refusing a scan during which
# git reported an error, or one that read no commits, means a repeat can't pass
# unseen.
#
# The walk starts at HEAD as well as every branch and tag. On a pull request
# the checkout is detached on a merge commit nothing else reaches, so without
# HEAD the pull request's own commits go unread.
set -uo pipefail

# Set through the environment, so nothing is written to a $HOME the container's
# user may not own. git reads it as command-line config.
export GIT_CONFIG_COUNT=1
export GIT_CONFIG_KEY_0=safe.directory
export GIT_CONFIG_VALUE_0="${GITHUB_WORKSPACE:-$PWD}"

out=$(gitleaks git --redact --no-banner --log-opts="HEAD --branches --tags" . 2>&1)
status=$?
printf '%s\n' "$out"

if [ "$status" -ne 0 ]; then
  exit "$status"
fi

# gitleaks logs each line git writes to stderr as a "[git]" error and can still
# exit 0, having read part of the history or none of it. The lines it knows are
# harmless, such as a skipped rename detection, are logged without that tag.
# Matched as fixed text, since the log's colour codes surround it.
if grep -qF '[git] ' <<<"$out"; then
  echo "git reported an error during the scan, so the history may not all be read" >&2
  exit 1
fi

if ! printf '%s\n' "$out" | grep -Eq '[1-9][0-9]* commits scanned'; then
  echo "gitleaks scanned nothing: no commit count above zero in its log" >&2
  exit 1
fi
