#!/usr/bin/env bash
# Reads changed file paths on stdin, one per line, and prints one
# `<area>=true|false` line per CI area. ci.yml's `changes` job turns those
# into job outputs, and each job runs only when its area is true
# (rules/ci.md, "Run a check only when the files it covers change").
#
# The areas are what a job reads, not what it is called: the Go tests open
# api/openapi.yaml and the embedded internal/api/static, the image and the
# end-to-end run build the whole app, and the format check covers every yml
# and svelte file, not only Markdown.
#
# A path no rule below knows runs everything. A new top-level file then costs
# a full run instead of a skipped job that could have failed.
set -euo pipefail

go=false web=false image=false hadolint=false prose=false api=false release=false
# A script only some Go or web job runs: those jobs, but no image or e2e.
go_checks=false web_checks=false

all() { go=true web=true image=true hadolint=true prose=true api=true release=true; }

paths=$(cat)

# The release pull request holds the changelog entry and the version, nothing
# else. Its code was checked on its own pull requests, and release-please
# rewrites the branch on every releasable merge, so a long run never finishes.
# The prose job still reads the changelog, and a push to main runs everything.
if [ "$(sed '/^$/d' <<<"$paths" | LC_ALL=C sort)" = $'.release-please-manifest.json\nCHANGELOG.md' ]; then
  printf 'go=false\nweb=false\nimage=false\ne2e=false\nhadolint=false\nprose=true\napi=false\nrelease=false\n'
  exit 0
fi

while IFS= read -r path; do
  [ -n "$path" ] || continue
  case "$path" in
    .github/workflows/ci.yml | scripts/changed-areas.sh | scripts/test-changed-areas.sh)
      all
      ;;
    # The web build puts it on the Licence page (web/vite.config.ts), the image
    # build copies it and the docs link to it (#8088).
    LICENSE)
      web=true prose=true
      ;;
    # Unit tests read these workflows.
    .github/workflows/lighthouse.yml | .github/workflows/screenshots.yml | \
      .github/workflows/pin-playwright-image.yml)
      web_checks=true
      ;;
    # The unit tests run the secret hook with this config.
    .gitleaks.toml)
      web_checks=true
      ;;
    # Biome reads these: it skips what .gitignore names, and lints and formats
    # the release-please files.
    .gitignore | release-please-config.json | .release-please-manifest.json)
      web_checks=true prose=true
      ;;
    .prettierignore)
      prose=true
      ;;
    # Workflows with their own filter or no gate at all, and files no job
    # in ci.yml reads.
    .github/workflows/* | .github/dependabot.yml | renovate.json | codecov.yml | openspec/*)
      ;;
    # The test job runs these, and needs go for them.
    scripts/build-reports.sh | scripts/test-build-reports.sh | scripts/*.go)
      go_checks=true
      ;;
    # The scripts the image build and the browser jobs run (#5188).
    # test-changed-areas.sh fails when one of them is missing here.
    scripts/changelog-json.ts | scripts/check-image-bun.sh | scripts/e2e-flaky.ts | \
      scripts/e2e-shard-cancelled.sh | scripts/e2e-shards.ts | scripts/lighthouse-session.js | scripts/mock-spec-baseline.ts | \
      scripts/save-admin-session.ts | \
      scripts/stale-e2e-binary.ts | scripts/sync-web-build.sh | scripts/unlisted-e2e-specs.ts)
      web=true
      ;;
    # Every other script keeps its tests, lint and type check.
    scripts/*)
      web_checks=true
      ;;
    # scripts/golang-pins.test.ts holds the hooks' golang image to go.mod.
    go.mod)
      go=true web_checks=true
      ;;
    *.go | go.sum | .golangci.yml | integration/* | internal/* | cmd/*)
      go=true
      ;;
    # svelte-check type-checks the web app against types generated from the
    # contract; the image and browser runs already follow go (#5182).
    api/*)
      api=true go=true web_checks=true
      ;;
    redocly.yaml | .spectral.yaml)
      api=true
      ;;
    docs/api/*)
      api=true prose=true
      ;;
    # e2e-audit-csv.test.ts regenerates the CSV from the script and compares.
    docs/e2e-audit/*)
      web_checks=true prose=true
      ;;
    # The image build copies the pictures and the Help docs check reads them
    # (scripts/check-help-docs.ts).
    docs/pictures/*)
      web=true prose=true
      ;;
    docs/*/*)
      prose=true
      ;;
    # The web build reads the docs Help ships (web/src/lib/help/docs-list.ts),
    # so a docs page is an input to it and to the browser run (#6852).
    docs/*.md)
      web=true prose=true
      ;;
    # The image build copies the changelog (scripts/changelog-json.ts reads it
    # for the web build), and the notices go into the image and the archives.
    CHANGELOG.md)
      web=true prose=true
      ;;
    THIRD-PARTY-NOTICES.md)
      web=true release=true prose=true
      ;;
    # Unit tests read these: formatters.test.ts, lint-mechanics.test.ts and
    # markdownlint-ignores.test.ts.
    CONTRIBUTING.md | .prettierrc.json | .markdownlint-cli2.yaml | .github/ltex/Dockerfile)
      web_checks=true prose=true
      ;;
    docs/* | styles/* | .vale.ini | .github/vale/Dockerfile | .ltex.json | .markdownlint* | *.md)
      prose=true
      ;;
    package.json | bun.lock | bunfig.toml)
      web=true api=true prose=true
      ;;
    # Built by a Go test and read by the specs: both jobs need it (#1437).
    tests/generated/*)
      go=true web=true
      ;;
    # A unit test or a story is not part of the built app: web checks run it,
    # the image and the browser run don't (#7753).
    web/*.test.ts | web/*.stories.svelte)
      web_checks=true
      ;;
    web/* | tests/* | .semgrep/* | playwright.config.ts | biome.json | biome.grandfathered.jsonc | tsconfig.json | lighthouserc.json)
      web=true
      ;;
    .goreleaser.yml)
      release=true
      ;;
    # The pin tests read its images (scripts/golang-pins.test.ts and
    # scripts/bun-pins.test.ts).
    Dockerfile)
      image=true hadolint=true web_checks=true
      ;;
    Dockerfile.release | .dockerignore | .hadolint.yaml)
      image=true hadolint=true
      ;;
    # The js job runs the tests that read the hook config.
    lefthook.yml)
      prose=true web_checks=true
      ;;
    *)
      all
      ;;
  esac
  # The formatters and markdownlint cover these wherever they sit, so they count
  # as prose on top of whatever area the path belongs to above.
  case "$path" in
    *.md | *.yml | *.yaml | *.svelte) prose=true ;;
    # The prose jobs run these scripts, so they are inputs to those jobs on
    # top of whatever area the path belongs to above (#884).
    scripts/lint-*.sh | scripts/vale.sh | scripts/hook-docker.sh | scripts/check-doc-ticket-refs.ts | scripts/check-doc-links.ts) prose=true ;;
  esac
done <<<"$paths"

# The image and the end-to-end run build both halves of the app, so a change
# to either one is a change to what they cover.
if [ "$go" = true ] || [ "$web" = true ]; then
  image=true
fi

# The Playwright suite runs against the built binary, so it follows the
# image: Go, web or Docker changes all can break it.
e2e=$image

# Added after the line above, so these never pull in the image or e2e.
if [ "$go_checks" = true ]; then go=true; fi
if [ "$web_checks" = true ]; then web=true; fi

printf 'go=%s\nweb=%s\nimage=%s\ne2e=%s\nhadolint=%s\nprose=%s\napi=%s\nrelease=%s\n' \
  "$go" "$web" "$image" "$e2e" "$hadolint" "$prose" "$api" "$release"
