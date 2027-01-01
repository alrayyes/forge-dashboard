#!/usr/bin/env bash
# One case per kind of path for changed-areas.sh (rules/ci.md: give the
# filter a test with one case per path). Each case is the changed files, then
# the areas expected to be true; every other area must be false.
set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")/.."

failed=0

check() {
  local want=" $1 " files=$2
  shift 2
  local got
  got=$(printf '%s\n' "$files" | scripts/changed-areas.sh | awk -F= '$2 == "true" { printf "%s ", $1 }')
  got=" ${got% } "
  # Compare as sorted sets so the order of areas doesn't matter.
  local want_sorted got_sorted
  want_sorted=$(tr ' ' '\n' <<<"$want" | sort | xargs)
  got_sorted=$(tr ' ' '\n' <<<"$got" | sort | xargs)
  if [ "$want_sorted" != "$got_sorted" ]; then
    echo "FAIL: [$files]"
    echo "  want: $want_sorted"
    echo "  got:  $got_sorted"
    failed=1
  fi
}

# Docs only: prose, nothing that builds or tests the app.
check "prose" "README.md"
check "prose" "docs/design/README.md"
# Help builds its pages from the docs.
check "web image e2e prose" "docs/why-a-repo-has-no-webhook.md"
check "prose" "styles/Vale/style.yml"
check "prose" ".github/vale/Dockerfile"
check "web prose" ".github/ltex/Dockerfile"
check "api prose" "docs/api/index.html"

# Go only.
check "go image e2e" "internal/forgejo/client.go"
check "go image e2e" "integration/forgejo_test.go"
check "go web image e2e" "go.mod"
# The format check covers every yml, so a config in yml is prose as well.
check "go image e2e prose" ".golangci.yml"
check "go image e2e prose" "internal/forgejo/README.md"
# The web type check reads types generated from the contract (#5182).
check "go web api image e2e prose" "api/openapi.yaml"
check "go" "scripts/build-reports.sh"
check "go" "scripts/test-build-reports.sh"

# Web only.
check "web image e2e" "web/src/lib/filters.ts"
# A unit test or a story is not part of the built app, so it skips the image and
# the browser run (#7753).
check "web" "web/src/lib/filters.test.ts"
check "web prose" "web/src/lib/ui/InfoButton.stories.svelte"
check "web image e2e prose" "web/src/lib/ui/InfoButton.svelte"
check "web image e2e" "tests/help.spec.ts"
check "web image e2e prose" "web/src/routes/(app)/+page.svelte"
check "web image e2e" "tests/dashboard.spec.ts"
# The generated table is checked by a Go test, so a change to it alone needs the
# Go job (#1437).
check "go web image e2e" "tests/generated/allowed-actions.json"
check "web image e2e" "biome.json"
check "web image e2e" "biome.grandfathered.jsonc"
check "web" "scripts/biome/import-layers.grit"
check "web image e2e prose" ".semgrep/svelte.yml"
# A script neither the build nor a browser job runs keeps its own tests, lint
# and type check, and skips the image and the end-to-end run (#5188).
check "web" "scripts/e2e-audit-csv.test.ts"
check "web" "scripts/check-release-type.sh"
check "web" "scripts/e2e-fixture/build.sh"
check "go" "scripts/memory-bench/seed.go"


# Every script the build or a browser job names must still run them, so the
# list in changed-areas.sh can't fall behind.
used=$(
  {
    cat Dockerfile playwright.config.ts lighthouserc.json web/package.json
    grep -E '"build(:web)?":' package.json
    git grep -h '\.\./scripts/' -- tests
    awk '/^  [a-z0-9-]+:$/ { job = $1 } job ~ /^(docker|e2e-shard|e2e|lighthouse|screenshots-script):$/' .github/workflows/ci.yml
  } | grep -vE '^[[:space:]]*(#|//)' |
    grep -oE 'scripts/[a-z0-9-]+(\.(sh|ts|js))?' |
    sed -E '/\.(sh|ts|js)$/!s/$/.ts/' | sort -u
)
[ -n "$used" ] || {
  echo "FAIL: found no scripts used by the build or the browser jobs"
  failed=1
}
for script in $used; do
  # A rename shows up as the new path only, so a caller left naming the old
  # one would otherwise skip the very jobs that break on it.
  [ -f "$script" ] || {
    echo "FAIL: $script is named by the build or a browser job but doesn't exist"
    failed=1
  }
  check "web image e2e" "$script"
done

# The prose jobs run these scripts, so editing one runs them (#884).
check "web prose" "scripts/lint-prose.sh"
check "web prose" "scripts/lint-mechanics.sh"
check "web prose" "scripts/vale.sh"
check "web prose" "scripts/hook-docker.sh"
check "web prose" "scripts/check-doc-ticket-refs.ts"
check "web prose" "scripts/check-doc-links.ts"
check "web api image e2e prose" "package.json"
check "api prose" ".spectral.yaml"
check "web api image e2e prose" "bun.lock"

# Docker only.
check "prose release" ".goreleaser.yml"
# scripts/golang-pins.test.ts and scripts/bun-pins.test.ts read its images.
check "web image e2e hadolint" "Dockerfile"
check "image e2e hadolint" ".dockerignore"

# The pipeline's own files.
check "go web image e2e hadolint prose api release" ".github/workflows/ci.yml"
# Other workflows filter themselves; the format check still covers their yml.
check "prose" ".github/workflows/prose.yml"
check "prose" ".github/workflows/release.yml"
# The js job runs the hook config's own tests (scripts/hook-docker.test.ts,
# scripts/lefthook-globs.test.ts).
check "web prose" "lefthook.yml"

# The web build puts LICENSE on the Licence page, the image build copies it and
# the docs link to it (#8088).
check "web image e2e prose" "LICENSE"
# The unit tests run the secret hook with this config.
check "web" ".gitleaks.toml"
# Biome skips what .gitignore names, in the js job and the format check.
check "web prose" ".gitignore"
check "prose" ".prettierignore"
# Biome lints and formats these.
check "web prose" "release-please-config.json"
check "web prose" ".release-please-manifest.json"
# Unit tests read these workflows.
check "web prose" ".github/workflows/lighthouse.yml"
check "web prose" ".github/workflows/screenshots.yml"
check "web prose" ".github/workflows/pin-playwright-image.yml"

# Files a job reads that look like prose (#8092). The image build copies the
# changelog and the notices, the notices are also shipped in the release
# archives, and unit tests read the rest.
check "web image e2e prose" "CHANGELOG.md"
check "web image e2e prose release" "THIRD-PARTY-NOTICES.md"
check "web prose" "CONTRIBUTING.md"
check "web prose" ".prettierrc.json"
check "web prose" ".markdownlint-cli2.yaml"
check "web prose" "docs/e2e-audit/spec-classes.csv"
check "web prose" "docs/e2e-audit/classify.py"
# The image build copies the pictures and the Help docs check reads them.
check "web image e2e prose" "docs/pictures/row.webp"
check "web image e2e prose" "docs/pictures/row-dark.webp"

# The release pull request's diff and nothing else: its code was checked on its
# own pull requests and main runs everything after the merge.
check "prose" $'.release-please-manifest.json\nCHANGELOG.md'
check "prose" $'CHANGELOG.md\n.release-please-manifest.json'
# Anything more is an ordinary change.
check "web image e2e prose" $'.release-please-manifest.json\nCHANGELOG.md\nweb/src/lib/filters.ts'

# Files no job reads.
check "" "openspec/changes/archive/.gitkeep"
check "prose" ".github/dependabot.yml"

# A path nobody listed runs everything rather than skipping a job.
check "go web image e2e hadolint prose api release" "some-new-top-level-file.txt"

# Several files: the union of their areas.
check "go prose image e2e" $'internal/api/server.go\nREADME.md'
check "" ""

exit "$failed"
