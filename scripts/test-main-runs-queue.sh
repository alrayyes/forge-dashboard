#!/usr/bin/env bash
# Runs on main queue instead of replacing each other. GitHub keeps one pending
# run per concurrency group unless it says `queue: max`, so a burst of merges
# cancelled main's waiting runs without starting a job (#1128). A static check,
# since a burst can't be staged here. Every workflow a push triggers, with a
# top-level concurrency block, carries one of two shapes: never cancel and
# `queue: max`, or cancel and replace everywhere but main. GitHub rejects
# `queue: max` with `cancel-in-progress: true`, so in the second shape both
# follow the ref. ROOT overrides the tree checked.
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
  if [ "$cancel" = false ] && [ "$queue" = max ]; then
    continue
  fi
  if [ "$cancel" = "$cancel_unless_main" ] && [ "$queue" = "$queue_on_main" ]; then
    continue
  fi
  fail "$f can cancel a run on main: cancel-in-progress is '$cancel', queue is '$queue'"
done

exit "$failed"
