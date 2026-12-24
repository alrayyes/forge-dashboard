# Running it

```sh
bun install --frozen-lockfile && bun run build:web   # the web interface
go build -o forge-dashboard ./cmd/forge-dashboard
mkdir -p data
export ENCRYPTION_KEY="$(openssl rand -base64 32)"   # once; keep it for later runs
DB_PATH=./data/forge-dashboard.db ./forge-dashboard
```

Then open `http://localhost:8080` and register a passkey. `RP_ID` and
`RP_ORIGIN` default to `localhost` and `http://localhost:8080`, which matches
this local run with nothing extra to set. Then connect GitHub or Forgejo on the
setup page it sends you to.

## Docker

The `/data` directory the image ships is where the database goes — mount
a volume there, or every passkey and every saved credential is gone the
moment the container is recreated:

```sh
docker build -t forge-dashboard .
export ENCRYPTION_KEY="$(openssl rand -base64 32)"   # once; keep it for later runs
docker run --rm -p 8080:8080 \
  --cap-drop=ALL --security-opt=no-new-privileges --read-only \
  --memory=256m --cpus=0.5 --pids-limit=64 \
  -v forge-dashboard-data:/data \
  -e RP_ID=localhost -e RP_ORIGIN=http://localhost:8080 \
  -e ENCRYPTION_KEY \
  forge-dashboard
```

The image carries a `HEALTHCHECK` that runs `/forge-dashboard healthcheck`,
which asks `GET /readyz`. It means "can serve": the database answers and its
tables exist. It does not wait for the first dashboard refresh, which the app
starts itself as the process boots, from the credentials saved in Settings. A
fresh installation with nothing saved has no refresh to start. The database ping
gets 2 seconds and its result is reused for about 3, so a stuck database answers
503 instead of hanging the probe. On SIGTERM it answers 503 at once, then the
server waits `SHUTDOWN_DRAIN` before it stops. A 200 also reports the
`goroutines` and OS `threads` the process holds. The container's process limit
counts threads, so watch `threads` to see growth before the healthcheck can no
longer start. A refresh from six tabs against a 20-repo test forge peaked at
18 to 20 threads, the runtime baseline. Nothing in the code enforces that
bound, so `--pids-limit=64` is margin over a measurement, not a guarantee.
Read it with:

```sh
docker inspect --format '{{.State.Health.Status}}' <container>
```

Readiness does not wait for the forges, on purpose. The first refresh starts as
the process boots, so it is usually done by the time the deploy has settled and
you sign in, but a slow forge never holds the container back. Ready means the
app can serve its last saved view, and tying it to a third-party outage would
take the dashboard down with the forge. After a restart the page shows the
saved rows with a "Starting up, showing data from" line and a "starting up"
chip for each forge, until a fetch from the forge has answered in time. When
the saved rows are less than five minutes old the page shows none of that and
looks as it did before the restart; it shows the wording only for older rows.
A forge is drawn as unreachable when a fetch fails, or when three passes in a
row have gone unanswered.

How long each forge's first read takes is logged at the start, as `first full
read since start` with its `duration` and `since_start`. A pass that misses its
deadline logs the pass number and time since start as well.

`starting` is normal for up to 30 seconds after boot, then `healthy`. A
healthy container stays healthy when a forge goes unreachable. That shows
on the dashboard, not here. `GET /healthz` stays the cheap liveness answer
(the process is up). In Compose, `depends_on` with
`condition: service_healthy` waits on the same state.

Generate `ENCRYPTION_KEY` once and keep it — losing it makes every saved
credential unrecoverable, and you have to re-enter them from the
Settings page.

The published image is `ghcr.io/alrayyes/forge-dashboard`, built and
pushed on every release by `.goreleaser.yml`'s `dockers:` block — tagged
by version and `:latest`, `linux/amd64` and `linux/arm64`.

## Memory

Give the container **256 MiB** (`--memory=256m`, or `mem_limit: 256m` in
Compose). That figure is a cautious recommendation: an instance tracking many
repos on a 64 MiB limit can be OOM-killed during the first full refresh after a
start. The peak depends on how many repos you track. The only measurement so far
is against a synthetic account, and it holds the recommendation with room to
spare (see [Measuring the peak](#measuring-the-peak)).

The process reads the container's limit at start (cgroup `memory.max`, or the
v1 equivalent) and, unless you set `GOMEMLIMIT` yourself, tells the Go runtime
to start collecting garbage once the heap nears 50% of it, so a 256 MiB
container gets a 128 MiB soft limit. Without a limit near the live data, the heap
grows to about twice what the process really holds before each collection. Half
the container keeps it closer to that, and leaves room for what the soft limit
does not count (SQLite, below). The soft limit also makes a tight container
survive a heavy moment by working harder. It does not create memory: below
what the first refresh really needs the process still
gets OOM-killed. The first log line says what it found:

```text
level=INFO msg=memory cgroupMemoryLimit=256MiB goMemoryLimit=128MiB goMemoryLimitSource=cgroup-50pct
```

`goMemoryLimitSource` is `cgroup-50pct` when the process set the limit,
`GOMEMLIMIT` when you did, and `default` when nothing limits the heap. A
container that restarts over and over shows this line again and again in
`docker logs`. The `State.OOMKilled` field in Docker can read false when the memory
controller ended the process, so count the restarts instead, or read the kernel
log:

```sh
docker inspect --format '{{.RestartCount}}' <container>
journalctl -k | grep -i 'oom'
```

The Go limit does not cover SQLite. Its library allocates outside the Go heap,
so the database is bounded in its own settings, fixed in the code and not
configurable:

- At most **4** open connections. One stays open while idle, and any other
  closes at once or after 5 minutes.
  Four rather than one: a write transaction holds its connection, and a query
  from inside it needs another, so a cap of one would wait on itself.
- `cache_size` of **-2048**, a 2 MiB page cache per connection (a negative
  value counts KiB).
- `mmap_size` of **0**, so the database file is never memory-mapped.
- `journal_size_limit` of **64 MiB**, so the write-ahead log shrinks back
  after a checkpoint.

Together that is under 10 MiB of cache however large the database grows.

A restart empties the in-memory state, and a first refresh that reads
everything is the heaviest moment. A GitHub account restarted soon after its
last refresh can
catch up instead, so measure
after a start with an empty database. For the first five minutes after a start
the page words a forge that has not answered as "starting up", not
"unreachable". A wrong token or instance URL keeps its own wording.

### Reading what the process holds

A signed-in session (or an API token, or the `get_memory_stats` MCP tool) can
read `GET /api/v1/stats/memory`. It answers from memory the process already
has: no forge call, and no forced garbage collection. The one costly step is
measuring the snapshot, which encodes it once and then reuses that figure until
the snapshot changes. A forced collection would pause the process to give a
figure `heapLiveBytes` already gives, the heap the last collection found
reachable.

`runtime` comes from Go's `runtime/metrics`:

- `heapLiveBytes`, `heapObjects`, `heapInUseBytes`, `heapFreeBytes`,
  `heapReleasedBytes` and `heapGoalBytes` describe the heap.
- `stackBytes`, `otherSysBytes` and `totalSysBytes` cover the rest of what
  the runtime mapped.
- `gcCycles`, `lastGcPauseSeconds` and `lastGcAt` describe collection. The
  pause comes from `runtime/debug`, since `runtime/metrics` only keeps a
  histogram of them.
- `softLimitBytes` is the limit from the section above (0 when none).
- `headroomBytes` is `heapInUseBytes` less `heapLiveBytes`: garbage waiting
  for a collection plus span slack. A container that sits near its limit with a
  small `heapLiveBytes` is holding headroom, not data.
- `residentBytes` is `totalSysBytes` less `heapReleasedBytes`, an upper bound
  on what the runtime keeps in physical memory. Set it beside the container's
  own reading (`memory.current`, or `docker stats`): a gap that stays means
  memory outside the Go heap, such as the page cache or SQLite's own.

`owners` lists the large in-memory stores, the biggest first, with `entries` and
`bytes`, and `ownersBytes` is their sum. Job logs and images are counted exactly
(`approximate: false`). The others (the snapshot, which is measured by encoding
it as JSON, the check and webhook caches, the closed-issue and closed pull
request ledgers, the API counters, the event buffer and open check streams) are
estimates from a size per entry, so read them to rank the stores, not to the
byte. If `ownersBytes` is far below `heapLiveBytes`, the difference is in a
store this list doesn't cover yet: the vulnerability-record client and the
advisory caches of the forge clients.

`diskCaches` lists the caches kept on disk, which are not memory and are not in
`ownersBytes`. The thumbnail cache (below) reports `enabled`, `entries`,
`bytes`, `maxBytes`, and `hits` and `misses` since the start. `enabled: false`
means it is off or its directory could not be used.

### Measuring the peak

The peak resident set of a fresh start is the high-water mark the memory
controller keeps after the first refresh finishes. It needs the real account,
so it is measured on the deployment, not in CI:

1. Start the container with a limit well over what you expect, such as
   `--memory=512m`, against the real account, and wait for the first refresh
   (the page stops saying "starting up").
2. Read the high-water mark from the host (cgroup v2, kernel 5.19 or newer):

   ```sh
   id=$(docker inspect --format '{{.Id}}' <container>)
   numfmt --to=iec "$(cat /sys/fs/cgroup/system.slice/docker-$id.scope/memory.peak)"
   ```

   `docker stats --no-stream --format '{{.MemUsage}}' <container>` shows the
   current use only, so sample it every second through the refresh and keep the
   largest value if `memory.peak` is not available.

3. Repeat from a restart (`docker restart`) two or three times and keep the
   largest value.
4. Note the number, the repo count, and the date for your own records.

#### Synthetic account (2026-11-17)

No real large account was available, so the first figures come from a synthetic
one. `scripts/memory-bench/` holds the harness: `fake-github.go` is a fake
GitHub API that serves N repositories through the account-wide GraphQL query a
refresh makes, and `run.sh` builds the image, seeds a dummy token (nothing real
is contacted), runs the container with a memory limit on the host network, and
reads `memory.peak` and the process's `VmHWM` after the first refresh.

What it models: per repo, the open pull requests cycle 0, 0, 1, 1, 1, 2, 2, 3,
4, 6 (two on average, each with a 2 KiB body, two labels, a review thread and
eight check runs) and the open issues cycle 0, 0, 0, 1, 1, 2, 3, 5, 8, 12 (3.2
on average). Every repo has a default branch with ten check runs, three check
suites and a release. What it leaves out: Dependabot alerts and webhook lists
come back empty, per-pull-request detail fetches and the live stream are not
exercised, and real bodies, check names and logins vary in size. A real account
can sit above or below these figures, so add its number beside them.

| Date       | Tracked repos | PRs per repo  | Peak at `--memory=512m` (`memory.peak` / `VmHWM`) | Smallest limit that held |
| ---------- | ------------- | ------------- | ------------------------------------------------- | ------------------------ |
| 2026-11-17 | 50            | 2 (synthetic) | 30 / 38 MiB                                       | 24 MiB                   |
| 2026-11-17 | 200           | 2 (synthetic) | 50 / 52 MiB                                       | 40 MiB                   |
| 2026-11-17 | 500           | 2 (synthetic) | 72 / 74 MiB                                       | 64 MiB                   |
| 2026-11-17 | 1000          | 2 (synthetic) | 105 / 116 MiB                                     | 64 to 96 MiB             |
| 2026-11-17 | 2000          | 2 (synthetic) | 180 / 189 MiB                                     | 128 MiB                  |

Each peak is the largest of one start and three `docker restart`s, from
`scripts/memory-bench/run.sh peak <repos>`. The limit was found with
`scripts/memory-bench/run.sh min <repos> <limits...>`, stepping up until a limit
survived the same four starts. "Held" means no OOM kill and no restart by
Docker (`--restart=on-failure:2`, so `RestartCount` stays 0). Limits that failed
were OOM-killed and restarted twice: 16 MiB at 50 repos, 32 MiB at 200, 40 and
48 MiB at 500 (56 MiB restarted once in four starts), 48 and 56 MiB at 1000, 64
and 96 MiB at 2000.

Read the smallest limit as a floor on this workload, not a target, and as
noisy near the edge. It is lower than the peak because the soft limit above
makes the runtime collect hard, and a container at its floor spends that time
in the garbage collector. Whether a start survives there depends on timing: at
1000 repos, 64 MiB held in two of four repeat runs and was OOM-killed twice in
the other two (48 and 56 MiB always failed), so the table gives 64 to 96 MiB.
The 96 MiB upper end was not measured at 1000 repos. It is inferred from the
2000-repo run, where 96 MiB was killed and 128 MiB held. The 500-repo figure is
as soft. The 256 MiB recommendation is about 1.4
times the 180 MiB peak of the largest synthetic account here (2000 repos) and
twice its 128 MiB floor, and leaves the room real bodies and check lists need,
so it stands.

## Thumbnail cache

Resized images are kept in memory for five minutes. Behind that, the server
keeps the resized thumbnails of public images in a directory on disk, so a page
opened after that, or after a restart, does not download and scale the same
image again. Every request still goes through the memory cache first and the
disk second.

- **Where.** `IMAGE_CACHE_DIR`. By default, `cache/thumbnails` inside the
  directory that holds `DB_PATH` (`/data/cache/thumbnails` in the image), so
  the container needs nothing beyond the volume the database already uses. The
  server creates it and only ever writes files it names itself there. It never
  takes a path from a request.
- **How big.** `IMAGE_CACHE_MAX_MB`, default 256. When a new thumbnail would go
  over it, the least recently used files are deleted first.
- **How long.** `IMAGE_CACHE_TTL`, default `24h`. A file is not served past it,
  so a replaced image shows its new version within that time. A changed
  address is a different file at once.
- **Turn it off.** `IMAGE_CACHE_DIR=off`. Memory caching is unaffected.
- **What is kept.** Only a resized thumbnail of an image fetched the way
  a browser would fetch it, with no account credential. An image read with the
  linked account's token, such as one in a private repository or any image on a
  Forgejo instance you linked, is never written to disk, so a file there can't
  show it to someone the forge would refuse. The full-size original is not kept
  either.
- **If the directory can't be used.** A missing, read-only or full directory
  never fails an image request. The server logs one warning and goes on without
  the disk tier. On a container with `--read-only`, make sure the volume at
  `/data` is writable (it must be for the database) or set `IMAGE_CACHE_DIR` to
  another writable mount. Without a volume, the cache lives and dies with the
  container, which is safe but saves nothing across a restart.

## Before you upgrade

**Run v20.0.0 first.** This release can only open a database that v20.0.0 or
later has already run on. If yours is older, the server says
`run v20.0.0 first, then start this release` and doesn't start. It writes
nothing, so the database stays as it was. A new install needs none of this.

1. Copy the database. Copy `DB_PATH` together with its `-wal` and `-shm` files,
   with the server stopped, so the copy is complete.
2. Start v20.0.0 once, with the same `DB_PATH` and `ENCRYPTION_KEY`, and let it
   finish starting. If it says to run an earlier release first, do that.
3. Start this release.

Coming from an older release, you can lose some saved connections on the
way. v19.0.0 deletes the stored Forgejo token and any installation that came
from a pasted GitHub installation ID. v20.0.0 deletes saved usernames. The
first start of the release that retires the saved GitHub token erases it, and
Dependabot commands then go out as your linked account. Sign in again under
Settings, Connections.

An instance has one owner. Whoever finishes the first passkey registration on an
empty instance becomes its owner, so register yours as soon as a new instance
is up.

## Lost your only passkey

An instance has no email or SMS recovery. Whoever controls the host can reopen
registration with a command of the same binary, run with the same `DB_PATH`
as the server. It needs only the database, so `ENCRYPTION_KEY` is not required
for this command. This is also the way back in when the only passkey is one
kept on a security key from before sign-in went discoverable: no device offers
it, so the sign-in prompt finds nothing. The login page names this command after
a second failed prompt in a row. The distroless image has no shell, so
call the binary directly, without a terminal:

```sh
docker exec <container> /forge-dashboard reset-passkeys --yes
# without Docker:
DB_PATH=./data/forge-dashboard.db ./forge-dashboard reset-passkeys --yes
```

The command:

- clears the owner's passkeys and signs every session out;
- keeps the user row, so every saved setting and the webhook token stay, and the
  passkey you register next attaches to that same user;
- keeps API tokens, unless you add `--tokens`;
- copies the database first, next to the original, as
  `<DB_PATH>.before-reset-passkeys-<UTC timestamp>`, readable only by its owner
  because it holds every secret the database does. Delete it once you are
  satisfied; the server never does;
- logs a `reset-passkeys: cleared the owner's passkeys` warning with what it
  removed.

The command applies any pending schema upgrade first, the same one the server
runs at start. A database too old to upgrade stops the command with the
server's refusal, and nothing is reset.

If the owner still has a passkey, the command refuses until you pass `--yes`.
With no passkey registered it changes nothing and says registration is already
open.

**Registration is open to anyone who can reach the site until the owner
finishes a passkey.** Run the command when you are ready to register, open the
site straight away, and register. If a stranger finishes first, they become the
owner of your settings. Run the command again, then register yours.
Restrict who can reach the instance while the window is open if it is exposed
to the internet.

## Schema upgrades

The database records its schema version. A start runs whatever steps are newer
than that. Before the first one it copies the database next to the original, as
`<DB_PATH>.before-migration-<UTC timestamp>`, readable only by its owner because
it holds every secret. If a step fails, the database is left at the last step
that completed, the log says why, and the server does not start. A new instance
has nothing to run and takes no copy.

The steps of releases up to v20.0.0 are gone from the code, so an older database
is refused: see [Before you upgrade](#before-you-upgrade). A database from a
newer release is refused too. To go back to an older release, restore a copy of
the database from before the upgrade.

The server never deletes a copy it made, so delete them once you are satisfied.
That includes any `.before-single-user-` or `.before-migration-` file an earlier
release left.

## Which runners it checks

The [offline-runner line under Needs you](offline-runners-under-needs-you.md)
and the "No runner is online" wording on a waiting run read two levels of
self-hosted runner, on GitHub and on Forgejo:

- **The repository's own runners.** Always. Where the forge refuses the list,
  the dashboard says nothing about runners for that repository.
- **The organization's runners, when the repository belongs to one.** Only the
  online ones count, and only when none of the repository's own is online, so a
  runner registered once for the organization stops the row from saying none is
  online. On GitHub the token needs read access to the organization's
  self-hosted runners (a classic token's `admin:org` scope, or the App's
  **Self-hosted runners: Read** organization permission). On Forgejo the account
  must be allowed to list the organization's runners. Where it can't, or the
  list fails, the row says nothing about runners rather than guessing.

Runners of a person's account and instance-wide runners are not read. A
repository that only has one of those can still be told no runner is online.
