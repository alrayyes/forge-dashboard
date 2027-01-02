#!/usr/bin/env bash
# How runs on main share a concurrency group. A static check, since a burst of
# merges can't be staged here. A running run on main is never cancelled: its
# "ci result" would end red (#1128). ci.yml cancels only off main and has no
# `queue`, so one run on main runs and one waits, and a newer merge replaces
# the waiting one before it starts a job. A queue of every run fell hours behind
# (#9390). Every other push-triggered workflow with a top-level concurrency
# block runs each push: never cancel and `queue: max`, or cancel only off main
# and `queue` following the ref, since GitHub rejects `queue: max` with
# `cancel-in-progress: true`. ROOT overrides the tree checked.
set -euo pipefail

cd "${ROOT:-$(dirname "${BASH_SOURCE[0]}")/..}"

cancel_unless_main="\${{ github.ref != 'refs/heads/main' }}"
queue_on_main="\${{ github.ref == 'refs/heads/main' && 'max' || 'single' }}"

failed=0
fail() {
  echo "FAIL: $1"
  failed=1
}

# The value of a key in the top-level concurrency block, empty when absent.
setting() {
  awk -v key="  $2: " '
    /^concurrency:/ {on = 1; next}
    on && /^[^ #]/ {exit}
    on && index($0, key) == 1 {print substr($0, length(key) + 1)}
  ' "$1"
}

for f in .github/workflows/*.yml; do
  grep -q '^  push:' "$f" || continue
  grep -q '^concurrency:' "$f" || continue
  cancel=$(setting "$f" cancel-in-progress)
  queue=$(setting "$f" queue)
  if [ "$f" = .github/workflows/ci.yml ]; then
    if [ "$cancel" != "$cancel_unless_main" ] || [ -n "$queue" ]; then
      fail "$f must cancel only off main and set no queue: cancel-in-progress is '$cancel', queue is '$queue'"
    fi
    continue
  fi
  if [ "$cancel" = false ] && [ "$queue" = max ]; then
    continue
  fi
  if [ "$cancel" = "$cancel_unless_main" ] && [ "$queue" = "$queue_on_main" ]; then
    continue
  fi
  fail "$f can drop a run on main: cancel-in-progress is '$cancel', queue is '$queue'"
done

exit "$failed"
