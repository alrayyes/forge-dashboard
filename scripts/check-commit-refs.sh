#!/usr/bin/env bash
# A commit message's trailing footer block may name a ticket only to close it.
# release-please reads the footers of a commit: the trailing lines, blank lines
# allowed between them, that each look like `Token: value` or `Token #N`. It
# renders a footer line `Token #N` or `Token: #N` (N all digits, nothing after,
# no spaces in the token) as ", closes #N" in the release notes, whatever the
# token (`Refs #N` included), and GitHub then closes the ticket when the release
# pull request merges. The action this repo pins (release-please-action 5.0.0,
# which bundles release-please 17.6) predates the fix in release-please 17.11
# that writes ", refs" instead, so a partial change has to keep its ticket out
# of the commit message: put `Refs #N` in the pull request description, which
# release-please never reads. Prose mentions, a `#N` in the subject, a `Refs #N`
# above a prose line, `Refs #1, #2`, `Refs owner/repo#5` and `Related to #5`
# render nothing, so they pass. Use one `Closes #N` per line: `Closes #1, #2`
# renders nothing and closes nothing.
#
#   check-commit-refs.sh text            a message on stdin
#   check-commit-refs.sh message FILE    the commit-msg hook
#   check-commit-refs.sh range BASE HEAD every commit BASE..HEAD
#
# Commits by a bot (`[bot]` in the author email) and merge commits are skipped.
set -euo pipefail

# Reads one message on stdin. Walks up from the end over the footer block (blank
# lines allowed between footers, the subject never one) and prints each
# `Token #N` or `Token: #N` line whose token is not Closes, Fixes or Resolves.
# Fails if there is one.
offences() {
  local found
  found=$(
    awk '
      { sub(/\r$/, ""); line[NR] = $0 }
      END {
        footer = "^(BREAKING[ -]CHANGE: |[^[:space:]:!()]+(\\([^)]*\\))?!?(: *| #))"
        ticket = "^[^[:space:]:!()]+(: *| )#[0-9]+$"
        for (i = NR; i >= 2; i--) {
          if (line[i] ~ /^[ \t]*$/) continue
          if (line[i] !~ footer) break
          if (line[i] !~ ticket) continue
          match(line[i], /^[^[:space:]:!()]+/)
          token = tolower(substr(line[i], 1, RLENGTH))
          if (token ~ /^(close[sd]?|fix(e[sd])?|resolve[sd]?)$/) continue
          print line[i]
          bad = 1
        }
        exit bad
      }
    '
  ) || true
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
    if ! lines=$(sed -e '/^# -* >8 -*$/,$d' -e '/^#/d' "$1" | offences); then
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
