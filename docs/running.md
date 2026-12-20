# Running it

```sh
go build -o forge-dashboard ./cmd/forge-dashboard
mkdir -p data
export ENCRYPTION_KEY="$(openssl rand -base64 32)"   # once; keep it for later runs
DB_PATH=./data/forge-dashboard.db ./forge-dashboard
```

Then open `http://localhost:8080`, register a passkey — `RP_ID`/
`RP_ORIGIN` default to `localhost`/`http://localhost:8080`, which matches
this local run with nothing extra to set — and connect GitHub or
Forgejo from the Settings page.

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
to collect garbage hard once the heap nears 90% of it. That soft limit makes a
tight container survive a heavy moment by working harder. It does not
create memory: below what the first refresh really needs the process still
gets OOM-killed. The first log line says what it found:

```text
level=INFO msg=memory cgroupMemoryLimit=256MiB goMemoryLimit=230MiB goMemoryLimitSource=cgroup-90pct
```

`goMemoryLimitSource` is `cgroup-90pct` when the process set the limit,
`GOMEMLIMIT` when you did, and `default` when nothing limits the heap. A
container that restarts over and over shows this line again and again in
`docker logs`. The `State.OOMKilled` field in Docker can read false when the memory
controller ended the process, so count the restarts instead, or read the kernel
log:

```sh
docker inspect --format '{{.RestartCount}}' <container>
journalctl -k | grep -i 'oom'
```

A restart empties the in-memory state, and a first refresh that reads
everything is the heaviest moment. A GitHub account restarted soon after its
last refresh can
catch up instead, so measure
after a start with an empty database. For the first five minutes after a start
the page words a forge that has not answered as "starting up", not
"unreachable". A wrong token or instance URL keeps its own wording.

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

## Before you upgrade

Username-only access is gone. The upgrade deletes saved usernames and nothing
else, so a forge that had only a username shows as not connected. Sign in under
Settings, Connections. A GitHub App installation with no linked account no
longer marks Review requested until you sign in.

Pasted forge credentials are gone. The upgrade deletes the stored Forgejo token
and any installation that came from a pasted GitHub installation ID. A saved
GitHub token is kept, but it no longer reads anything and only posts Dependabot
commands. If you connected with a pasted Forgejo token, GitHub token or
installation ID, sign in under Settings, Connections after upgrading.

An instance has one owner. The first start after upgrading from a version that
allowed several users keeps the oldest user who has a passkey and deletes every
other user, once. Their sessions, API tokens, passkeys, saved credentials,
settings, hidden pull requests, queued actions and request-log rows go with
them. Outstanding invites are dropped with the invites table, and any
leftover rows of users removed earlier are deleted. A database with one user
has only those leftover rows cleared, and one with no registered user is left
alone. An instance whose owner registered on this version is never cleaned up.

Copy the database before you upgrade. Copy `DB_PATH` together with its `-wal`
and `-shm` files, with the server stopped, so the copy is complete.

The server also copies the database itself before it deletes other users, next
to the original, as `<DB_PATH>.before-single-user-<UTC timestamp>`. Only the
owner can read the copy, because it holds every secret the database does. If it
cannot be written, nothing is deleted, the log says so, and the next start
tries again. Delete the backup once you are satisfied; the server never does.

The log has one `single-user cleanup: removed user` warning per deleted user and
a summary line. A table named `single_user_cleanup` records that this step is
settled, so later starts leave the database alone. Whoever finishes the first
passkey registration on an empty instance becomes its owner, so register yours
as soon as a new instance is up.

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
runs at start. If the database is not ready for it, the command stops with the
server's refusal, so a database from an older release is never reset while it
still has several users.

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

Saved settings, ignored repositories, hidden pull requests, queued actions and
the other per-board tables used to carry a user id on every row. So did browser
sessions, API tokens, passkey labels and the request log (as an account id). They
no longer do: an instance has one owner, so the first start of this version
rebuilds each of those tables without the column and keeps the owner's rows as
they were. The webhook token and secret are copied unchanged, so a webhook you
already installed keeps working. The owner's sessions and API tokens are
copied as they are, so the owner stays signed in and those tokens still work.
Rows of any other user are not kept; the paragraphs below say when that stops
the start. The request log keeps every row. The `users` table keeps its ids,
because a passkey is registered
against that id.

The rebuild runs as two steps, settings first and then sign-in data. Each has its
own refusals and warnings, with the same wording and the same fixes as below, and
each applies once.

Before the first rebuild the server copies the database next to the original,
as `<DB_PATH>.before-migration-<UTC timestamp>`, readable only by the owner
because it holds every secret. The rebuild is one transaction: if it fails, the
database is as it was, the log says why, and the server does not start. Restore
the copy, or fix the cause and start again. A new instance has nothing to
rebuild and takes no copy. To go back to an older release, restore the copy
first: the older release would not find its tables and would start from empty
settings.

A database that still holds several users from before the single-user release
stops with `run the previous release first`. Upgrading takes two releases: start
the release that removes the extra users first, let it finish, then start this
one. A refused start writes nothing and takes no copy.

Settings rows keyed to a user that is not in the `users` table belong to nobody,
so that rebuild refuses them, whether or not the owner has rows in the same
table. The message names the table and the user ids and gives the `DELETE` that
clears them. Copy the database file, run it, and start again. Nothing is deleted
for you. The sign-in rebuild treats sessions, API tokens, and passkey labels of
an
unknown user the same way, unless the earlier release's clean-up ran on this
database (it leaves a `single_user_cleanup` table). That clean-up removed such
rows without a word, so there the rebuild drops them and logs the table, the
count, and the user ids.

Rows of another user who still exists, left beside the owner's by a second
registration after the extra users were removed, are not an error: the owner
wins, and the log has one warning per table with the dropped row count and the
user ids. Those rows survive only in the copy. The log never holds a token or a
session value. The owner is the oldest user who holds a passkey, the same user
the earlier clean-up keeps, or the oldest user when none holds one.

The earlier release keeps the oldest user who holds a passkey. If the database
has several users and none holds a passkey, that release has nothing to keep and
writes no marker, so the rebuild does not wait for it. It goes on only when the
other users hold no settings (forge tokens, webhook secret and so on), sessions,
API tokens or passkey labels: they are abandoned registrations, and the oldest
user wins. If one of them still holds any, the
server says which user and table and stops. Delete the users you do not want
from `users` and their rows (copy the file first), then start again. A settings
table that already holds rows beside the old one stops the upgrade, so nothing
is overwritten.

The earlier clean-up deleted a removed user's sessions and API tokens with the
user. Once this version has rebuilt those tables they carry no user, so a later
clean-up can no longer revoke them by user. This version has no second user to
remove, so run the earlier release first, as the preceding steps describe.

Delete the copy once you are satisfied; the server never does. A start that
fails on its first step removes the copy it took, since the database is as it
was.
