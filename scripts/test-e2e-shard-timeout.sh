#!/usr/bin/env bash
# A shard cancelled by its job timeout used to end at "The operation was
# canceled." with nothing saying it ran out of time (#4734). This checks the
# e2e-shard job records its start, runs scripts/e2e-shard-cancelled.sh on
# cancelled(), and passes it the job's id, a token and the same limit as its
# timeout-minutes. It also runs the script against a stub gh: a timeout names
# the limit, a newer push (cancelled well before the limit) must not claim one,
# and without the job's own start time a short step time proves nothing.
set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")/.."

failed=0
fail() {
  echo "FAIL: $1"
  failed=1
}

ci=.github/workflows/ci.yml
script=scripts/e2e-shard-cancelled.sh

# The e2e-shard job block: from its key to the next job at the same indent.
job=$(awk '/^  e2e-shard:/{f=1; print; next} f && /^  [a-z0-9_-]+:/{exit} f' "$ci")
[ -n "$job" ] || fail "$ci has no e2e-shard job"

limit=$(printf '%s\n' "$job" | sed -n 's/^    timeout-minutes: \([0-9]*\).*/\1/p' | head -n1)
[ -n "$limit" ] || fail "the e2e-shard job has no timeout-minutes"

printf '%s\n' "$job" | grep -q 'E2E_SHARD_STARTED=' || fail "the e2e-shard job doesn't record its start time"
printf '%s\n' "$job" | grep -q "if: \${{ cancelled() }}" || fail "the e2e-shard job has no step on cancelled()"
printf '%s\n' "$job" | grep -q "$script" || fail "the e2e-shard job doesn't run $script"
if [ -n "$limit" ]; then
  printf '%s\n' "$job" | grep -Eq "LIMIT_MINUTES: \"?$limit\"?\$" ||
    fail "the cancelled step's LIMIT_MINUTES doesn't match timeout-minutes ($limit)"
fi

printf '%s\n' "$job" | grep -qF 'JOB_ID: ${{ job.check_run_id }}' ||
  fail "the cancelled step isn't given the job's id"
printf '%s\n' "$job" | grep -qF 'GH_TOKEN: ${{ github.token }}' ||
  fail "the cancelled step isn't given a token to look the job up with"

# Order: the start is recorded by the first step (before checkout, so the
# elapsed time covers the whole job but the pull), and the cancelled step comes
# after the step that runs the tests.
names=$(printf '%s\n' "$job" | sed -n '/^    steps:/,$p' | grep -E '^      - (name|uses|run):' | sed 's/^      - //')
first=$(printf '%s\n' "$names" | head -n1)
case "$first" in *"record when this shard started"*) ;; *) fail "the start isn't recorded by the e2e-shard job's first step: $first" ;; esac
tests_at=$(printf '%s\n' "$names" | grep -n "run this shard's journey tests" | cut -d: -f1 | head -n1)
cancel_at=$(printf '%s\n' "$names" | grep -n "say why a cancelled shard" | cut -d: -f1 | head -n1)
if [ -z "$tests_at" ] || [ -z "$cancel_at" ] || [ "$cancel_at" -le "$tests_at" ]; then
  fail "the cancelled step doesn't come after the step that runs the tests"
fi

[ -x "$script" ] || fail "$script is missing or not executable"

if [ -x "$script" ]; then
  # A gh that answers only for this job, with the start time in
  # GH_STUB_STARTED_AT, and fails when that is empty.
  stub=$(mktemp -d)
  trap 'rm -rf "$stub"' EXIT
  cat >"$stub/gh" <<'STUB'
#!/usr/bin/env bash
case "$*" in "api repos/owner/repo/actions/jobs/42 "*) ;; *) exit 2 ;; esac
[ -n "${GH_STUB_STARTED_AT:-}" ] || exit 1
echo "$GH_STUB_STARTED_AT"
STUB
  chmod +x "$stub/gh"
  now=1800000000
  iso() { date -u -d "@$1" +%Y-%m-%dT%H:%M:%SZ; }

  run() { # STARTED value, gh's started_at (empty: the lookup fails)
    local summary=$stub/summary
    : >"$summary"
    PATH="$stub:$PATH" GH_STUB_STARTED_AT="$2" GITHUB_REPOSITORY=owner/repo JOB_ID=42 \
      SHARD=3 SHARD_TOTAL=6 LIMIT_MINUTES=10 STARTED="$1" NOW=$now \
      GITHUB_STEP_SUMMARY="$summary" "$script" 2>&1 || echo "SCRIPT FAILED"
    cat "$summary"
  }
  ran() { # elapsed seconds since the job started, seconds lost before the first step
    run $((now - $1 + $2)) "$(iso $((now - $1)))"
  }
  blind() { # seconds since the first step; the job's start can't be looked up
    run $((now - $1)) ""
  }
  timed_out() { # case, output
    case "$2" in *"SCRIPT FAILED"*) fail "$1: the script fails: $2" ;; esac
    case "$2" in *"::error"*"shard 3/6"*"10 minute"*"CONTRIBUTING.md"*) ;; *) fail "$1: no timeout annotation: $2" ;; esac
    case "$2" in *"**e2e shard 3/6 hit the 10 minute limit"*) ;; *) fail "$1: the job summary doesn't say the shard hit the limit: $2" ;; esac
  }
  pushed() { # case, output
    case "$2" in *"SCRIPT FAILED"*) fail "$1: the script fails: $2" ;; esac
    case "$2" in *"hit the"* | *"::error"*) fail "$1: claims a timeout: $2" ;; esac
    case "$2" in *"::notice"*"not the timeout"*) ;; *) fail "$1: isn't reported as not a timeout: $2" ;; esac
  }
  unknown() { # case, output
    case "$2" in *"SCRIPT FAILED"*) fail "$1: the script fails: $2" ;; esac
    case "$2" in *"hit the"* | *"::error"*) fail "$1: claims a timeout: $2" ;; esac
    case "$2" in *"not the timeout"*) fail "$1: rules out a timeout it can't rule out: $2" ;; esac
    case "$2" in *"::notice"*"cause is unknown"*"maximum execution time"*) ;; *) fail "$1: doesn't say how to find the cause: $2" ;; esac
  }

  # Run 46704297737: 134 seconds went on the container before the first step,
  # so the steps had run 7m46s when the job hit 10 minutes.
  timed_out "a slow container start" "$(ran 600 134)"
  timed_out "a cancel just inside the grace window" "$(ran 590 25)"
  pushed "a cancel at 9 minutes" "$(ran 540 25)"
  pushed "a cancel after 2 minutes" "$(ran 120 25)"
  timed_out "a missing step start with a known job start" "$(run "" "$(iso $((now - 600)))")"

  # The lookup fails: the step time only counts from the first step, so it can
  # prove a timeout but never rule one out.
  timed_out "no job start, steps at the limit" "$(blind 565)"
  unknown "no job start, steps well under the limit" "$(blind 466)"
  unknown "a job start that isn't a time" "$(run $((now - 466)) null)"
  unknown "no start at all" "$(run "" "")"
  # A start that isn't a number must not abort the step: claim nothing.
  unknown "a non-numeric step start" "$(run oops "")"
fi

exit "$failed"
