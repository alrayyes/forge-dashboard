# Configuration

Everything the process itself needs is environment variables — no
config file, and nothing forge-related, since that's set from Settings now (see
[Connect GitHub](connect-github.md) and
[Connect Forgejo](connect-forgejo.md)):

| Variable                        | Required                                     | Default                    | Meaning                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| ------------------------------- | -------------------------------------------- | -------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ADDR`                          | no                                           | `:8080`                    | Listen address.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `DB_PATH`                       | no                                           | `/data/forge-dashboard.db` | Where passkeys, sessions, and the owner's encrypted forge credentials live. It also holds a cache of what the dashboard last learned from the forges: GitHub's `ETag` answers (at most 20 megabytes, the least recently used dropped first), the last snapshot, the webhook checks and when each webhook delivery last arrived. The cache is keyed by credential and repository, and is safe to delete: the next start begins empty and refills it.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `RP_ID`                         | no                                           | `localhost`                | The WebAuthn relying party ID — set to your real domain in any real deployment.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `RP_ORIGIN`                     | no                                           | `http://localhost:8080`    | The WebAuthn relying party origin — set to the real `https://` origin users reach this at.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `TRUSTED_PROXIES`               | no                                           | private ranges             | The reverse proxies whose `X-Forwarded-For` is believed when the sign-in and registration endpoints count a client's requests: comma-separated addresses or CIDR ranges, or `none` to trust no proxy. By default, the private and link-local ranges (the local machine included), where a proxy in front of this service sits. Set it to the proxy's own address when it connects from elsewhere. A request from any other address is counted by its connection address, whatever it sends. The proxy must forward the client address in `X-Forwarded-For`. A request from a trusted proxy that sends none shares one bucket with every other such request (20 at once, then one every 6 seconds), so a flood can delay a sign-in, and the server logs a warning. Direct Docker with the default settings is this case, since the gateway address is in the default ranges. Use `none` when nothing sits in front and the real client address reaches the service. See [When sign-in says to wait](when-sign-in-says-to-wait.md).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `ENCRYPTION_KEY`                | **yes**                                      | —                          | Base64-encoded 32-byte key for encrypting forge tokens, and a GitHub App saved in the board, at rest. Generate with `openssl rand -base64 32`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `GITHUB_APP_ID`                 | no                                           | —                          | The numeric ID of this deployment's GitHub App — see **GitHub App support** below. Unset, no installation is read.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `GITHUB_APP_PRIVATE_KEY_BASE64` | **yes, if `GITHUB_APP_ID` is set**           | —                          | Base64-encoded PEM private key for that App, downloaded from its GitHub settings page. Validated at startup — a malformed key fails loudly there, the same way a bad `ENCRYPTION_KEY` does.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `FORGEJO_OAUTH_CLIENT_ID`       | no                                           | —                          | The client ID of an OAuth app registered on your Forgejo. Setting both this and the secret turns on Connect with Forgejo. See [Forgejo OAuth](#forgejo-oauth).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `FORGEJO_OAUTH_CLIENT_SECRET`   | **yes, if `FORGEJO_OAUTH_CLIENT_ID` is set** | —                          | That app's client secret. Never shown by the API or written to logs.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `GITHUB_APP_CLIENT_ID`          | no                                           | —                          | The GitHub App's client ID (on its settings page, not the numeric `GITHUB_APP_ID`). Setting both this and the secret turns on Connect with GitHub. See [GitHub account sign-in](#github-account-sign-in).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `GITHUB_APP_CLIENT_SECRET`      | **yes, if `GITHUB_APP_CLIENT_ID` is set**    | —                          | A client secret generated for that App. Never shown by the API or written to logs.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `GITHUB_APP_SLUG`               | no                                           | —                          | The App's URL name, the last part of `github.com/apps/<slug>`. The first-login setup page uses it to link to the App's install page. Unset leaves that link out. Letters, digits and hyphens only; anything else fails at startup.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `REFRESH_INTERVAL`              | no                                           | `20m`                      | How often the backend re-polls a signed-in user's forges, as a Go duration (`2m30s`, `10m`). The minimum is `1m`: a positive value below it (say `30s`) is logged and raised to `1m`. A zero or negative value, like a value that is not a duration, is logged and falls back to the default. A safety net now that every tracked repo gets a webhook, so lower it if you're not relying on those. The wait stretches to four times this value, up to 2 hours (80 minutes at the default), only while every tracked repo currently has a confirmed webhook. It stays at this value when any of these holds: no webhook path is configured, no repos are tracked yet, the credential can't manage hooks, a repo has no hook or its hook check failed, a forge's last fetch failed or it has not reported, or a repo could not be fully fetched. A repo that has been failing for at least three times this value of clock time, counted from its first failed fetch, stops counting, so one broken repo doesn't hold the short wait for the rest (a restart starts that count again). An ignored repo with a healthy hook still counts as covered. Only the live check counts here, so a repo that merely had a delivery earlier is covered in Settings, Repositories but not for this wait. The wait is re-checked at each refresh, so a lost webhook can take up to one stretched wait to be noticed. A value you set is the shortest the wait ever gets, and one over 2 hours is never shortened. See [Why a forge limits your requests](why-the-forge-limits-your-requests.md). |
| `IDLE_AFTER`                    | no                                           | `15m`                      | How long nothing may have used the dashboard before the backend stops its scheduled refresh, as a Go duration. A signed-in request or a visible tab in use counts; a stream, a hidden tab or a failed request doesn't. The first use after a rest refreshes once. Webhook-driven refreshes, Refresh now and the CI poll are unaffected, and the schedule keeps running while a pull request is armed for auto-merge or waiting for auto-update. Set `0s` to refresh on schedule whoever is there. A negative value, like a value that isn't a duration (`15` with no unit, say), is logged and falls back to the default. What still runs while it rests is in [Why a forge limits your requests](why-the-forge-limits-your-requests.md).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `SHUTDOWN_DRAIN`                | no                                           | `5s`                       | How long `/readyz` answers 503 after SIGTERM before the server stops accepting connections, so a router polling it takes the container out of rotation first. `0s` skips the wait. After the wait the server stops taking new connections and gives in-flight requests up to 5 more seconds to finish before the process exits; a request still running then is cut. Open live-update streams are ended as the wait finishes, so a tab left open doesn't use up those seconds. A negative value, like a value that isn't a duration, is logged (naming the value) and falls back to the default. The queued request-log rows then get at most 5 seconds to be written before they're dropped, so the worst-case stop time is this value plus 10 seconds: 15 seconds at the default. Set the container's stop grace period (`stop_grace_period` in Compose) higher than that. the default of 10 seconds is shorter and would SIGKILL the process mid-flush. A request stuck waiting on a locked database holds the stop up for its 5 seconds at most.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `IMAGE_CACHE_DIR`               | no                                           | `/data/cache/thumbnails`   | Where resized thumbnails are kept on disk behind the memory cache. By default, `cache/thumbnails` beside `DB_PATH`. `off` turns the disk cache off. See [Thumbnail cache](running.md#thumbnail-cache).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `IMAGE_CACHE_MAX_MB`            | no                                           | `256`                      | The most the thumbnail cache keeps on disk, in megabytes. The least recently used go first. A value that isn't a positive number is logged and falls back to the default. See [Thumbnail cache](running.md#thumbnail-cache).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `IMAGE_CACHE_TTL`               | no                                           | `24h`                      | How long a kept thumbnail is reused, as a Go duration. A value that isn't a positive duration is logged and falls back to the default. See [Thumbnail cache](running.md#thumbnail-cache).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `CI_POLL_INTERVAL`              | no                                           | `1m`                       | How often the backend re-checks just the open pull requests whose CI is still pending, or that have GitHub's own auto-merge armed (GitHub merges those by itself, and without a webhook the board would otherwise learn of it at the next full refresh; one is polled for as long as it stays armed, and not at all while the forge's budget is spent), as a Go duration. The minimum is `10s`: a positive value below it is logged and raised to `10s`. This is the shortest gap: GitHub's pull requests are read together in one query per 25, a pull request that reads the same after a poll waits twice as long next time up to 15 minutes, and a GitHub pull request whose head commit keeps getting signed check events from the webhook isn't polled for checks. It also asks Forgejo whether a failed or cancelled pull request has a newer status, which is how a rerun of its jobs shows up. A fallback for Forgejo, which has no commit status webhook event (see [Which events the webhook listens for](which-events-the-webhook-listens-for.md)) — set to `0s` to turn it off if you don't need it. A negative value, like a value that isn't a duration, is logged and falls back to the default.                                                                                                                                                                                                                                                                                                                                                                   |
| `WEBHOOK_MIN_INTERVAL`          | no                                           | `30s`                      | The least time between two webhook-driven refreshes of one repo, as a Go duration (`10s`, `1m`). A delivery inside it waits for it to pass, and the one refresh then reads everything that arrived meanwhile. `0s` turns the throttle off, leaving only the 2-second quiet window and the 5-second cap. A value that isn't a duration, or is negative, stops the start with a message naming the variable. Raise it to spare a struggling forge, lower it so a rerun check shows sooner. On GitHub a repo whose refreshes are costly waits longer, whatever this says. See [How fast the board reacts to a webhook](how-fast-the-board-reacts-to-a-webhook.md).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `SERVER_EVENTS_RETENTION`       | no                                           | `168h`                     | How long a [server event](../ARCHITECTURE.md#server-events) is kept, as a Go duration, at most `720h` (30 days). A value that isn't a duration, is zero or less, or is over that stops the start with a message naming the variable.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `SERVER_EVENTS_MAX_ROWS`        | no                                           | `100000`                   | How many server events are kept, newest first, at most `1000000`. A value that isn't a whole number over zero, or is over that, stops the start with a message naming the variable.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `OSV_ADVISORIES`                | no                                           | `off`                      | Whether a Forgejo repo's open dependency advisories are read, from its lock files, in the root or any subdirectory (`package-lock.json`, `bun.lock`, `composer.lock`, `poetry.lock`, `uv.lock`, `Cargo.lock` and `go.mod`), matched against [OSV](https://osv.dev). **Off by default.** Set `on` (or `true`, `1`) and the package names and versions in those files are sent to `api.osv.dev`, private repos included. Only the instance's own host and non-public registries are kept out; a private Go module on another host, a private scoped package on the public npm registry, or any Composer package, is still sent by name, which is why this is opt-in. Nothing else is sent, and the log says so at startup. Off, Forgejo rows are `unknown` with the reason `not_enabled`. GitHub repos are unaffected, they read Dependabot alerts. See [Privacy](../README.md#privacy).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `FEDERATED_AVATARS`             | no                                           | `on`                       | Whether the server fetches avatars from Gravatar and Libravatar when a forge links or redirects there. Those services receive the avatar hash, the server's IP address and its `User-Agent`. Set `off` (or `false`, `0`) and no request goes to them; the author shows an initial. A saved instance on one of those hosts still serves its own images. A value that isn't understood also turns it off, and the log says so. See [Privacy](../README.md#privacy).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `LOG_LEVEL`                     | no                                           | `info`                     | `debug`, `info`, `warn`, or `error`. `debug` logs every outbound request to GitHub, Forgejo and OSV (method, URL) — turn it on to diagnose a request-volume spike from the process's own logs instead of reasoning about the code from the outside.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |

Repository discovery is automatic. With a linked account, the dashboard
lists every repository you have push access to — on GitHub, one GraphQL
query returns that whole list along with every repo's open pull requests,
open issues, and CI status in a single request (drawing from GraphQL's
own separate rate-limit pool, not the REST budget everything else on the
account shares); on Forgejo, `GET /user/repos`. A GitHub App installation
discovers its repos differently, because GraphQL's `viewer` field means "the
authenticated user," which an installation access token has none of, so
this path lists the installation's own granted repos via REST
`GET /installation/repositories` instead, then still fetches each one's
open pull requests/issues/CI status via GraphQL (`repository(owner:,
name:)`, which has no such restriction). Either way
there's no per-repo allowlist to maintain — archived and forked
repositories are excluded automatically, on both forges, in every mode.
On Forgejo, a mirrored repository is excluded too — a pull mirror has no
pull requests or issues of its own to poll, and its canonical home is
whichever forge it's mirrored from.

Each pull request also carries its review state (`review` in
`/api/v1/dashboard`: decision, approvals, requested reviewers). The **Ready**
and **Needs review** pills read the server's own answers,
`readyToMerge` and `needsReview` on each pull request, so the page holds no
definition of either. On GitHub that rides on fields of the same GraphQL query,
so it costs no extra requests. On Forgejo the requested reviewers come with the
pull request list, but approvals take one `GET
/repos/{owner}/{repo}/pulls/{index}/reviews` call per open, non-draft pull
request. Those results are cached until the pull request's `updated_at` changes,
so after the first refresh a quiet dashboard spends none of them. A pull request
that closed or merged drops out of that cache on the next refresh of its repo. A
pull request whose review state couldn't be read has no `review` and never
matches the filter. Needs review means a review is outstanding: the forge
requires one, or a reviewer was asked and hasn't answered. A pull request nobody
was asked to review doesn't count.

The **Review requested** pill keeps the pull requests that ask
you in particular: `reviewRequestedFromMe` on each pull request, which the
server matches, ignoring case, against your login on that forge. With a GitHub
account connected that's the account's own login, and on Forgejo the linked
account's name. With no account linked on a forge, none of that forge's pull
requests match. The board never waits for GitHub to say who you are, so just
after a restart the mark can take one more update to appear. It adds no
requests to each refresh, since the requested reviewers' names come with the
data already fetched.

Each pull request also counts its review comments, `reviewComments` in
`/api/v1/dashboard`, and the review threads still open, `unresolvedThreads`.
Ordinary conversation comments are counted apart, as `conversationComments`, and
the row's comment pill shows the sum of the two. GitHub reads the review numbers
from the review threads in the pull request query, so it costs no request. It
reads the first 30 threads, so a pull request with more reports fewer than it
has. Forgejo's count is the sum of each review's
comments from the reviews call that already feeds `review`, so a draft
reports 0. Forgejo gives no resolved state without a request per review, so its
`unresolvedThreads` is `null`: unknown, not zero.

`lastCommentAt` says when the newest comment, conversation or review, was
written: its creation time, so an edit doesn't move it. GitHub reads it from the
same query, the newest conversation comment and the newest comment of each of
the first 30 review threads, so it costs no request. Forgejo's pull request
payload has only a count, so the newest conversation comment is read with one
request per pull request, at most 10 a refresh across a repository's pull
requests and issues, and kept until the pull request changes. A pull request
with line comments, or a draft, leaves the field out there.
GitHub returns the oldest 30 review threads, so on a pull request with more than
30 a newer comment in a later thread is missed and the time can read older than
the truth.

Each row shows that as a pill beside the other status pills. While threads
are still unresolved it is outlined, with an amber dot and `2 open`: only the
open count, since that's the part to act on. The total stays in the pill's
accessible name, in its tip and in the pull request's pop-up. Otherwise, when
every thread is resolved, the server sent no open count or the forge can't say
(Forgejo, where `unresolvedThreads` is `null`), the pill has no fill or outline,
only an icon and the number of comments, review and conversation together.
A pull request with no comments shows nothing. The pill is a link to the pull
request's files-and-review view on the forge, or to the pull request itself when
it has only conversation comments, opened in a new tab. Its accessible name is
the full sentence, such as "7 review comments, 2 unresolved threads", or "3
comments" once a conversation comment is in the count.
Hovering the pill, or focusing it by keyboard, shows a tip with the same
sentence and, where the server sent `lastCommentAt`, when the newest comment
was written: "3 comments, 1 open thread. Last comment 2 hours ago." The tip
holds no comment text. Escape hides it and focus stays on the pill. Where the
time is unknown, the tip leaves that sentence out.

`awaitingWorkflowApproval` is true when GitHub is holding a workflow run on the
head commit until someone approves it (a check run counted as `ACTION_REQUIRED`
in the checks summary). It adds no request, and it is false when that summary
belongs to an earlier commit. Runs a first-time contributor's pull request
holds create no check runs, so when a required check hasn't reported the
dashboard asks the repository's Actions runs for the head commit once, and a
held run sets it too, with `ci` failing instead of pending. It can be true
while `ci` is pending or failing for another reason. A third-party check that
concludes `action_required` counts too. Forgejo
always reports false. The page reads `runAwaitingApproval` (`waiting`,
`not_waiting` or `unknown`) instead, which says `unknown` where this field can
only say false; `awaitingWorkflowApproval` stays on the API for now.

The **Conflicting** pill keeps the pull requests with a merge conflict, so
they can be fixed in one pass. It reads the `mergeStatus` of each pull request,
`conflicting`, the same field behind the row's conflict warning, so the page
holds no rule of its own. A draft that conflicts is listed too.

The **Out of date** pill keeps the pull requests whose base branch has
moved on, so they can be updated in one pass. It reads the `behind` and `empty`
fields of each pull request, the same ones the row's Out of date badge reads
(the badge itself is left off a row with a live Update branch button, except
a bot row, or a confirmed conflict), and leaves out an empty pull request,
which has nothing to update.

Draft pull requests are left out of `/api/v1/dashboard` by default, since
nothing can be merged or updated on one. The response says how many it left out
in `hiddenDrafts`, and `hiddenDraftsByKind` splits that count by pull request
kind (`regular`, `dependency`, `release`). `hiddenDraftsByPage` is the same
split under older names (pull requests, bots, releases). Pass
`includeDrafts=true` to get them back, on the dashboard, its stream, and the
refresh endpoint alike. The auto-update-branch feature never touches a draft
either.

Stacked pull requests are marked in `/api/v1/dashboard`. A pull request is
stacked on another when its base branch is that one's head branch, in the same
repository, and neither comes from a fork. Each pull request carries `stack`
(its position and the stack's size, or null), `stackedOn` (the parent) and
`stackChildren`. Merge on a stacked child is blocked with the code `stacked`,
since merging it would land it in the parent's branch, and auto-merge isn't
offered either (GitHub refuses it there, because the parent's branch has no
protection rule). The snapshot holds open pull requests only, so a parent that
already merged without the child having its base changed isn't flagged.

When a refresh against a forge fails (a rate limit, a timeout, an error from its
API), the dashboard keeps showing that forge's last good pull requests, issues
and repos instead of none, and the forge's health carries `staleSince`, the time
that data was fetched, next to `reachable: false`. The next good refresh
replaces it. After a restart the saved rows come back the same way, aged from the
forge's last full read (see
[When a forge is slow](when-a-forge-is-slow-or-cant-be-reached.md)), but the
forge carries `starting: true` and no `errorKind`: it has not been heard from,
so it is not an outage until a fetch fails or three passes in a row go
unanswered. A forge that has never fetched successfully has nothing to
show. For what the dashboard does while a forge is limited, see
[Read the rate limit gauges](read-the-rate-limit-gauges.md).

## Reserve for your own actions

On GitHub the dashboard holds back 10% of each of the REST and GraphQL budgets
(never less than 50 points) for the things you click (Merge, Update branch,
the bot rebases, Close, and Enable auto-merge). Scheduled refreshes, polls,
webhook refreshes, and webhook maintenance wait for the reset instead of
spending it; your actions and Refresh now don't. The size is fixed and has no
environment variable. To spend less in
the background, raise `REFRESH_INTERVAL` or `CI_POLL_INTERVAL`. Forgejo reports
no budget, so nothing is held back there. See
[The reserve for your own actions](the-reserve-for-your-own-actions.md).

## Forgejo OAuth

You link your Forgejo account
[from Settings](connect-forgejo.md). The
dashboard then holds a short-lived access token and a refresh token, encrypted
with the same key as the other saved credentials, and renews the pair itself.
Without these variables an owner can still link an account from the
[setup page](set-up-your-board.md) or Settings, with the Client ID of
an OAuth app they register on their own Forgejo (**Confidential client** turned
off). The Client ID is public and is kept so refreshes can name it.

[Disconnecting](disconnect-a-forge.md) removes the link and its tokens, and keeps
the instance address and Client ID.

To turn it on:

1. On your Forgejo, open **Settings, Applications, Manage OAuth 2.0
   apps** and create an app. Leave "Confidential client" on.
2. Set its redirect URI to your `RP_ORIGIN` followed by
   `/api/v1/connections/forgejo/callback`, for example
   `https://dash.example.com/api/v1/connections/forgejo/callback`. The match is
   exact, so a different scheme, host or port is refused.
   When the link is made or fails, the browser goes back to the
   [first-login setup page](set-up-your-board.md) (`/setup`, with
   `?error=<code>` after a failure), or to the Settings page if the sign-in was
   started to end there.
3. Set `FORGEJO_OAUTH_CLIENT_ID` and `FORGEJO_OAUTH_CLIENT_SECRET` and restart.
   With either missing the feature stays off and `forgejoOAuthConfigured` in
   `GET /api/v1/settings` is `false`.

**What the token can do.** The dashboard asks for the `write:repository`,
`write:issue` and `read:user` scopes. They still cover every repo your account
can write to, so treat the connection like a password to your account. It is
stored encrypted, bound to the instance that issued it, and never sent anywhere
else. The dashboard doesn't follow redirects when it asks for a token, and an
error from the instance is reduced to its status and error code before it is
logged.

Forgejo rotates the refresh token on every refresh. If the process stops after
a refresh but before the new pair is saved, the old refresh token no longer
works and the link is lost. Sign in again. The dashboard notices when the
instance refuses a refresh token and reports it as `forgejoOAuthNeedsSignIn`
(see [Connect Forgejo](connect-forgejo.md)); a refresh that fails because the
instance is down or busy doesn't count, and neither does a refusal of the
dashboard's own client id or secret (`invalid_client`), which signing in
again doesn't fix. A failed renewal is logged with a redacted reason and kept
as a
`token_refresh` server event, on GitHub and Forgejo alike. A repeat of the same
failure within five minutes is left out of both.

**Signing in again** replaces the link without disconnecting first: start the
same flow while an account is linked. The old link stays saved until the new
one is. If you used your own client, leave the Client ID out and the same
instance gets the saved one. By default, Forgejo also retires a client's old
refresh token as soon as it issues a new one. So if a sign-in fails after you
approved it on the consent page, the old link may work only until its access
token expires. Sign in again.

Signing in to the dashboard with Forgejo exchanges a code too, so it retires
the link's refresh token in the same way. So when the account and instance are
the connected ones, the dashboard stores the new pair as the connection's, and
`forgejoOAuthNeedsSignIn` is cleared. Any other account leaves the connection as
it was. If the dashboard can't read whose pair it got, or can't save it, the old
refresh token is already retired: once the access token expires, the link
reports `forgejoOAuthNeedsSignIn`. Signing in again fixes it.

While an account is linked, saving settings can't change the Forgejo instance
URL: the token belongs to that instance and is never sent anywhere else. To
move to another instance, disconnect on
[Settings, Connections](connect-forgejo.md), then connect to
the new one. The [API](api.md) can also sign in to the new instance directly
(`POST /api/v1/connections/forgejo`), which Settings doesn't offer. Either way,
the [choices made on the old instance are
deleted](move-to-another-forgejo-instance.md).

## GitHub account sign-in

You can link your GitHub account
[from Settings](connect-github.md), through the same GitHub
App as [GitHub App support](#github-app-support).
The dashboard holds a user token and a refresh token, encrypted with the same
key as the other saved credentials, and renews the pair itself.

To turn it on, on the App's settings page:

1. Generate a client secret.
2. Set **Callback URL** to your `RP_ORIGIN` followed by
   `/api/v1/connections/github/callback`, for example
   `https://dash.example.com/api/v1/connections/github/callback`. The match is
   exact, so a different scheme, host or port is refused.
   After the sign-in the browser is sent to `/setup`, with `?error=<code>` after
   a failure, or to the Settings page if the sign-in was
   [started to end there](set-up-your-board.md). Set
   `GITHUB_APP_SLUG` so the setup page can link to the App's install page.
3. Leave **Expire user authorization tokens** on. GitHub then issues a token
   that lasts eight hours with a refresh token, and the dashboard relies on it.
4. Set `GITHUB_APP_CLIENT_ID` and `GITHUB_APP_CLIENT_SECRET` and restart. With
   either missing the feature stays off and `githubOAuthConfigured` in
   `GET /api/v1/settings` is `false`.

**What the token can do.** The dashboard asks for no scope. A GitHub App user
token can reach only what both the App's permissions and your own access
allow, so it is narrower than a classic personal access token. Reads keep
using the installation token where one exists, because a user token shares your
account's 5,000 requests an hour.

GitHub voids the old refresh token each time it issues a new pair. If the
process stops after a refresh but before the new pair is saved, the link is
lost. When GitHub refuses a refresh token the dashboard reports
`githubOAuthNeedsSignIn`; a refresh that fails because GitHub is down or busy
doesn't count, and neither does a refusal of the App's own client id or secret
(`invalid_client`). Sign in again: starting the flow while an account is linked
replaces the link, with no disconnect first, and the old one stays saved until
the new one is. [Disconnecting](disconnect-a-forge.md) removes everything
saved for GitHub, installations included.

**Installations.** Set the App's **Setup URL** to your `RP_ORIGIN` followed by
`/api/v1/connections/github/installed` and turn on **Redirect on update**.
After someone installs the App, GitHub sends the browser there with the new
installation's ID, and the dashboard sends it on to `/setup`, wherever you
started installing it. The page itself returns you to Settings if you started
there. The dashboard doesn't trust that ID: it stores it, with the account it
belongs to, only when it appears in the linked account's own installations
(`GET /user/installations`). With no linked account, or an ID that isn't
listed, nothing is stored.

Signing in saves every installation on that list too, so you don't install an
App again if it was installed beforehand. A suspended one is saved as
suspended. One stored already keeps whether it is enabled, except that a
suspended one GitHub no longer lists as suspended is enabled again. If the list
can't be read or saved, the sign-in still succeeds, and the next setup read
that can list it (**Check again**) saves it. A restart forgets that, so sign in
again then.

A setup read, which both **Check again** and opening Settings or the setup page
make, also saves an installation that appears on the list later, such as one an
organization owner approved after you asked. It needs no webhook. The dashboard
saves every installation GitHub lists, except one you removed here: that stays
removed until you sign in again or add it through the Setup URL.
An installation an earlier release had already listed stays unsaved after an
upgrade, since nothing says whether you removed it; sign in again or use the
Setup URL to add it. Disconnecting GitHub forgets what was removed.

Each installation is one row. Reads use every enabled
installation, each with its own installation token, and the results are merged
into one GitHub board. If one installation fails to read, the others still
load, its last rows stay on the board, and the health response names it under
`failedInstallations`. All the installations share the App's one private key,
so a key that can't be read fails them all together: the dashboard then reads
with your linked account, and without one it reports GitHub
as unreachable. A repo
is read through one installation: if two see the same repo, the first one added
keeps it. An action on a repo no installation has reported yet is refused with
a 404. Right after you ask an organization owner to approve the App, `/setup`,
or Settings if you started there, says an installation is waiting and asks you to
press **Check again** after they approve it. A reload drops that notice.

**Keeping the list current.** An App you register by hand needs its webhook
off. Pointing it at the dashboard takes the dashboard's webhook URL and secret,
and the dashboard doesn't show you them. So it isn't told when an installation
is removed or suspended on GitHub: that installation stays in the list and fails
to read. One that was already suspended when sign-in saved it is skipped
instead. After you lift the suspension on GitHub, reload **Settings,
Connections** or open the setup page, and the dashboard reads it (signing in
again works too). An App you create or save from Settings with **Set up instant
updates** ticked gets its webhook set by the dashboard, with the right secret,
so it is told at once. See [GitHub App webhooks and addresses](github-app-webhooks.md).

To drop one that was removed on GitHub,
[disconnect](disconnect-a-forge.md) GitHub, which clears everything saved for
it, and sign in again. That saves the ones still installed.

An App webhook that already reaches the dashboard, with the matching secret,
keeps working. GitHub sends `installation` and `installation_repositories` to
every App with an active webhook, so there is nothing to subscribe to. A signed
`installation` delivery updates the list:

- `created` adds the row only for an installation the owner made or allowed:
  GitHub has to list it for the linked account, the same check the Setup URL
  makes. The App's webhook fires for every installation of the App, so any
  other `created` is ignored and nothing is stored. With no linked account
  nothing is stored either; the Setup URL or signing in adds it later. A
  `created` for an installation already stored changes nothing, and a replay
  after a `deleted` is ignored because GitHub no longer lists it.
- `deleted` removes the row. `suspend` marks it suspended and stops reads from
  using it. `unsuspend` lifts that.

After a change the dashboard rebuilds its sources, so removing or suspending
the last installation stops it being read. A delivery of
`installation_repositories` for a stored installation refreshes the board
once, across all sources, so the new repositories show up. It is not limited
to that installation, so many such deliveries spend rate-limit budget.
Deliveries for an installation the dashboard doesn't know, malformed ones and
other actions are acknowledged and ignored. If the dashboard can't read or
write its settings it answers 500, so GitHub's redeliver button reruns it.

**What the linked account is used for.**

- **Who you are.** `GET /api/v1/settings` reports the account's `githubLogin`,
  never a token. It is empty when nothing is linked or GitHub can't be asked.
- **Which repos you can read.** For each installation, the dashboard asks
  GitHub which repos your account can read
  (`GET /user/installations/{id}/repositories`) and leaves out the rest of what
  the installation sees. The answer is kept for a minute. If GitHub can't
  answer, that installation's read fails and shows as an error, rather than
  listing repos you may not be allowed to see.
- **Reading with no installation.** With no installation, the dashboard reads
  with your user token. The
  token is renewed when it expires, and the new pair is saved before it is used.
  It shares your account's 5,000 requests an hour. With an installation, reads
  keep using the installation's token. A GitHub App's user token reaches only
  the repos where the App is installed, so with no installation the dashboard
  may find few or none.
- **Dependabot commands beside an installation.** Dependabot ignores a GitHub
  App, the dashboard posts `@dependabot` comments with your user token, and
  they show up as you. Every other comment goes out as the App.

Who posts a comment on GitHub:

- **An installation and a linked account:** you for `@dependabot` commands, the
  App for every other comment.
- **An installation and no linked account:** the App. The Dependabot buttons
  are locked, and the reason says to connect your GitHub account.
- **No installation:** the linked account. Without one, nothing can be posted.

## GitHub App support

For the steps, start with [Create a GitHub App from
Settings](create-a-github-app-from-settings.md) or [by
hand](create-a-github-app-by-hand.md). This section is the reference.

An app saved in the board takes over from the `GITHUB_APP_*` variables; see
[Which app is used](design/github-app.md#which-app-is-used).

A linked account's polling shares the account's rate-limit budget with
anything else acting as that account. A GitHub App installation token draws from
that installation's own independent budget instead, so this is worth setting up
once your account's own usage is bumping into the shared limit. See
[Why a forge limits your requests](why-the-forge-limits-your-requests.md)
for how the budgets work.

To use it:

1. [Register a GitHub App](https://github.com/settings/apps/new) with any
   name. Under **Webhook**, clear **Active**: the App needs no webhook of its
   own, and by hand you can't point one at the dashboard
   ([why](#github-account-sign-in)). For sign-in, set **Callback URL**,
   **Setup URL**, and the other options as
   [Create a GitHub App by hand](create-a-github-app-by-hand.md) lists them.
   Under **Repository permissions**, grant Contents, Issues, and Pull requests
   (read and write) for repo discovery, and for closing an issue or commenting
   on one from its pop-up (the Issues write permission), plus
   **Webhooks (Read and write)** so the dashboard can create webhooks, plus
   **Dependabot alerts (Read-only)** for the advisories on the Branches
   page (optional, see
   [When advisories can't be read](fix-advisories-that-cant-be-read.md)),
   plus **Secret scanning alerts (Read-only)** for the leaked secrets under
   **Needs you** (optional),
   plus **Repository security advisories (Read-only)** for vulnerability
   reports under **Needs you** (optional),
   plus **Code scanning alerts (Read-only)** for code scanning findings
   (optional), plus **Deployments (Read-only)** for the **Deployed** line
   (optional),
   plus **Actions (Read and write)** for "Rerun failed
   checks", "Cancel run" and for listing workflow runs held for approval;
   plus **Checks (Read-only)** and **Commit statuses (Read-only)** for CI
   results; plus **Administration (Read-only)** for the events that report a
   branch rule changing; plus **Workflows (Read and write)**, optional, for
   **Update branch** on a pull request that changes files under
   `.github/workflows/`; Metadata (read) comes along automatically. (GitHub
   also has an _organization_ Webhooks permission; that is not the one.) An
   installation has no role on a repo, so the dashboard tries a repo
   wherever listing its webhooks works. That proves read access only; write
   is confirmed when it creates one. If you add or change
   a permission on an App that is already installed, GitHub holds the change
   until the owner accepts it on the installation's page, and the App has
   the old permissions until then. A refused action reads "Resource not
   accessible by integration" until you accept it.
   The dashboard puts these events on each repository's webhook itself:
   `check_run`, `status`, `push`, `pull_request`, `pull_request_review`,
   `pull_request_review_comment`, `pull_request_review_thread`, `issues`,
   `issue_comment`, `milestone`, `release`, `repository`, `dependabot_alert`,
   `secret_scanning_alert`, `repository_advisory`, `branch_protection_rule`, `repository_ruleset`,
   `workflow_run`, `star`, `fork`, `sub_issues` and `issue_dependencies`. Don't
   subscribe the App's own webhook to them, or each change is delivered twice.
   GitHub documents a
   [permission for each
event](https://docs.github.com/en/webhooks/webhook-events-and-payloads).
   That is Issues for `milestone`, `sub_issues` and `issue_dependencies`,
   Checks for `check_run`, Commit statuses for `status`, Contents for
   `push`, `release` and `fork`, Metadata for `repository` and `star`,
   Dependabot alerts for `dependabot_alert`, Secret scanning alerts for
   `secret_scanning_alert`, Repository security advisories for
   `repository_advisory`, Code scanning alerts for
   `code_scanning_alert`, Administration for
   `branch_protection_rule` and `repository_ruleset`, and Actions for
   `workflow_run`. An installation made without one of these, Administration
   say, has to add and approve it, as in step 1.
2. Generate a private key on the App's own settings page, then
   base64-encode the downloaded `.pem`: `base64 -w0 your-key.pem`.
3. Set `GITHUB_APP_ID` (the numeric ID the App's settings page shows)
   and `GITHUB_APP_PRIVATE_KEY_BASE64` (the value from step 2) on the
   deployment and restart it — a malformed key fails at startup, not on
   your first save.
4. Install the App. It needs
   [GitHub account sign-in](#github-account-sign-in): first do all
   of that section's steps, restart included, and set the **Setup URL** with
   **Redirect on update** on, as it describes under **Installations**. Then
   choose **Connect GitHub** under **Settings, Connections**, sign in, and
   choose **Install the app on GitHub**. That link needs
   `GITHUB_APP_SLUG`; without it, use **Install App** on the App's own
   settings page. GitHub sends your browser back and the dashboard saves the
   installation, so there is no ID to paste. If the App was installed before
   you signed in, signing in saves the installation, and the card offers **Add
   or change repositories on GitHub** instead.

An installation always wins for reading and for every action except comments.
Who posts a comment is in [who posts a comment](#github-account-sign-in): the
linked account for `@dependabot` commands, since Dependabot refuses commands
from a GitHub App, and the App for the rest. Leave
`GITHUB_APP_ID` unset and no installation is used.
