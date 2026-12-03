#!/usr/bin/env bash
# The pre-commit secret scan: gitleaks over the index, in the image named as the
# argument (lefthook.yml holds the pin).
#
# In a linked worktree .git is a file pointing into the main checkout's git
# directory, which mounting the worktree alone leaves out. So the common git
# directory is mounted too, read-only, at the path that file names.
#
# --verbose prints each finding with its file and line; the value stays
# redacted. There's no commit count to check: a staged scan always logs 0.
set -euo pipefail

image=${1:?usage: gitleaks-hook.sh <gitleaks image>}
tree=$(git rev-parse --show-toplevel)
common=$(git rev-parse --path-format=absolute --git-common-dir)

exec "$(dirname "${BASH_SOURCE[0]}")/hook-docker.sh" run --rm \
  -v "$tree:/repo" -w /repo \
  -v "$common:$common:ro" \
  --entrypoint /repo/scripts/gitleaks-scan.sh \
  "$image" --staged --verbose .
