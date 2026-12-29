# API

`api/openapi.yaml` is the contract: `GET /healthz` for liveness, `GET /readyz`
for readiness,
`GET /api/v1/dashboard` for the aggregated snapshot
(`?includeHidden=true` lists the pull requests the user hid, marked
`hidden`, and `hiddenPullRequests` counts
them), `POST /api/v1/pull-requests/hide` and `/unhide` to hide one pull request
(until restored, or for `days`) and bring it back,
`POST /api/v1/needs-you/hide` and `/unhide` to hide up to 100 Needs you items
(until restored, or for `days`) and bring them back; a hide is stored on the
server and covers one occurrence, so the same thing happening again is open.
The kinds carry `hideId`, `hidden` and `hiddenUntil` in their own lists
(failed deployments on `GET /api/v1/main-branches`), for a signed-in browser
only,
`POST /api/v1/checks/approve-run` to approve a GitHub Actions run or deployment
waiting for approval, for a signed-in browser only (a deployment review needs
the optional Deployments (Read and write), which an App created from
Settings asks for (add it by hand on an older one), and a linked account that
is a reviewer of the environment; a client offers it on a check marked
`approvable` and sends that check's `headSha` as `expectedHeadSha`, and
nothing is approved when the run or the pull request has moved off it; a
deployment attempt waiting for review on `GET /api/v1/main-branches` carries
`canApprove` and the `environments` one approval deploys to, or
`cannotApprove` saying why not, which can be an hour behind a permission you've
just accepted if the App's webhook doesn't reach the server),
`GET /api/v1/forge-notifications` for the followed Forgejo issues and pull
requests with an unread notification that mentions you, is assigned to you or
asks for your review, with `forgejo` saying whether it could be asked (see
`api/openapi.yaml`; nothing is marked as read, and a list is kept for a
minute; unlike the kinds above, their `hideId` is answered to an API token too),
`PUT /api/v1/connections/forgejo/notifications` to record that you are turning
those on, so the next Forgejo sign-in asks for `read:notification`,
`GET /api/v1/pull-requests/details` for one pull request's description, comments
and thumbs up and down reactions (on demand, never in the snapshot; Markdown
as the forge stores it, cut at 20,000 characters, the first 50 comments, a
release pull request's release notes, and how many review comments on lines of
code it has, counted but not listed; one GraphQL query on GitHub, up to 53
requests plus one per page of reviews on Forgejo, which has no batch read),
`GET /api/v1/pull-requests/checks` for one pull request's jobs, as the pipeline
dialog lists them: a live read, or with `cached=true` the copy the server kept of
the last one, which never asks the forge and answers 404 where no kept copy is
good (a minute old at most, nothing delivered for the head commit since, the
board row unchanged; always a miss on Forgejo, which reports no status change).
The check stream lists from the same copy while it is good and reads the forge
only on a miss or a refresh. It does the same for a default branch's checks,
whose copy is good on the same terms, with the head commit of the Main branches
row in place of a pull request's head,
`GET /api/v1/issues/details` for one issue's description, comments and the items
related to it (what refers to it and what its own text refers to, `references`),
the same way (without release notes; for a number that is a pull request it
also counts the review comments on lines of code), and a `cached=true` answer
of either carries `current: true` when nothing shown can have changed since the
read (see [pull request pages](design/pull-request-pages.md#when-the-forge-cant-be-read)).
Where nothing was kept, a `cached=true` answer on GitHub can still show the
description, and an issue's state, from the last `pull_request` or `issues`
webhook delivery, with no forge read. It carries `partial: true` and never
`current`: the delivery does not carry reactions or references, so those come
empty and the live read fills them in. Comments come empty as well until the
record has shown that the ids, the count, the author and the text of the ones
held from deliveries agree with full reads of threads (twenty agreeing
comparisons, none that differed, and an item opened after the server started).
A difference in any of them withdraws the proof, so a missed edit stops the held
answer at the next full read. Each full read adds three comparisons, so twenty agreeing
ones take about seven reads. The webhook and gap checks guard the rest. Then
they are listed and `partial` is dropped. Read
`current`, not `partial`, to tell such an answer from a full read,
`GET /api/v1/issues/closed` and `GET /api/v1/pull-requests/closed` for what
closed in the last 90 days, each with its own `ETag`, so an unchanged list answers
304 to `If-None-Match`, and `.../closed/compact` under each for the same items
packed for the Insights cards (`titles=true` adds numbers and titles),
`GET /api/v1/main-branches` for
the CI status of every default branch, `GET`/`PUT
/api/v1/settings` for the GitHub/Forgejo configuration — the
`PUT` response never echoes a token back, only whether one is now set
— `GET/PUT /api/v1/settings/timezone` for the zone the user wants times shown
in (an IANA name such as `Europe/Amsterdam`; empty means the browser's own, and
it exists for browsers that report UTC to every page, such as Firefox with
fingerprint resistance).
`redocly lint` validates it, and Go contract tests in
`internal/api` check recorded responses against it (see
[CONTRIBUTING.md](../CONTRIBUTING.md#how-it-fits-together)). Rendered docs
live at `docs/api/index.html` (Scalar, zero-build), published
to <https://alrayyes.github.io/forge-dashboard/docs/api/> on every push to
`main` that passes CI.

The dashboard response carries `readIntervalSeconds`, the server's advice on how
often to re-read it. `POST /api/v1/dashboard/refresh` fetches from the forges
right now, but at most once every five seconds. A call inside that window skips
the fetch and answers 200 with the current snapshot and a `Retry-After` header,
so a follow-up refresh after an action never fails. So does a call while the
first refresh since start-up is still running, which would otherwise wait for
all of it. Send `{"reread": true}` to read cached advisories and branch rules
again, as "Refresh now" does. The page follows both: it polls at
`readIntervalSeconds`, and "Refresh now" locks for `Retry-After` seconds. The
re-read after an action waits `Retry-After` seconds and asks once more rather
than drawing that old snapshot. Neither number lives in the front end.

A repo in the dashboard response that has no webhook can carry `webhookReason`
(one of `no_permission`, `forge_unavailable` or `forge_refused`; more may
follow), `webhookReasonDetail` (the forge's own words on a refusal, absent when
it gave none) and `webhookNextAttemptAt` (when the dashboard asks again). The
response as a whole carries `webhookOriginProblem` while the public address
stops hooks from being created, so a client can say it once. See
[Why a repo has no webhook](why-a-repo-has-no-webhook.md).

`POST /api/v1/pull-requests/auto-merge` and its `/cancel` answer 409
`not_mergeable` while a merge of the same pull request is under way, and never
call the forge. Once the merge has finished or failed they behave as before.

`GET /api/v1/actions-allowance` answers what is left of each organization's
included GitHub Actions use this month:
[how the figure is worked out](actions-allowance.md).

`GET/POST /api/v1/queued-actions` and `DELETE /api/v1/queued-actions/{id}` list,
queue and cancel the actions that wait for a rate limit reset (see
[Queue an update for the rate limit](queue-an-update-for-the-rate-limit.md)).

`POST /api/v1/merge-stack-jobs` starts the merge of a stack of pull requests,
bottom first, and answers 202 with the job. The members must be the whole stack
as the board shows it. A child with auto-merge on is refused with 409
`not_mergeable` where the board knows it (`autoMergeEnabled` is set), and the
job's own check just before it merges the child is the backstop where it
doesn't. A stack that already has a live job is a 409 too, and a forge the
dashboard doesn't know a 400. `GET
/api/v1/merge-stack-jobs/{id}` reads the job: how many members merged, the
step it is at and, once it stops, a `code` and a `message` saying why. See
[Merging a stack](../ARCHITECTURE.md#merging-a-stack-in-order).

`POST /api/v1/pull-requests/merge` answers 202 `{"queued": true}` when the base
branch requires a merge queue: the pull request is in the queue and hasn't
merged, and its branch is kept. A merge stack job stops at a queued member. If
that member is the last one, the job is `done` with `merged` one short and a
`message` saying it's in the queue.

A pull request's `mergeQueuePlace` says where it stands: `queued` with a
`position`, or `dropped` with a `reason` once it left without merging. It's
absent otherwise. Neither state lists `merge` or `auto_merge` in
`allowedActions`.

`GET/POST/DELETE /api/v1/mcp` sits outside this contract — it's the MCP
Streamable HTTP transport (JSON-RPC over HTTP, not a REST resource
`redocly`/OpenAPI describes), not a plain request/response endpoint. See
the **Design** section of [Architecture](../ARCHITECTURE.md#design) for what
it exposes and how it authenticates. To connect it to an AI client, see
[Connect an AI client](connect-an-ai-client.md): the address is
`https://<your-dashboard-host>/api/v1/mcp`.

## Versioning

Every operation lives under `/api/v1`. A breaking change (a removed or renamed
field, route or status, a tighter rule) may go into `/api/v1` in place, and the
commit that makes it is marked with `!`, so the release notes name it.
`info.version` in `api/openapi.yaml` is the contract's own version number,
separate from the `v1` in the path.

Three things stay outside the version because something else holds their
address: `/healthz` and `/readyz`, the forges' webhook routes under
`/api/webhooks/`, and `GET /api/version`, which reports the release and the
current `apiVersion`. `/healthz`, `/readyz` and the webhook routes answer
without a session; `/api/version` needs a session or an API token.

`GET /api/v1/status` is public and versioned: it says whether the service is
starting, ready or stopping, and the release tag it runs, so a page can tell a
restart from a lost connection and notice a new deploy. See
[Live updates](design/live-updates.md#the-service-status).
