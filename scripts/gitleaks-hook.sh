#!/usr/bin/env bash
# The pre-commit secret scan: gitleaks over the index, in the image named as the
# argument (lefthook.yml holds the pin).
#
# That's the index git is about to commit, which for `git commit -a` and
# `git commit <path>` is a temporary one named in GIT_INDEX_FILE. A container
# gets neither the variable nor, for an index outside the git directory, the
# file, so both are passed in.
#
# In a linked worktree or a submodule .git is a file pointing at a git
# directory, by an absolute path or a relative one, which mounting the tree
# alone leaves out. So the tree and the git directories are mounted read-only
# at their host paths, and either kind of pointer resolves as it does outside.
#
# A finding prints as its rule, file and line (gitleaks-finding.tmpl) and
# nothing else. --verbose would print the source around it, which can hold
# another secret. There's no commit count to check: a staged scan always logs 0.
set -euo pipefail

image=${1:?usage: gitleaks-hook.sh <gitleaks image>}
tree=$(git rev-parse --show-toplevel)
gitdir=$(git rev-parse --path-format=absolute --git-dir)
common=$(git rev-parse --path-format=absolute --git-common-dir)
# Honours GIT_INDEX_FILE, and answers the ordinary index without it.
index=$(git rev-parse --path-format=absolute --git-path index)

# git and Docker would both accept a missing file, and the scan would pass over
# an empty index.
if [ ! -f "$index" ]; then
  echo "no index to scan at $index" >&2
  exit 1
fi

exec "$(dirname "${BASH_SOURCE[0]}")/hook-docker.sh" run --rm \
  -v "$tree:$tree:ro" -w "$tree" \
  -v "$gitdir:$gitdir:ro" -v "$common:$common:ro" \
  -v "$index:$index:ro" -e "GIT_INDEX_FILE=$index" \
  --entrypoint "$tree/scripts/gitleaks-scan.sh" \
  "$image" --staged --report-format template \
  --report-template "$tree/scripts/gitleaks-finding.tmpl" \
  --report-path - .
