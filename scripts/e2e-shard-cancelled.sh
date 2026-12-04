#!/usr/bin/env bash
# Runs when an e2e shard is cancelled. Actions cancels a job for two reasons
# and gives the same log ending for both: the job's timeout-minutes, or a newer
# push cancelling the run (concurrency). Only the first means the split is
# stale, so tell them apart by how long the job ran: a timeout fires at the
# limit, a push cancel comes whenever the push does.
#
# No context holds the job's start time, so ask the API for the job's
# started_at. A public repository answers that without the actions permission.
# The start the first step records is the fallback only: it leaves out the
# container setup, which has taken over two minutes (run 46704297737). So it
# can show that a job hit the limit, never that it didn't.
#
# Env: SHARD, SHARD_TOTAL, LIMIT_MINUTES, STARTED (the first step's epoch
# seconds, may be empty), GITHUB_REPOSITORY, JOB_ID, GH_TOKEN (for gh), NOW
# (epoch seconds, defaults to the clock).
set -euo pipefail

now=${NOW:-$(date +%s)}
limit=$((LIMIT_MINUTES * 60))
label="shard ${SHARD}/${SHARD_TOTAL}"
summary=${GITHUB_STEP_SUMMARY:-/dev/null}

# Prints the job's start in epoch seconds, or fails.
job_start() {
  local at
  [ -n "${JOB_ID:-}" ] || return 1
  at=$(timeout 30 gh api "repos/${GITHUB_REPOSITORY}/actions/jobs/${JOB_ID}" --jq .started_at) || return 1
  case "$at" in [0-9][0-9][0-9][0-9]-*T*) date -d "$at" +%s ;; *) return 1 ;; esac
}

unknown() {
  local msg="e2e $label was cancelled$1, so the cause is unknown. A timeout leaves an annotation saying the job exceeded the maximum execution time."
  echo "::notice::$msg"
  echo "$msg" >>"$summary"
  exit 0
}

# slack: how far under the limit still counts as the timeout. From the job's
# own start it only covers clock differences. From the first step it also
# covers a quick container setup; a push landing in that window is called a
# timeout, and the cost is one look at the durations.
if start=$(job_start); then
  exact=true
  slack=15
else
  exact=false
  slack=40
  start=${STARTED:-}
  case "$start" in
  '' | *[!0-9]*) unknown "; no start time is available" ;;
  esac
fi

elapsed=$((now - start))
shown="$((elapsed / 60))m$((elapsed % 60))s"

if [ "$elapsed" -ge $((limit - slack)) ]; then
  msg="e2e $label hit the ${LIMIT_MINUTES} minute limit after $shown. The split is stale or the suite needs another shard: see the e2e shard split in CONTRIBUTING.md."
  echo "::error title=e2e shard timed out::$msg"
  echo "**$msg**" >>"$summary"
elif [ "$exact" = true ]; then
  msg="e2e $label was cancelled after $shown, under the ${LIMIT_MINUTES} minute limit: not the timeout, usually a newer push."
  echo "::notice::$msg"
  echo "$msg" >>"$summary"
else
  unknown " $shown after its first step; the job's own start couldn't be looked up and container setup isn't in that time"
fi
