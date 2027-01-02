# Contributing

## Getting set up

- **Go 1.27 or newer.**
- **[bun](https://bun.sh)** for the tooling that isn't Go — commitlint,
  Biome, Prettier, markdownlint, [Redocly](https://redocly.com/docs/cli), and
  [Playwright](https://playwright.dev) for the accessibility journey test.
- **[golangci-lint](https://golangci-lint.run) v2.14.0**, which the
  pre-commit hook runs from your `PATH` while CI runs it pinned. Install
  that version rather than whichever is current: when the two disagree,
  the hook passes and the pipeline fails, and the reason isn't obvious
  from the failure.
- **[Vale](https://vale.sh)**, for the style tier of the prose lint. Nothing to
  install beyond Docker: `scripts/vale.sh` runs it from the
  [ghcr.io/alrayyes/vale](https://github.com/alrayyes/vale) image, which
  carries the Google and proselint styles. `.github/vale/Dockerfile` is the
  only place the image is pinned, and Dependabot bumps it there. A clone from
  before the image may still hold `styles/Google/` and `styles/proselint/`;
  delete them.

  The grammar check needs nothing installed beyond Docker either:
  `scripts/lint-mechanics.sh` runs the
  [ghcr.io/alrayyes/ltex-cli-plus](https://github.com/alrayyes/ltex-cli-plus)
  image, pinned once in `.github/ltex/Dockerfile`, which Dependabot bumps. The
  pre-push hook runs it only when the push contains Markdown, and checks just
  those files; `bun run lint:mechanics` and CI check everything. A run that
  hasn't finished after 200 seconds is stopped and fails, with a thread dump
  from the server and the machine's load and memory in its output.
  `LTEX_TIMEOUT=<seconds>` changes that limit.

- **Docker**, for `internal/forgejo`'s container-based integration test
  (real testcontainers-go, a real Forgejo instance — see its own file
  header for why) and for building the image locally.
- Nothing extra for `internal/auth`'s tests — the SQLite driver
  (`modernc.org/sqlite`) is pure Go, and the WebAuthn ceremony tests drive
  the real protocol against a virtual authenticator
  (`github.com/descope/virtualwebauthn` at the Go level,
  Playwright + Chrome DevTools Protocol's `WebAuthn` domain at the
  browser level) rather than a physical key or a stand-in for this
  repo's own code.

One command installs the linters and the git hooks:

```sh
bun install
```

## Everyday commands

A fresh checkout needs nothing beyond `bun install`: the pre-push hook builds
the web app itself (`bun run build:web`) before the Go tests, because the
embedded static files include the built `style.css`. Run the same
`bun run build:web` by hand before `go test ./...`. The build leaves
`web/build` behind; `svelte-check` skips it, so there's nothing to delete
before a push.

The web app's API types come from `api/openapi.yaml`. `bun run check:web`
writes them to `web/src/lib/data/api-schema.d.ts` before it type-checks, and so
does `bun install`. The file isn't committed. After editing the contract, run
`bun run --filter web types` so your editor sees the change. Use it as
`Schema<"Version">` from `#lib/data/api.js`, and don't write a copy of a schema
by hand.

`svelte-check` fails on warnings as well as errors, because Biome never reads a
template. Fix an accessibility or compiler warning, or suppress it with a
`svelte-ignore` comment that says why.

Every one of these is what a hook or CI runs — see `lefthook.yml` and
`.github/workflows/*.yml` for exactly which.

The pre-push hook runs the quick lint and test jobs in parallel. The Storybook
axe scan, the component tests and the image build start Chromium or a container
build, so CI alone runs them. A job has a file filter and runs only when the
push touches a matching file, so a docs-only push skips the Go tests and Go
lint, and a push of only images under `docs/design/` runs nothing at all. Neither
does a push that only deletes remote branches (`scripts/lefthook-rc.sh`).
`lefthook run pre-push --verbose` lists each skip. The filters are each job's
inputs, and `scripts/lefthook-globs.test.ts` fails when one drifts. CI still
runs everything the hook skips, and the CI-only list at the top of
`lefthook.yml` still holds.

Each container a hook starts, in either hook, may use four CPUs. Where Docker
has fewer than the number asked for, a container gets all of them. Set
`HOOK_CPUS` to a whole number to change that, for one push (`HOOK_CPUS=2 git
push`) or from your shell profile for every one. `HOOK_CPUS=0` removes the
limit. The Go tools in those containers get the same number as `GOMAXPROCS`.
The limit is per container, so jobs running side by side add up, and what runs
on the host (the bun jobs) isn't limited. The
scripts the hooks call behave the same when run by hand. When `CI` is set
there's no limit unless `HOOK_CPUS` is set too. A new hook starts its
container through `scripts/hook-docker.sh`, and `scripts/hook-docker.test.ts`
fails when one doesn't.

`bun run storybook:screenshots` takes its shots in one browser per core, up to
four. `--variant=desktop`, `--variant=phone` or `--variant=dark` takes that
size only, so the scan can be shared out between jobs. A story mustn't count on
running after
another one. A story whose render hasn't finished 15 seconds after its page
loaded fails the run, and the failure lists its render phases, whether
animation frames still came, the requests still open and its last console
messages. A page that can't be asked gives the reason instead of the phases and
frames. A story whose script never yields doesn't get that report: its page load
times out, or, if it starts spinning after the load, the 15-second wait doesn't
return. Each shot also has a 60-second limit over all its steps. Past it, the
run names the shot, lists the requests still open and the last console messages,
replaces that browser and goes on with the other shots, then fails. A page load
timeout carries no such lists. Keep the report when you pass a failure on.

CI runs a job only when a file it reads changed. The first job, `changes`,
maps the pull request's diff to areas with `scripts/changed-areas.sh`, and
each job runs when its area is set:

| Area       | Changes that set it                                                                                                                                                                                                                                                                             | Jobs                                                                                                                                                |
| ---------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| `go`       | Go files, `go.mod`, `api/openapi.yaml`, `integration/`                                                                                                                                                                                                                                          | `lint`, `test`, `race`, `build`, `container-integration`, `govulncheck`, `gomod`                                                                    |
| `web`      | `web/`, `tests/`, `scripts/`, `api/`, `.semgrep/`, `package.json`, `biome.json`, `biome.grandfathered.jsonc`, `lefthook.yml`, `LICENSE`, `CHANGELOG.md`, `THIRD-PARTY-NOTICES.md`, `docs/pictures/`, `.gitignore`, `.gitleaks.toml`, the release-please JSON files, workflows a unit test reads | `js`, `svelte-check`, `tests-types`, `audit`, `semgrep`, `storybook` (pull requests only), `storybook-screenshots` (pushes only), `component-tests` |
| `image`    | Go, web, or Docker changes                                                                                                                                                                                                                                                                      | `docker`, `e2e`                                                                                                                                     |
| `hadolint` | `Dockerfile*`, `.dockerignore`                                                                                                                                                                                                                                                                  | `dockerfile`                                                                                                                                        |
| `prose`    | Markdown, `.yml`, `.svelte`, `styles/`, `scripts/lint-*.sh`, `scripts/vale.sh`, `scripts/hook-docker.sh`, `LICENSE`, `.gitignore`, `.prettierignore`, the release-please JSON files                                                                                                             | `prose`, `prose-tiers` (style and mechanics)                                                                                                        |
| `api`      | `api/`, `redocly.yaml`, `.spectral.yaml`, `package.json`                                                                                                                                                                                                                                        | `api`, `api-security`                                                                                                                               |
| `release`  | `.goreleaser.yml`, `THIRD-PARTY-NOTICES.md`                                                                                                                                                                                                                                                     | `goreleaser`                                                                                                                                        |

A web unit test (`*.test.ts`) or a story (`*.stories.svelte`) sets `web` only,
so the image and the browser run skip it. So does a file only a unit test
reads: `CONTRIBUTING.md`, `.prettierrc.json`, `.markdownlint-cli2.yaml`,
`.github/ltex/Dockerfile` and `docs/e2e-audit/` (all of them also set `prose`).

A path the script doesn't know runs everything, and so does every push to
`main` and any change to `ci.yml`. Skipped jobs report as skipped, which
satisfies a required check. Add a case to `scripts/test-changed-areas.sh`
when you add a rule.

The release pull request is the one exception to the table. Its diff is
`CHANGELOG.md` and `.release-please-manifest.json` and nothing else, and it sets
`prose` only, which includes reading the changelog. Releasing doesn't wait for
`main`'s run, so if `main` goes red afterwards, fix forward.

A script under `scripts/` skips `image` and `e2e` unless the image build or a
browser job runs it. `changed-areas.sh` lists those, and its test fails when the
list misses one or names a file that is gone. The Go programs there and the
report builder set `go` instead of `web`.

```sh
go build ./...
go vet ./...
go test ./...                                    # unit + handler tests
go test -tags=integration ./integration/... -v   # real Forgejo in a container
scripts/govulncheck.sh    # by hand; no audit runs in pre-push, CI owns that gate
golangci-lint run
golangci-lint fmt          # the fixer; `run` stays the check

./tests/run-local.sh       # the Playwright suite in one command, see below
bun run check:tests        # tsc over the tests; Playwright itself never type-checks
bun run lint:specs         # specs name /api/v1 routes, so no mock silently stops matching
bun run lint:forges        # web/src names no forge outside the listed exceptions
bun run lint:roles         # every control has a role row; only a primary row says solid
bun run lint:effective-ci  # a pull request's CI is read through effective-ci.ts only
bun run lint:dashboard-size # Dashboard.svelte is no longer than at the merge base
bun run lint:dead          # Knip: unused files, exports and dependencies in web/
bun run lint:dupes         # jscpd: copy-pasted blocks in web/src
bun run format:check       # bun run lint:md, lint:api, lint:prose, lint:mechanics too
```

The install icons in `internal/api/static/icons` are drawn from
`internal/api/static/favicon.svg`. After changing it, run
`./scripts/generate-icons.sh` (needs `rsvg-convert`), compress the results
without loss and commit them.

### Formatting

Biome formats everything it can read: TypeScript, JavaScript, JSON, CSS,
Markdown and YAML. Prettier formats `.svelte` files and nothing else, because
the Svelte support in Biome is still experimental. `bun run format:check` runs both,
and the pre-commit hook rewrites staged files with whichever tool owns them.
markdownlint then judges the Markdown the formatter produced.

### Complexity limit

Biome fails `bun run lint:js` (and so the pre-push hook and CI) on a function in
`web/` whose cognitive complexity is over 15, the same limit `gocognit` holds
the Go code to in `.golangci.yml`. It is `complexity/noExcessiveCognitiveComplexity`,
set in `biome.grandfathered.jsonc` and not in `biome.json`, so that the list of
exemptions below it keeps the last word.

- Biome reads only the `<script>` block of a `.svelte` file. Nesting in the
  template (`{#if}` inside `{#each}`) is invisible to it, so a template-only
  component can be as tangled as it likes and the rule won't notice. Review is
  what covers that, and `bun run lint:dashboard-size` for `Dashboard.svelte`.
- No file is exempt now: the list in `biome.grandfathered.jsonc` is empty. If
  a file ever goes over, split its function until Biome stops reporting it
  (`bunx biome lint --only=complexity/noExcessiveCognitiveComplexity <file>`
  shows what is left). Don't add the file to the list, and don't use a
  `biome-ignore` comment.
- `scripts/biome-complexity.test.ts` proves it: a function over the limit is
  reported in a `.ts` and a `.svelte` file, a file on the list (if there is
  one) is exempt, and every listed path still exists.
- `complexity/noExcessiveLinesPerFunction` is off on purpose. Measured over
  `web/src` with blank lines skipped, outside tests: 72 functions over 50 lines
  (37 files), 51 over 60, 28 over 80, 20 over 100 and 10 over 150. The long ones
  are factories (`createX(...)` holding many small inner functions), `onMount`
  bodies and the one `<script>` scope of `Dashboard.svelte`: long and flat, with
  no single tangled function. Length counts the closures a function holds, so it
  flags that style and not the tangle that cognitive complexity finds inside it.

### Dead code and copy-paste reports

Two commands check what Biome can't see, over `web/`. Both are gates: the lint
job in CI fails on a new unused export or a new clone, so clear the finding
or, for a namespace member Knip can't trace, list it in `knip.jsonc` with a
comment saying why.

- `bun run lint:dead` runs [Knip](https://knip.dev) with `knip.jsonc`. Its entry
  points are the SvelteKit routes and hooks, tests, stories, and Storybook and
  Vitest config; a file or export nothing reaches from those is reported. It
  lists unused files, exports, exported types and dependencies, and exits
  non-zero on any finding, so it gates in CI.
- `bun run lint:dupes` runs [jscpd](https://github.com/kucherenko/jscpd) with
  `.jscpd.json` over `web/src`: blocks of at least 8 lines and 100 tokens, tests
  and stories excluded. The summary table gives clones and duplicated lines.
  `threshold` is the share of duplicated lines that fails the run, set to what
  the code has now, so a new clone fails CI.

To clear a finding, delete the dead code, or for a duplicate pull the shared
part into one function or component. An export that only a test imports should
move into the test or lose its `export`. A real false positive (something loaded
by name, by a tool Knip has no plugin for) goes in `knip.jsonc`'s `entry` or
`ignoreIssues`, with a comment in the file on why. Never raise the jscpd
thresholds to hide a clone.

### Skipped tests and exports in tests

`suspicious/noSkippedTests` and `suspicious/noExportsInTest` are errors in
`biome.json`, so `test.skip(...)`, `.fixme` and an export from a test file fail
`bun run lint:js`. A conditional skip is flagged too: declare the test only
where it applies, inside a condition.
`scripts/biome-test-rules.test.ts` proves both rules are on.

### Dependency advisories

A pull request that changes `go.mod`, `go.sum`, `package.json` or `bun.lock`
runs `govulncheck` (Go) and `bun audit` through the shared
[`alrayyes/advisory-scan`](https://github.com/alrayyes/advisory-scan) action in
gate mode: it audits the base and the head and fails only on advisories the
head adds. A newly published advisory does not turn an unrelated pull request
red. `.github/workflows/dependency-scan.yml` audits the default branch daily,
on every push that changes a lock file, and by hand, and keeps one open issue
titled `Dependency advisories` with what it finds. It closes the issue when
the audit is clean. There is no ignore list anywhere: an advisory with no fix
stays in that issue until one ships. No audit runs in pre-push: a hook can't
compare base and head, so it would fail on advisories already on `main` and
push you towards `LEFTHOOK=0`, which also skips the tests and the secrets
scan. Run the audits yourself when you want them: `bun audit` and
`scripts/govulncheck.sh`.

### Comparing with real GitHub

The unit tests for merge status and allowed actions use handwritten GitHub
payloads, so they prove the code matches what we assumed GitHub says. The
`ghfixture` tests ask GitHub itself. They compare, pull request by pull
request, GitHub's `mergeStateStatus`, draft flag, behind count, auto-merge
state and merge methods with what the dashboard shows, in the public repo
`alrayyes/forge-dashboard-e2e-fixture`.

That repo is archived. On it the open pull requests read as blocked (the
conflicting one as dirty), so two entries in `knownDisagreements` (pull
requests 220 and 221) are stale and
`TestGitHubState_DashboardAgreesWithGitHub` fails on them, though it only reads.
`TestGitHubState_ClosedAndMergedPullRequestsAreNotListed` also only reads, and
passes. The other two,
`TestGitHubState_MergeUsesAMethodTheRepoAllows` and
`TestGitHubState_AutoMergeFollowsTheRepoSetting`, write to the repo, and so do
`reset.sh` and `build.sh`. They fail with a read-only error. To run them all,
restore the repo from archive in its settings, under Danger zone, rebuild the
fixture, and archive it again afterwards.

```sh
scripts/e2e-fixture/reset.sh                 # needs the repo restored
scripts/e2e-fixture/build.sh /path/to/clone  # needs the repo restored
GITHUB_TOKEN=$(gh auth token) go test -tags ghfixture -run '^TestGitHubState_ClosedAndMergedPullRequestsAreNotListed$' -v ./integration/  # works while archived
GITHUB_TOKEN=$(gh auth token) go test -tags ghfixture -run TestGitHubState -v ./integration/  # needs restore and rebuild
```

The tests print one row per pull request: what GitHub says, what the dashboard
says, and the verdict. Needs:

- `gh` logged in as the fixture repo's owner (the tests read `viewerCanMergeAsAdmin`;
  the two writing tests also change merge settings and open and merge pull
  requests of their own).
- For the full comparison, the fixture restored from archive and rebuilt, and
  its checks finished. Two pull requests hold a "slow" check pending for 55
  minutes, so run the test within that window or rebuild.

A difference that is deliberate (an empty or stacked pull request, which the
dashboard blocks and GitHub allows; the owner's merge past requirements,
which the dashboard never offers) is listed in the test by reason, so the run
passes and the table still shows it. A difference that is a bug is listed
with its ticket until the fix lands, and the test fails once the entry is
stale.

It stays out of CI. The workflow's `GITHUB_TOKEN` is scoped to this repository,
so it can't read or change the fixture repo, and a personal access token with
admin rights on a repo to run on a schedule isn't worth the exposure.

### Running the Playwright suite locally

`./tests/run-local.sh` builds the binary and runs the suite. Every worker
starts a server of its own from it, on a free port, and a throwaway SQLite
database, so nothing needs cleaning up and a dev server on 8080 can keep
running. Extra arguments go to Playwright
(`./tests/run-local.sh tests/auth.spec.ts --workers=2`).

CI runs the browser jobs (the e2e shards, Lighthouse on pushes to `main` and on
a weekly schedule, the Storybook scan, the Storybook screenshots, the
component tests, and the performance check) in our own image, `ghcr.io/alrayyes/ci-playwright:<version>`,
built from Playwright's official image with bun added. It already holds the
browsers, bun, node, git, `gh`, and ImageMagick, so no job downloads a browser,
installs bun, or runs apt. The tag is the `@playwright/test` version, and the
bun inside is the one `packageManager` names. `scripts/test-playwright-image.sh`
fails the `changes` job when an image's version differs from `package.json` or
`bun.lock`, when two jobs use different images, or when a job loses its
container options (`--ipc=host` and `--init`, which Playwright's Docker guide
recommends) or its bun check (`scripts/check-image-bun.sh`), so a Playwright
bump changes `package.json`, `bun.lock` and the image lines in `ci.yml`,
`lighthouse.yml` and `screenshots.yml` together. The check must be a plain step
with no `if` or `continue-on-error: true`, placed before any step that mentions
bun or Playwright (including `setup-bun`). The e2e and Lighthouse jobs must not
set `continue-on-error` on the job either, since that would hide a failed
check. The guard reads `image:` and `options:` only from the job's own
`container:` block. It doesn't check that a digest belongs to its tag; that
takes a registry call.

On a Dependabot pull request that moves `@playwright/test`, the
`pin-playwright-image` workflow updates the image pin for you. It reads the
version from `package.json`, looks up the digest of `ci-playwright:<version>`
and rewrites the image lines in `ci.yml`, `lighthouse.yml` and `screenshots.yml`.
Then it checks it changed only those three files and the expected six, one and
one lines. It pushes one
commit as `github-actions[bot]` with the `RELEASE_TOKEN` secret so the new head
gets CI, and comments on the pull request. `RELEASE_TOKEN` only needs to be a
Dependabot secret (`gh secret set RELEASE_TOKEN --app dependabot`), and it needs
Contents and Workflows read and write, since the push changes files under
`.github/workflows/`. Until the secret exists, only a pull request that changes
`@playwright/test` fails, with that command in the message. The workflow runs no
script from the pull request, but anyone who can edit the workflow file on a
Dependabot branch can still reach the token, which is the write access they
already have. Once that commit is on the branch, Dependabot stops rebasing it,
so a pull request that falls behind main needs a comment reading `@dependabot
recreate`. The new branch gets the pin again. Two things stay manual:

- If the image repo hasn't built that Playwright version yet, the job fails
  and says so. Re-run it once the tag exists.
- The workflow doesn't touch `packageManager`. The image's bun is whatever the
  image repo built, so when it differs from `packageManager` the bun check
  fails, and someone bumps `packageManager` to match.

For a bump that doesn't come from Dependabot, run
`bun scripts/pin-playwright-image.ts` and commit the result. The workflow
doesn't use that script; it does the same rewrite with its own `sed`.
The image repo's README says how a new tag is published.
`run-local.sh` doesn't use the image: it runs on your machine with the browsers
you installed once with `bunx playwright install chromium`.

CI splits the suite over twelve shards by spec duration, not by test count.
`scripts/e2e-shards.ts` gives each shard the spec files it should run from
`tests/e2e-durations.json` (seconds per spec): slow specs first, each into the
shard with the least work so far. A new spec needs no entry: it counts as the
average spec until the file is refreshed. To refresh it, download the
`e2e-reports` artifact of a green run on `main` and run `bun
scripts/e2e-shards.ts record <path>/e2e.xml`; `bun scripts/e2e-shards.ts plan 12`
prints the expected load per shard. Shard 1 once ran about a quarter slower
than the others, so `SHARD_SPEEDS` in the script gives it a little less work;
drop that entry if it stays in line. Each shard still builds its own binary and
database, and the merged JUnit report still holds every test. Runners differ:
the same specs can take a third longer on one than on another, so one run's
shard times can be two minutes apart with a good split. Judge the split by
`plan` and by several runs, not one. `scripts/e2e-shards.test.ts` fails when a
shard is planned more than 420 seconds of work: add a shard then. The seconds
are each test's time as CI records it with two workers, so a shard's tests take
about two thirds of that sum or less.

A shard that runs past its 10-minute limit is cancelled, and the log ends at
`The operation was canceled.` A final `cancelled()` step then writes an error
annotation and a job summary line saying it hit the limit, with the elapsed
time (`scripts/e2e-shard-cancelled.sh`). On that message, refresh the
durations, and add a shard if the refresh doesn't bring the slowest back well
under the limit. A shard cancelled by a newer push says so instead and claims
no timeout. The script counts from the job's start as the API reports it, so
container setup is included. If that lookup fails, it counts from the first
step and says the cause is unknown unless that time alone reaches the limit.
`scripts/test-e2e-shard-timeout.sh` checks the step, and that its limit
matches the job's `timeout-minutes`.

The `@smoke` tag marks the real-stack set, the tests where the page talks to
the real server's API. That's every test in a spec that routes nothing of its
own, plus one journey from a spec that also mocks: the board answering real
data. (The shared fixture still answers `GET /api/v1/setup`, see
`tests/fixtures.ts`.) CI runs them on every pull request that runs the browser
tests, as part of the shards. Run them alone with
`./tests/run-local.sh --grep @smoke`. `scripts/smoke-tags.test.ts` fails when a
spec that mocks nothing has an untagged test, or a mocking spec gains a tag
outside that one.

A run takes about two minutes on 16 cores. Locally it uses the default worker
count; CI uses two workers per shard and one retry. A red run that passes
alone usually means a test raced the page, so fix the wait rather than adding
a retry. The `e2e` job names every test that passed only on its retry on the
run summary (`scripts/e2e-flaky.ts`). A test that stays flaky gets
`test.fixme`/an annotation naming the reason and a linked issue.

Every spec runs in the `single-user` Playwright project (`playwright.config.ts`),
listed by name in the config. A spec missing from the list fails the run, naming
it, rather than being skipped. The project gives every worker a server of its
own and one signed-in owner, so a spec needs no registration of its own:

- Import `test` from `tests/server-fixture.ts`. The `server` fixture (once per
  worker) starts the binary on a free port with a temp database and registers
  the owner through the Chrome virtual authenticator, as a first visit does.
- Before each test `POST /__e2e/reset` empties every table except the owner's,
  keeps the first passkey, and answers with a fresh session cookie, so a test
  starts signed in with nothing left over from the last, and one that logs out
  hurts only itself. A test about a visitor with no session calls
  `context.clearCookies()` first.
- A test that logs in with the passkey again calls `addOwnerPasskey(page, server)`
  (an authenticator belongs to one browser session). A test that needs a virgin
  database, such as the first visit registering the owner, takes `freshServer`.
- The route exists only in a binary built with `-tags e2e`. `run-local.sh` and CI
  build that and pass it as `E2E_BINARY`; a default build, and so a release,
  carries no route that can wipe the database. Build it yourself with
  `bun run build:web && go build -tags e2e -o forge-dashboard-e2e ./cmd/forge-dashboard`
  to run `bunx playwright test` by hand. The binary embeds the web bundle, so
  a stale one would pass a spec against old code: without `E2E_BINARY`,
  `tests/global-setup.ts` fails the run, printing that command, when
  `forge-dashboard-e2e` is older than any file under `cmd/`, `internal/`,
  `web/src/` or `web/static/`, or than `go.mod` or `go.sum`. Go `_test.go`
  files and `testdata/` directories don't count, since they aren't compiled
  into the binary, and neither does a broken symlink. It also fails when a file
  under `web/src/` or `web/static/` is newer than the bundle in
  `internal/api/static/_app/`: `go build` alone leaves the old bundle embedded,
  so run `bun run build:web` first. (Without `_app/` there is no bundle to
  compare, and that check passes.) A watched file dated in the future is named
  as the cause, because no rebuild can make the binary newer than it. Setting
  `E2E_BINARY` skips all of these checks.
- A new spec imports its `test` from `tests/server-fixture.ts` and goes at the
  end of the list in the config.

Specs import `test` from `tests/server-fixture.ts`, not from `@playwright/test`.
It is Playwright's own `test`, started against a server of its own and reset
between tests, with one more addition: mocked snapshots whose pull requests
don't state `allowedActions`, `status` or `kind` get them filled in from a table
the Go rules generate (`tests/allowed-actions-stand-in.ts` looks a mocked pull
request up in `tests/generated/allowed-actions.json`). A spec that wants to say
exactly what the server answered sets `allowedActions` itself, as
`web/src/lib/allowed-actions-row.component.ts` does. When
`internal/dashboard/allowed_actions.go`, `pull_request_status.go` or `bot_pr.go`
changes, `go test ./internal/dashboard` fails until the table is regenerated
with `UPDATE_FIXTURES=1 go test ./internal/dashboard -run
TestAllowedActionsFixture`; commit the result. A mock whose raw fields the table
has no value for fails loudly: widen the axis in
`allowed_actions_fixture_test.go`.

Mocks are checked against `api/openapi.yaml`. `tsconfig.json` maps
`@playwright/test` to `tests/validated-playwright.ts`, so every spec's `test`
checks each `route.fulfill` of a path under `/api/` (JSON, from `json`, `body`
or `route.fetch()`): the route and status must be documented and the body must
match the schema. A mismatch fails the test, naming the operation and the
property. 5xx faults, images and event streams aren't checked, and neither are
the other gaps listed in [the e2e audit](docs/e2e-audit.md#mocks-match-the-spec).
Mismatches that predate the check are listed per spec in
`tests/mock-spec-baseline.json`, one entry per operation, status and problem
(`GET /api/v1/dashboard 200 schema /openIssueCount required`), so a new
problem on a listed operation still fails. The CI `e2e` job fails on an entry
a spec no longer produces. After fixing a mock, run
`MOCK_SPEC_RECORD=1 bunx playwright test <spec> --reporter=json > report.json`
and `bun scripts/mock-spec-baseline.ts update report.json` to shorten the list
(`MOCK_SPEC_RECORD` turns the check off and is refused when `CI` is set).
Importing `playwright` or `playwright-core` directly skips the check, and
`scripts/mock-spec-baseline.test.ts` fails on it.

Component tests are held to the same validator. They mock by replacing
`window.fetch` (assigned, `vi.stubGlobal` or `vi.spyOn`), and
`web/mock-spec-guard.ts` checks what each replacement answers for a path under
`/api/`. Stories aren't checked, and a 404 is only held to a schema the spec
gives it, since a catch-all's "not mocked" would otherwise depend on timing.
What predates the check is listed per file in
`tests/mock-spec-component-baseline.json`. A mismatch that isn't listed fails
the test, and a listed one that a whole, passing run of the file no longer
produces fails the file, so a file with entries may not skip a test. Nothing
stops an entry being added, so question one in review. After fixing a mock, run
`MOCK_SPEC_RECORD=1 bunx vitest run --project component <file>` in `web/` to
rewrite that file's entries.

The check stays silent on a fetch nobody awaits that answers after the file's
last test, a body that is cancelled, never ends or is read as `blob()` or
another non-text form, and a `fetch` put in place with
`Object.defineProperty`.

The nav badges work the same way. A mocked `/api/v1/dashboard` takes its
numbers from `navCountsFor` in `tests/nav-counts-helper.ts`, which adds up
what `tests/generated/nav-counts.json` says each pull request contributes,
including the Bots page's `behind` count: a mocked pull request sets
`behindBase` (and `empty` when nothing is left to merge) to raise it. The
Branches badge isn't in it: the page counts the `mainBranches` rows, so a
mocked dashboard carries those. The API still sends the counts and hidden drafts
under their older names too. Spread `countFields`,
`draftFields` and `branchFields` from the same helper into a mock to write both.
`go test ./internal/api` fails when `buildCountsByKind` or a field name changes
until `UPDATE_FIXTURES=1 go test ./internal/api -run TestNavCountsFixture`
regenerates it.

The page also moves a pull request between those numbers from its live jobs, in
`web/src/lib/nav-counts-live.ts`. `tests/generated/live-nav-counts.json` keeps
it sorting as the server does: `go test ./internal/api` fails when it goes stale,
until `UPDATE_FIXTURES=1 go test ./internal/api -run TestLiveNavCountsFixture`
regenerates it.

A mocked dashboard answer builds each `forges` entry with `forgeHealth()` from
`tests/forge-health-helper.ts`, which fills `capabilities` from
`tests/generated/forge-capabilities.json`. `go test ./internal/dashboard` fails
when the Go table changes until `UPDATE_FIXTURES=1 go test ./internal/dashboard
-run TestForgeCapabilitiesFixture` regenerates it. Older specs still write the
entry by hand and move over as they are touched.

Web code that behaves differently per forge reads a fact the API sent, in
`web/src/lib/data/forges.ts`, never the forge's name. A read of the API teaches
it each forge's label, short label, logo, who manages auto-merge and the rest.
No forge is seeded there: before the first read the page names none, and it
claims nothing about what a forge can do. A unit or component test that needs
the shipped forges calls `teachShippedForges()` from
`web/src/lib/data/forges-fixture.ts` in a `beforeEach`, which registers them
from the generated fixture.

### The performance check

`bun run build:web && bun run test:perf` opens Insights and the list pages
against a large made-up board and prints the longest task of each step, at
normal speed and at 4x CPU slowdown. A step is opening a page, switching an
Insights tab, or typing a search. `PERF_RATES=1x` measures one speed only.
The board is built by `scripts/perf-board/board.ts`, and its answers are
checked against `api/openapi.yaml` by the unit tests.

On a machine slower than CI's, `PERF_LIMIT_SCALE=2` doubles every limit for
that run. It only loosens: a value under 1 is refused.

CI runs it as the `perf-board` job when the web app or the check changes. It
isn't required to merge. It fails when a step's longest task is over its limit
in `scripts/perf-board/limits.ts`, or when a step couldn't be measured.

The limits work as a ratchet. The target for every step is 500 ms. A step's
limit sits above the target by the room a shared runner needs, since the same
code can measure twice as long on one runner as on another. A step allowed more
than 1 s at normal speed, or 3 s at 4x, is one known to freeze, and names the
ticket that will bring it down. A limit only ever goes down: when you make a
page faster, lower its limit in the same change. For a step that names a ticket,
the run also lists a limit it used less than a quarter of, as one to lower.
Judge a lower limit by the CI runner's numbers over several runs, not by your
machine's.

### The README screenshots

The pictures in the README are screenshots of the real interface with made-up
data: `scripts/capture-screenshots.ts` registers a throwaway owner on a fresh
binary, then answers every API call a page reads with fictional repositories,
people and tokens, so nothing real can reach an image. The mock bodies come from
the same `tests/*-helper.ts` builders the end-to-end specs use. The pictures
aren't committed to `main`, because a PNG stays in history for good. The
`screenshots` workflow runs every night (and by hand with
`gh workflow run screenshots.yml`), builds the app, runs the script, shrinks the
images with ImageMagick and force-pushes them as one commit to the orphan
`screenshots` branch. Only that branch is written to, with the job's own
`GITHUB_TOKEN`. The README links to the files on that branch.

It doesn't run on pull requests: it needs the web build, the Go build and a
browser, a few minutes of a runner for a result that only matters when a page
changes. The script waits for each page's content by role or visible text and
exits 1, naming the shot, when it doesn't appear. So a renamed button or heading
fails the nightly run, which shows as a red check on `main` within a day, rather
than shipping a stale picture. When you rename something a page shot waits for,
fix the script in the same pull request.

To run it yourself, against an empty server, since the first visit registers the
owner:

```bash
bun run build:web
go build -o forge-dashboard ./cmd/forge-dashboard
ADDR=:8080 RP_ID=localhost RP_ORIGIN=http://localhost:8080 \
  DB_PATH="$(mktemp -d)/forge-dashboard.db" \
  ENCRYPTION_KEY="$(openssl rand -base64 32)" ./forge-dashboard &
BASE_URL=http://localhost:8080 bun run capture-screenshots
```

The images land in `docs/screenshots/`, which git ignores (`OUT_DIR` changes
it). Open each one before you trust it: the text should be legible and no real
name should appear. Stop the server and start a new one with a new database to
run it again.

## Add a Help page

A Help page answers one task for one reader, in 500 words or fewer.

1. Write `docs/<slug>.md`. Start with `# Title`, then plain sentences. No source
   paths, no ticket numbers. A picture is `![alt](pictures/<name>.webp)`, see
   "Help pictures" below.
2. Add it to `USER_DOCS` in `web/src/lib/help/docs-list.ts` with a `title`, a
   `description` and its `group`: `connect`, `merge`, `fix` or `understand`. The
   index shows the page under that group, and shows the group once it has a
   page.
3. Run `bun run lint:help`. It fails on a page over 500 words and names it: split
   the page instead of raising the limit.

A picture is embedded in the binary, as WebP, with alt text. "Help pictures"
below says how they are made.

When pages replace a page, write all of them first. Then delete the old file and
keep its address in `OLD_ADDRESSES` with the slugs that replace it. That address
then opens a short page listing them, and is not in the index.

### Help pictures

A Help page can show the part of the screen it describes. A picture is a WebP
in `docs/pictures/`, written `![alt text](pictures/<name>.webp)` with alt text,
plus a dark twin beside it, `<name>-dark.webp`. The build copies both to
`/help/pictures/`, so they ship inside the binary and load from the server
itself. The page shows one by the system theme, or by the in-app theme when the
reader has chosen one.

Don't draw them by hand. `scripts/help-pictures.ts` crops the real part out of
the running app, in both themes, from the made-up facts in
`scripts/help-pictures-facts.ts`. Those facts are shaped as the server sends
them, and `bun test scripts` fails when one no longer matches the API schema or
the words the page uses. To add a picture, add an entry to `PICTURES` there
(`SECTION_PICTURES` for part of a page that isn't a pull request row),
start an empty server as under "The README screenshots", and run:

```bash
BASE_URL=http://localhost:8080 bun run help-pictures
```

It needs the `cwebp` command, from your package manager's WebP tools. Open
each file before you commit it: it must be legible and show no real name.
`bun run lint:help` fails on a picture over 40 KB, on one with no dark twin or
no alt text, and on a file no page shows. A picture stays in git history for
good, so crop it to the part it is about.

## Which tier a test goes in

Pick the lowest tier that can see the behaviour: `bun test`, then a component
test, then Playwright.

A pull request that adds an end-to-end test says why no lower tier would catch
the fault. The pull request template asks, and review asks for it too,
including on a pull request opened with its own body.
Naming a [listed journey](#journeys-that-stay-end-to-end) that the test newly
covers is such a reason.

A test stays end to end when it needs the server, sign-in, the live stream,
navigation between pages, or the assembled page, such as keeping your place
while rows update.

### Journeys that stay end to end

These whole journeys keep at least one Playwright test. The files named are
where to look. Listing a file doesn't keep every test in it: a check there that
needs only one component still moves down.

| Journey                                       | Spec files in `tests/`                                                          |
| --------------------------------------------- | ------------------------------------------------------------------------------- |
| Signing in and out with a passkey             | `auth-single-user.spec.ts`                                                      |
| Managing passkeys                             | `account.spec.ts`                                                               |
| Managing API tokens                           | `settings.spec.ts`                                                              |
| Linking a forge and saving its connection     | `first-login-setup.spec.ts`, `settings.spec.ts`                                 |
| First run, before the first answer            | `first-login-setup.spec.ts`, `first-refresh-loading.spec.ts`                    |
| Live updates, by stream or polling            | `stream-after-first-poll.spec.ts`, `pull-request-rows-live.spec.ts`             |
| Keeping your place while rows update          | `stable-rows.spec.ts`, `issues-live.spec.ts`, `dialog-patches-in-place.spec.ts` |
| Opening a row, reading and rerunning checks   | `row-opens-dialog.spec.ts`, `pull-request-checks.spec.ts`, `rerun-all.spec.ts`  |
| Merging, closing and reopening a pull request | `pull-request-merge.spec.ts`, `pull-request-reopen.spec.ts`                     |
| Closing, commenting on and reopening an issue | `issue-close.spec.ts`                                                           |
| Auto-merge and updating a branch              | `pull-request-auto-merge.spec.ts`, `pull-request-update-branch.spec.ts`         |
| Queueing an action for a rate-limit reset     | `queued-for-reset.spec.ts`                                                      |
| Moving between pages                          | `nav.spec.ts`, `stale-dashboard-instance.spec.ts`                               |
| Back closing a dialog, and still leaving      | `back-closes-dialog.spec.ts`                                                    |
| Filters kept across pages and reloads         | `filter-persistence.spec.ts`                                                    |
| A saved setting changing what you see         | `timezone.spec.ts`, `settings.spec.ts`                                          |
| The server's content policy and public pages  | `csp-img-src.spec.ts`, `legal.spec.ts`                                          |

Add a row when a new journey needs the whole app, in the same pull request as
its test.

### When a component is split out

Its tests move to the lowest tier that can see their behaviour. That's the
default, not something to argue for each time. Listed journeys stay.

It takes two pull requests, in this order:

1. Move the code, and leave the old tests unchanged. They prove the move changed
   nothing.
2. Add the lower tests, then delete the browser tests they replace.

Prove each replacement before deleting the original: break the behaviour on
purpose and see the new test fail. The second pull request names the replacement
for every test it moves or drops, and records the failure seen.

## Unit tests

A rule that needs no browser is tested without one. `web/src/lib/*.test.ts`
runs under `bun test` (`bun run test:unit`): about 10 ms for a module, no
server, no Chromium. CI runs the suite twice, the second time with
`--randomize`: modules keep state between tests, so a test that leaves some
behind passes in file order and fails at random. A red random run prints its
seed; `bun test web/src scripts --randomize --seed=<seed>` repeats it.

Today that's `insights.ts` (the age buckets and repo
ranking behind the Insights page), `failure-details.ts`,
`hidden-pull-requests.ts`, `confirm-arm.ts`, `filters.ts` (the choices a
filter offers) and the wording half of `wait-chip.ts`. Move a rule here when it
is a pure function of its inputs, and keep the Playwright journey only for what
the page does with the answer.

What the built frontend ships, as opposed to how it behaves, is checked in Go,
not in a browser: `internal/api/static_pages_test.go` reads the pages the
binary embeds (so run `bun run build:web` first) and asserts the minified
CSS, the font `<link rel="preload">` tags and `@font-face` files being
served, no external loads, a distinct description on every page, and
`noindex`.

`web/package.json` declares `sideEffects`, so the build drops the parts of a
feature's `index.ts` a page doesn't use. A module that does something just by
being imported (`import "./x"`) has to be listed there, or the build drops it. `web/src/side-effects.test.ts`
fails when one is missing.

Fonts are declared in `web/src/fonts.css` with a `unicode-range` per subset,
so a browser fetches Latin Extended only when the page needs it.

`internal/api/static_pages_load_test.go` holds the first load of the `/`,
Issues, Settings and changelog pages to a budget: how many scripts each one
preloads, and their bytes. `web/vite.config.ts` merges small shared modules into
fewer scripts to stay inside it. A module that is, or imports, a component with
its own `<style>` keeps its own chunk, because merging it would hand that CSS to
pages that never draw it. The release dialog and the milestone dialog are
loaded with `import()` when first opened.

Two things to know. Unit tests live under `web/src` (or `scripts/`, for the
helpers the e2e specs import), not `tests/`, because Playwright picks up any
`tests/*.test.ts` and a bare `bun test` fails on Playwright specs. And
`bun test` has no Svelte compiler. The file it loads first, `web/src/test-setup.ts`,
stands in for `$state` and `$state.raw` with plain values, so the logic in a
`.svelte.ts` module can be tested there, as
`web/src/lib/data/dashboard-store.test.ts` does. Nothing reacts to a change,
and no other rune is defined: reactivity and rendering need Vitest in the
component tier. `bun test` was picked for plain modules because it runs in about
0.01 s with nothing new to install, where Vitest takes 0.4 s or more and a
dependency.

## Component tests

One component's markup, wording, focus, layout or styles, with its API mocked,
is a component test. Needing a browser doesn't make it an end-to-end test.
`bun run test:components` runs both kinds in Chromium with Vitest, with no Go
binary:

- A state worth looking at gets a story, with the checks in its `play` function
  (see [the catalogue](docs/storybook.md)).
- An edge case or a regression goes in a plain component test,
  `web/src/lib/<Component>.component.ts`, so the catalogue doesn't fill with
  them.

A plain component test renders with `vitest-browser-svelte` and has the app's
stylesheet and fonts loaded. `ReadFailureAlert.component.ts` is the worked
example. The `.component.ts` suffix keeps `bun test` from picking it up.
Only that exact suffix under `web/src` runs. A file named any other way is
skipped without a word.

The mouse belongs to the browser page, so it would stay where the last test
left it, over the next one's page. The shared setup of the plain component tests
(`web/vitest.setup.component.ts`) moves it off the page before each test.
A granted permission belongs to the browser context the same way, so the setup
also clears them: a test that needs the clipboard asks for it itself.

## Filter controls

A filter that is on or off is a **toggle button**: use `FilterToggle`
(`web/src/lib/ui/FilterToggle.svelte`). It is a `<button>` with
`aria-pressed`, never a checkbox or a `role="switch"`. A toggle button keeps one
name and carries its state in `aria-pressed`, which is what every pill already
does ([ARIA APG, Button pattern](https://www.w3.org/WAI/ARIA/apg/patterns/button/)).
It draws as a filter pill, so the height, tint, focus ring and 44px phone hit
area ([WCAG 2.5.5](https://www.w3.org/WAI/WCAG22/Understanding/target-size-enhanced))
come from `.filter-pill`. A choice among several options is a pill group, not
this. In a spec, use `tests/filter-toggle-helper.ts` rather than
`check()`/`toBeChecked()`.

## How it fits together

- `api/openapi.yaml` is the contract — handwritten and reviewed as the
  design — see `internal/api`'s handlers for what implements it.
  Four value lists are open on purpose: `AllowedAction.action`,
  `AllowedAction.blocked.code`, `ActionError.code` and `SetupErrorCode` use
  `x-extensible-enum`, so a new value is a
  minor SDK release (`oasdiff` calls a new value in a closed `enum` breaking).
  Every other list stays closed. `kin-openapi` doesn't check an extension, so
  `internal/api/openapi_extensible_enums_test.go` holds the Go list. Add a
  new action or code there, in the spec, and where the server emits it. For
  `ActionError.code` the test also reads the `ActionCode` constants from
  `internal/dashboard/action_refusal.go`, so a constant missing from the spec
  fails the build.
- A new operation ships with its MCP tool in the same pull request, or with
  the `x-mcp-excluded` reason in the spec when a token can't use it. The list
  of tools still to come in `internal/api/mcp_operations.go` holds only
  operations that predate this rule, and a test fails if it grows.
- The SDKs are generated from `api/openapi.sdk.yaml`, not the full spec. It
  is `api/openapi.yaml` without the operations marked `x-sdk-excluded: "<reason>"`
  (browser-only screens, sign-in ceremonies, webhook receivers, probes and
  streams) and without the schemas and tags only they used. A change to a
  marked operation leaves the file byte-identical, so no SDK is dispatched.
  Mark a new operation that only the page can use, then regenerate with
  `go run ./cmd/sdkspec api/openapi.yaml api/openapi.sdk.yaml` and
  `bunx biome format --write api/openapi.sdk.yaml`. A test fails
  if the committed file is stale, or if a cookie-only operation, a stream or
  a webhook receiver has no marker.
- `internal/dashboard` is the domain: the `PullRequest`/`Issue`/`Snapshot`
  model, the `Source`/`ForgeClient` interfaces, the `Aggregator` that
  refreshes the snapshot in the background so a request never
  blocks on either forge, and the `Service` that owns the one `Aggregator`
  (and its refresh goroutine) and rebuilds it on a settings save. Besides the
  standard library without `net/http`, it may import only `internal/apistats`
  (`depguard` in `.golangci.yml`).
- `internal/github` and `internal/forgejo` are the two adapters — thin,
  handwritten REST clients, each wrapped in a `dashboard.GenericSource`
  rather than duplicating the concurrency/error-handling logic per forge.
- `internal/auth` is passkey registration, login and sessions — `Store`
  persists users/credentials/sessions to SQLite, `Service` drives the
  WebAuthn ceremonies against `Store` and refuses registration once a user
  holds a passkey, and `RequireAuth` is the middleware that gates a handler
  on a valid session.
- `internal/settings` is the owner's GitHub/Forgejo configuration —
  `Cipher` is AES-256-GCM encryption keyed off `ENCRYPTION_KEY`, and
  `Store` persists it to SQLite with the tokens encrypted, never in
  plaintext.
- `internal/api/static` is the frontend, embedded into the binary with
  `//go:embed` — SvelteKit throughout (`web/src/routes`, built with
  `bun run build:web` and merged in by `scripts/sync-web-build.sh`),
  migrated incrementally, one page at a time, now complete.
  `web/src/routes/(app)` is that route group's own shared layout
  (header, nav — a persistent top nav plus a mobile bottom tab bar
  (`web/src/lib/shell/BottomNav.svelte`, with its More sheet) at 760px and below,
  real Svelte state —
  a shared `Footer` component (`web/src/lib/shell/Footer.svelte`, real Svelte
  state, also used directly by `web/src/routes/login`), theme
  sync), and every page under it gets that chrome, including the
  dashboard
  (`web/src/routes/(app)/+page.svelte`) and the pages that stay
  reachable without a session (`disclaimer`, `licence`, `privacy` and `help`, a
  route check in the layout rather than living outside the group). The
  dashboard is the one page with header-adjacent content nothing else
  needs (forge health, the refresh
  button) — its own plain, non-landmark markup rather than merged into
  the shared `<header>`, since a layout renders that before any child
  page's own script runs at all. `web/src/routes/login` is the one page
  genuinely outside `(app)` — no persistent nav chrome to inherit before
  a session exists. Settings
  (`web/src/routes/(app)/settings`) is where the signed-in owner sets
  their tokens and theme. There is no admin page.
- Help (`/help`) is an index of four task groups (Get connected, Merge pull
  requests, Fix a problem, Understand the board), built from the short pages
  that `USER_DOCS` in `web/src/lib/help/docs-list.ts` names, read at build time.
  They are written for the app, not cut from the long docs. A group shows only
  once it has a written page. The index ends with one link to the full docs on
  the code host, the only one: Help fetches nothing from a host. Every other
  file under `docs/` is excluded in that list, and `bun run lint:help` fails
  on a new one that is on neither list. A link from a Help page to a page Help
  doesn't ship shows as plain text. Pictures are embedded in the binary,
  because the CSP allows images from `'self'` only. See "Add a Help page"
  below and
  [the decision](docs/adr/0003-help-is-short-pages-written-for-the-app.md).
- `web/src/lib` is moving into layers, and code in them imports only downward:
  routes, then `features/<name>`, then `data` or `ui`. A feature has one entry
  file, `index.ts`, which every importer uses, and imports no other feature and
  no route. `data` and `ui` import no feature and no route, `data` imports
  nothing from `ui`, and `ui` takes only types from `data`, written as
  `import type`. Files that haven't moved yet are otherwise free in both
  directions. `bun run lint:js` (Biome) checks these rules with the plugin in
  `scripts/biome/import-layers.grit`, which reads each specifier as written and
  so can't follow one it has to resolve. It also bans what would get round these
  rules unseen: `import.meta.glob` and root-relative specifiers such as `/src/…`.
  `scripts/import-layers.test.ts` holds a case for each rule, and also walks the
  tree for the two things no plugin sees: a file loose in `lib/features`, and a
  dynamic import in a component's markup. Biome reads only the module script of
  a component that has both, so the test checks the instance script itself, and
  lists the imports it already finds there. A relaxation goes in the plugin with
  its reason. A `biome-ignore` comment would silence it, and Biome has no
  setting to refuse one, so the same test fails on any comment in `web/src`
  that names `plugin`, `lint` or `lint/plugin`. An inline `import { type X }`
  from `data` in `ui` is flagged too, since it leaves the import in the output.
- Outside connection settings and setup, web code doesn't decide behaviour or
  wording from a forge's name: the API sends the fact. `bun run lint:forges`
  fails on `github`, `forgejo`, `gitea`, `GH` or `FJ` anywhere in `web/src`:
  code, strings, markup and CSS. Comments aren't read. Each exception is a path
  or a pattern in `scripts/check-forge-names.ts`, with its reason beside it.
- A pull request's CI has one home: `web/src/lib/effective-ci.ts` combines the
  snapshot with the live fold of its jobs, and the row's pill, its buttons and
  the menu counts read that. Code elsewhere doesn't read `ci`, `checks`,
  `failingCi` or `queuedOnly` off a pull request item. `bun run
lint:effective-ci` fails on it. Its exception list,
  `scripts/effective-ci-allowlist.ts`, only shrinks and is empty. The rule is
  in `.claude/rules/derived-state.md`.
- `web/src/lib/page/Dashboard.svelte` only gets shorter while it is split by job.
  `bun run lint:dashboard-size` compares its line count (`wc -l`) with the
  count at the merge base with the base branch. It is a ratchet, not a cap: the
  split has no line limit, and no number is committed. A change that leaves the
  file longer fails: extract a job instead of adding to it. CI passes the pull
  request's base branch in `DASHBOARD_SIZE_BASE_REF`, so a stacked one is held
  to its parent. Without it, as in the hooks, the base is `origin/main`. The
  check needs that branch and the history back to the merge base.
- `cmd/forge-dashboard` is the composition root: reads environment
  variables, wires the auth service, the settings store, and the
  dashboard service, and serves the API and static files. The
  process's own `AppContext` (not the request's — see `internal/api.Deps`'s own
  comment) roots the background refresh goroutine so it outlives
  the HTTP request that started it.

## Commit messages

[Conventional Commits](https://www.conventionalcommits.org/):
`type(scope): description`, types `feat`/`fix`/`docs`/`style`/`refactor`/
`perf`/`test`/`build`/`ci`/`chore`/`revert`. Subject under 50 characters,
lowercase, no trailing full stop. commitlint enforces the shape at
commit-msg and again in CI; the length and case rules are tighter than
what it checks, so hold to them anyway.

A `feat`, `fix` or `perf` commit has to change something that ships:
`cmd/`, `internal/`, `web/`, `api/`, `go.mod`, `go.sum`, a `Dockerfile` or
`.goreleaser.yml`, and not a test, a Markdown file, or CI config.
Otherwise release-please cuts a version and a changelog entry for a change
nobody gets. Type a docs, test, CI or tooling change `docs`, `test`, `ci`,
`build` or `chore`. `scripts/check-release-type.sh` fails the commit at
commit-msg, and in CI for each commit and for the pull request title.
The one exception is a `fix(deps)` or `fix(deps-dev)` that touches only the
root `package.json` and `bun.lock`: Dependabot gives every bun bump the same
prefix.

Name a ticket in a commit message only to close it, with `Closes #N`, one per
line (`Closes #1, #2` renders nothing and closes nothing). A commit that
finishes part of a ticket leaves it out: put `Refs #N` in the pull request
description. release-please writes a line of the trailing footer block (the
`Name: value` and `Name #N` lines at the end of the message, blank lines allowed
between them) of the form `Refs #N` or `Name: #N` as `closes #N` in the release
notes, whatever the name, and GitHub closes the ticket when the release pull
request merges. Prose mentions and a `#N` in the subject render nothing. The
release-please version the pinned action bundles has no fix for that
(release-please 17.11 does).
`scripts/check-commit-refs.sh` fails the commit at commit-msg, and in CI for
each commit.

## Branching, review, and release

Every change goes through a pull request — nothing is pushed straight to
`main`. The pull request **title** has to be a valid Conventional Commit
too — `pr-title.yml` checks it, since a squash merge titles its commit with
the pull request title and uses the pull request description as the
body. The repo doesn't list the branch's commits in it, so release-please
reads one entry per pull request.

Once a pull request's checks are green, squash-merge it and delete the
branch. [release-please](https://github.com/googleapis/release-please)
reads the Conventional Commits on `main` and keeps a release pull request
open with the next version and changelog entry; merging that one tags the
release. [goreleaser](https://goreleaser.com) then builds the binaries and
pushes the `ghcr.io/alrayyes/forge-dashboard` image goreleaser's own
`dockers:` block describes. Nobody picks a version by hand.

If a release job dies after release-please created the release (a token
missing a permission, say), the release exists with no assets and a re-run
only hits `already_exists`. Dispatch the `release` workflow by hand with the
tag (`gh workflow run release.yml -f tag=vX.Y.Z`). It only repairs a
half-published release: the tag must be `vX.Y.Z`, the latest release, and
have no assets. goreleaser pushes the image and the `latest` manifest before
it uploads assets, so any other tag would be refused before a build starts.
A release that a newer one has superseded is left as it is, with a note in its
release body pointing at the newer release (v0.194.0 is one: v0.194.1 shipped
fully). This path is the safety net for a future half-published latest
release, not for catching up an old one.
After a partial upload, delete the assets from the release by hand first; a
second upload fails on `already_exists`. The dispatch builds the binaries and
the image from that tag onto the release already there. It creates no release
and moves no tag, but it does push the image tags for that version and
`latest` to ghcr.io. A dispatched run's provenance attestation names `main` at
dispatch time as the source ref, not the tag's commit, so verify with
`gh attestation verify --repo alrayyes/forge-dashboard`, not `--source-ref`.

### Area labels

Label by what the change touches. Anything that touches Go gets `backend`.
Anything that touches the UI (`web/`, Svelte, Help pages, Playwright or
component tests of the UI) gets `frontend`. A change that touches both gets
both. Every issue and pull request carries at least one, next to its type label
(such as `bug` or `enhancement`), so `gh issue list --label backend` is an
exact filter. Judge a pull request by its changed files and an issue by the
files it says it will change. Don't make a new area label.
