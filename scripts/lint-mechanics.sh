#!/usr/bin/env bash
# Grammar, spelling and the phonetic article, over the prose this repository
# owns. The tier with a right answer, so it fails rather than advises.
#
# Runs ghcr.io/alrayyes/ltex-cli-plus, the same image in the pre-push hook as in
# CI. A machine needs docker and nothing else. The image is pinned once, in
# .github/ltex/Dockerfile, which the dependency bot reads, so the hook and the
# pipeline can't check against different versions.
#
# With arguments (the pre-push hook passes the pushed files), only the pushed
# Markdown is checked: ltex starts a JVM, and a push with no prose should not
# pay for it. A push that includes .ltex.json or this script checks the whole
# tree, since either can change what every document is held to. With no
# arguments (CI, bun run lint:mechanics) everything is checked.
set -uo pipefail

cd "$(dirname "$0")/.."

# Which files to check: the whole tree on a bare run, or when the push
# changes what every document is held to; otherwise only the pushed Markdown
# that still exists (a deleted file is in the push list but not on disk).
whole=true
if [ $# -gt 0 ]; then
  whole=false
  for f in "$@"; do
    case "$f" in
      .ltex.json | scripts/lint-mechanics.sh | .github/ltex/Dockerfile) whole=true ;;
    esac
  done
fi

if [ "$whole" = true ]; then
  candidates=$(git ls-files '*.md')
else
  candidates=$(for f in "$@"; do
    case "$f" in *.md) [ -f "$f" ] && echo "$f" ;; esac
  done)
fi

# CHANGELOG.md is written by the release job; correcting it is not this
# script's business. openspec/changes/** and openspec/specs/** excluded for
# the same reason as scripts/lint-prose.sh: OpenSpec's own content, not this
# repo's house style — American spelling throughout (this repo runs British)
# and technical vocabulary (groupBy, globals) neither dictionary knows.
files=$(echo "$candidates" | grep -v '^CHANGELOG.md$' | grep -v '^\.claude/' | grep -v '^openspec/changes/' | grep -v '^openspec/specs/')

if [ -z "$files" ]; then
  echo "No Markdown in this push for ltex to check."
  exit 0
fi

# Where ltex-cli-plus is already on PATH, as inside its image, it runs as it is.
# Anywhere else the image runs under docker.
if command -v ltex-cli-plus >/dev/null 2>&1; then
  run_ltex() { ltex-cli-plus "$@"; }
elif command -v docker >/dev/null 2>&1; then
  image=$(grep -oE -m 1 'ghcr\.io/alrayyes/ltex-cli-plus:[^[:space:]]+@sha256:[0-9a-f]{64}' .github/ltex/Dockerfile)
  if [ -z "$image" ]; then
    echo "no ltex-cli-plus image in .github/ltex/Dockerfile" >&2
    exit 1
  fi
  # Pulled first, so a download that fails is named and never read as a prose
  # finding.
  if ! docker image inspect "$image" >/dev/null 2>&1 && ! docker pull "$image"; then
    echo "could not pull $image" >&2
    exit 1
  fi
  ltex_name="ltex-$$"
  run_ltex() {
    scripts/hook-docker.sh run --rm --name "$ltex_name" --user "$(id -u):$(id -g)" -v "$PWD:/work:ro" -w /work --entrypoint /usr/local/bin/ltex-cli-plus "$image" "$@"
  }
else
  echo "lint-mechanics needs docker, or ltex-cli-plus on PATH" >&2
  exit 1
fi

echo "Checking:"
echo "$files"

# A hung ltex says nothing until the job limit kills the whole job, taking the
# log with it. So the run is bounded here: at the deadline the JVM is asked for
# a thread dump (SIGQUIT), the machine's load and memory are printed, and the
# script fails with all of it in the log. The default leaves a normal run plenty
# of room and still ends inside the CI job's limit.
LIMIT=${LTEX_TIMEOUT:-200}
if ! [[ "$LIMIT" =~ ^[1-9][0-9]*$ ]]; then
  echo "LTEX_TIMEOUT must be a whole number of seconds above zero: got '$LIMIT'" >&2
  exit 2
fi

# One ltex run over the whole tree stops finishing somewhere past 120 files
# (#7873), so the files go in batches, each file in exactly one.
check_files() {
  local status=0 f
  local batch=()
  flush() {
    [ ${#batch[@]} -eq 0 ] && return
    run_ltex --client-configuration=.ltex.json "${batch[@]}" || status=$?
    batch=()
  }
  while IFS= read -r f; do
    batch+=("$f")
    [ ${#batch[@]} -ge 50 ] && flush
  done <<<"$files"
  flush
  return "$status"
}

marker=$(mktemp)
log=$(mktemp)
pid=
watchdog=

# Signals the whole process group, so they reach the JVM behind the launcher.
signal_ltex() {
  kill "-$1" -- "-$pid" 2>/dev/null
}

stop_container() {
  # The docker client dying leaves the container running.
  [ -z "${ltex_name:-}" ] || docker rm -f "$ltex_name" >/dev/null 2>&1
}

cleanup() {
  # Still running only if this script was interrupted.
  if [ -n "$pid" ] && signal_ltex KILL; then stop_container; fi
  if [ -n "$watchdog" ]; then kill -- "-$watchdog" 2>/dev/null; fi
  rm -f "$marker" "$log"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

# Job control gives each background job its own process group, and leaves
# SIGQUIT at its default: a plain background job would start with it ignored.
set -m

# The output goes to a file, not straight to the caller's pipe: a server whose
# console write blocks never finishes. It is printed afterwards.
check_files >"$log" 2>&1 &
pid=$!

(
  sleep "$LIMIT"
  signal_ltex 0 || exit 0
  echo timeout >"$marker"
  {
    echo "ltex did not finish within ${LIMIT}s, so it is being stopped."
    echo "Machine state at the deadline:"
    nproc 2>/dev/null | sed 's/^/  cpus: /'
    sed 's/^/  loadavg: /' /proc/loadavg 2>/dev/null
    grep -E '^(MemTotal|MemAvailable|SwapFree):' /proc/meminfo 2>/dev/null | sed 's/^/  /'
    for f in /sys/fs/cgroup/memory.max /sys/fs/cgroup/memory.current; do
      [ -r "$f" ] && echo "  $f: $(cat "$f")"
    done
    echo "Requesting a thread dump from the JVM:"
  } >&2
  signal_ltex QUIT
  sleep 5
  signal_ltex KILL
  stop_container
) &
watchdog=$!

wait "$pid" 2>/dev/null
status=$?
if [ -s "$marker" ]; then
  # Let the watchdog finish: it kills what is left and removes the container.
  wait "$watchdog" 2>/dev/null
else
  # The whole group, or its sleep outlives it holding the output pipe open.
  kill -- "-$watchdog" 2>/dev/null
  wait "$watchdog" 2>/dev/null
fi
watchdog=

# The end of the log, which is where a thread dump is.
show() {
  [ -s "$log" ] || return 0
  total=$(wc -l <"$log")
  if [ "$total" -gt "$1" ]; then
    echo "ltex output (truncated, $((total - $1)) lines omitted):"
  else
    echo "ltex output:"
  fi
  tail -n "$1" "$log"
}

if [ -s "$marker" ]; then
  show 1000
  echo "ltex hung: see the machine state and thread dump above" >&2
  exit 1
fi

# ltex-cli-plus exits 3 when it finds something, not 1. Testing for a specific
# code would pass a failing document, so this tests for non-zero.
if [ "$status" -ne 0 ]; then
  show 1000
  echo "ltex found grammar or spelling problems (exit $status)" >&2
  exit 1
fi

show 20
