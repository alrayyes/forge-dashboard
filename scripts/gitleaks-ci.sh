#!/usr/bin/env bash
# The CI secret scan (gitleaks.yml). Two things went wrong once, silently: the
# container user didn't own the runner's workspace, so git refused it with
# "dubious ownership", and gitleaks then scanned 0 commits and reported no
# leaks. gitleaks-scan.sh trusts the workspace and fails a scan during which
# git reported an error; refusing one that read no commits, here, means a
# repeat can't pass unseen.
#
# The walk starts at HEAD as well as every branch and tag. On a pull request
# the checkout is detached on a merge commit nothing else reaches, so without
# HEAD the pull request's own commits go unread.
set -uo pipefail

out=$("$(dirname "${BASH_SOURCE[0]}")/gitleaks-scan.sh" --log-opts="HEAD --branches --tags" . 2>&1)
status=$?
printf '%s\n' "$out"

if [ "$status" -ne 0 ]; then
  exit "$status"
fi

if ! printf '%s\n' "$out" | grep -Eq '[1-9][0-9]* commits scanned'; then
  echo "gitleaks scanned nothing: no commit count above zero in its log" >&2
  exit 1
fi
