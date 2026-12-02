#!/usr/bin/env bash
# A commit message may name a ticket only to close it. release-please renders
# every `#N` in a commit body after the subject as ", closes #N" in the release
# notes, whatever the footer said (`Refs #N` included), and GitHub closes the
# ticket when the release pull request merges. The action this repo pins
# (release-please-action 5.0.0, which bundles release-please 17.6) predates the
# fix in release-please 17.11 that writes ", refs" instead, so a partial change
# has to keep its ticket out of the commit message: put `Refs #N` in the pull
# request description, which release-please never reads.
#
#   check-commit-refs.sh text            a message on stdin
#   check-commit-refs.sh message FILE    the commit-msg hook
#   check-commit-refs.sh range BASE HEAD every commit BASE..HEAD
#
# Commits by a bot (`[bot]` in the author email) and merge commits are skipped.
# Allowed: a `#N` in the subject (the pull request number a squash adds), and
# `Closes`/`Fixes`/`Resolves #N` lines, which are meant to close.
set -euo pipefail

# Reads one message on stdin. Prints each body line that still names a ticket
# once the subject, git's comment lines and the closing clauses are gone, and
# fails if there is one.
offences() {
  local found
  found=$(
    tail -n +2 |
      sed -e '/^#/d' |
      sed -E \
        -e 's/\b(close[sd]?|fix(e[sd])?|resolve[sd]?):?[[:space:]]+([[:alnum:]_.-]+\/[[:alnum:]_.-]+)?#[0-9]+(,?[[:space:]]+(and[[:space:]]+)?([[:alnum:]_.-]+\/[[:alnum:]_.-]+)?#[0-9]+)*//Ig' |
      grep -E '#[0-9]+' || true
  )
  if [ -n "$found" ]; then
    printf '%s\n' "$found"
    return 1
  fi
}

explain() {
  echo "  $1" >&2
  echo "  names a ticket without closing it. release-please would write that as" >&2
  echo "  \"closes #N\" in the release notes and the release pull request would close it." >&2
  echo "  Put \`Refs #N\` in the pull request description instead, and keep the" >&2
  echo "  commit message to \`Closes #N\` for the change that finishes the ticket." >&2
}

mode=${1:-}
shift || true

case $mode in
  text)
    offences
    ;;
  message)
    if ! lines=$(offences <"$1"); then
      explain "$(head -n1 "$1")"
      printf '%s\n' "$lines" >&2
      exit 1
    fi
    ;;
  range)
    status=0
    for sha in $(git rev-list --no-merges --reverse "$1..$2"); do
      # Dependabot and release-please write the notes of what they bump or
      # release into the body, `#N` of someone else's repository included. Their
      # commits are not ours to reword, and they close nothing here.
      case $(git log -1 --format=%ae "$sha") in *'[bot]'*) continue ;; esac
      if ! lines=$(git log -1 --format=%B "$sha" | offences); then
        explain "${sha:0:7} $(git log -1 --format=%s "$sha")"
        printf '%s\n' "$lines" >&2
        status=1
      fi
    done
    exit "$status"
    ;;
  *)
    echo "usage: $0 text | message FILE | range BASE HEAD" >&2
    exit 2
    ;;
esac
