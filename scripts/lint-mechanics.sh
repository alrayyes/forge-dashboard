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
  run_ltex() {
    scripts/hook-docker.sh run --rm --user "$(id -u):$(id -g)" -v "$PWD:/work:ro" -w /work --entrypoint /usr/local/bin/ltex-cli-plus "$image" "$@"
  }
else
  echo "lint-mechanics needs docker, or ltex-cli-plus on PATH" >&2
  exit 1
fi

echo "Checking:"
echo "$files"

# One ltex run over the whole tree stops finishing somewhere past 120 files
# (#7873), so the files go in batches, each file in exactly one.
status=0
batch=()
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

# ltex-cli-plus exits 3 when it finds something, not 1. Testing for a specific
# code would pass a failing document, so this tests for non-zero.
if [ $status -ne 0 ]; then
  echo "ltex found grammar or spelling problems (exit $status)" >&2
  exit 1
fi
