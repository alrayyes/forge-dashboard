#!/usr/bin/env bash
# The release archives and both container images ship THIRD-PARTY-NOTICES.md:
# they carry a CC BY-SA logo whose credit the built app drops (#7844). A static
# check, since an archive can't be built in this job; ci.yml's docker job also
# reads the file out of the image it builds. ROOT points it at another tree.
set -euo pipefail

cd "${ROOT:-$(dirname "${BASH_SOURCE[0]}")/..}"

notices=THIRD-PARTY-NOTICES.md
failed=0
fail() {
  echo "FAIL: $1"
  failed=1
}

# The lines of one top-level key of .goreleaser.yml.
section() {
  awk -v key="$1:" '/^[^ #]/ { on = ($1 == key) } on' .goreleaser.yml
}

# How many entries of a section list the notices under the given key.
listing() {
  section "$1" | awk -v key="$2:" -v want="$notices" '
    /^    [^ ]/ { on = ($1 == key) }
    on && $1 == "-" && $2 == want { n++ }
    END { print n + 0 }'
}

entries() {
  section "$1" | grep -c '^  - ' || true
}

# A COPY of the notices in the last stage, the one that becomes the image.
final_stage_copies() {
  awk -v want="$notices" '
    $1 == "FROM" { found = 0 }
    $1 == "COPY" && $2 == want { found = 1 }
    END { exit !found }' "$1"
}

[ -f "$notices" ] || fail "$notices does not exist"

for pair in archives:files dockers:extra_files; do
  name=${pair%:*}
  key=${pair#*:}
  total=$(entries "$name")
  have=$(listing "$name" "$key")
  if [ "$total" -eq 0 ] || [ "$have" -ne "$total" ]; then
    fail ".goreleaser.yml: $have of $total $name entries list $notices under $key"
  fi
done

for dockerfile in Dockerfile Dockerfile.release; do
  final_stage_copies "$dockerfile" || fail "$dockerfile does not COPY $notices into the image"
done

# *.md is ignored, so the source build needs the exception after that line.
awk -v want="!$notices" '
  $0 == "*.md" { found = 0 }
  $0 == want { found = 1 }
  END { exit !found }' .dockerignore || fail ".dockerignore keeps $notices out of the build context"

exit "$failed"
