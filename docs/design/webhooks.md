# Webhooks: how deliveries are used

Reference for how the dashboard reads webhook deliveries. The Help pages cover
the tasks: [Why a repo has no webhook](../why-a-repo-has-no-webhook.md),
[Let the dashboard manage webhooks](../let-the-dashboard-manage-webhooks.md),
[Which events the webhook listens for](../which-events-the-webhook-listens-for.md),
[How the dashboard looks after its webhooks](../how-the-dashboard-looks-after-its-webhooks.md),
[How fast the board reacts to a webhook](../how-fast-the-board-reacts-to-a-webhook.md)
and [Fix a webhook that isn't updating](../fix-a-webhook-that-isnt-updating.md).

The dashboard registers and repairs its own webhook on every repo your
connection can manage hooks on, and only the dashboard does (see [What the
dashboard checks on its own](#what-the-dashboard-checks-on-its-own)). There is
no URL or secret to copy into a forge. A hook made by hand would carry a secret
the dashboard didn't write, and it would be rewritten or duplicated, so don't
add one. Without one, the dashboard still refreshes on its own schedule
(`REFRESH_INTERVAL`, 20 minutes by default, longer while every repo has a
healthy webhook, every forge's last fetch worked and every repo was fully
fetched) and the browser tab polls it every 30 seconds — a webhook just closes
that gap, so a new pull request, a closed issue, or a CI status change on a
repo you're tracking shows up within seconds instead of at the next poll.
Nothing about this is required for the dashboard to work; without a webhook
everything still functions on the poll.

Which repos have a confirmed webhook isn't a page of its own. A repo without
one says so where you already work: Branches marks it with a "Polling only"
chip, and Settings, Repositories gives its row the reason and the fix (see
[Polling only](#polling-only)). The dashboard checks the forge's own webhook
list directly, so a repo with one already pointed at this dashboard counts as
confirmed immediately, not once something happens to trigger it. That live
check can fail (rate limiting, an unreachable forge, a connection that may not
list webhooks), in which case it falls back to whether this app has ever
received a signature-verified delivery for that repo. For why a forge refuses
requests, see [Why a forge limits your
requests](../why-the-forge-limits-your-requests.md).

The per-repo controls (Auto-update, bot-rebase and Ignore) are in Settings,
Repositories. Auto-update and
bot-rebase are described under [Update branches
automatically](../update-branches-automatically.md). Settings has no Webhooks
card.

## When the dashboard can't create a hook

The dashboard creates and repairs hooks itself (see
[What the dashboard checks on its own](#what-the-dashboard-checks-on-its-own)).
It creates one via the forge's own API, pointed at this dashboard's URL and
secret, subscribed to every event the table below recommends. If a
forge-dashboard webhook already exists there but is turned off, has a different
secret or is missing an event, it is fixed in place rather than duplicated. A
repo the forge refused, or one the dashboard is waiting out a retry on, is
tried again on its own, with nothing to press: a refusal after an hour, a
rate-limited or unreachable forge on a later refresh.

Managing hooks takes more than reading repos. On GitHub, the App needs the
Webhooks permission set to **Read and write**. On Forgejo, the linked account
needs admin on the repo. A repo the dashboard can't administer stays on
polling, and its row in Settings, Repositories says so.

A GitHub App connection has no role on a repo, so it needs the App's
**Repository permissions → Webhooks** set to **Read and write** (not the
organization-level Webhooks permission). Listing only proves read access: an App
with read-only Webhooks lists fine, and the create is refused with a message
naming the permission. After you change an installed App's permissions, accept
the change on the installation's page, or GitHub keeps the old ones.

A repo is skipped with the missing permission named only when GitHub refuses the
listing outright ("Resource not accessible by integration", or the repo isn't in
the installation). A server error, a rate limit, or a bad credential says
nothing about the permission, so it leaves the repo as it was.

On Forgejo the dashboard needs admin on the repo. It reads that from the
`permissions` object Forgejo sends with each repo. Forgejo and Gitea set it on
every repo, so a missing one is rare; when it happens the reason says Forgejo
didn't report your access, instead of telling you to ask an owner, because
nothing says you aren't an admin.

**A webhook is only as complete as the events it subscribes to.** The
dashboard subscribes to every event below. A hook missing one leaves part of
the dashboard on the slower, polling-only path while the rest updates
live, and the dashboard edits it back. The one people miss is CI: a pull
request's status colour is driven
by a _different_ event than the one that shows the pull request existing
at all, so it's easy to end up with a webhook that reacts to a new pull
request or a comment but never to that pull request's checks finishing.

| Live update you want                                                                            | GitHub events                                      | Forgejo events                                                                             |
| ----------------------------------------------------------------------------------------------- | -------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| A pull request opening, closing, or its labels/reviewers changing                               | Pull requests                                      | Pull Request                                                                               |
| An issue opening or closing                                                                     | Issues                                             | Issue                                                                                      |
| A milestone being renamed, given a new due date, closed or deleted                              | Milestones                                         | none: an issue event marks the list stale; a visit to the page reads a list 90 s old again |
| A sub-issue being added to or removed from an issue                                             | Sub-issues                                         | none: Forgejo has no sub-issues                                                            |
| A blocker being added or removed                                                                | Issue dependencies                                 | none: read at the next refresh                                                             |
| A comment on an issue or a pull request, which also moves "Last activity"                       | Issue comments                                     | Issue Comment, Pull Request Comment                                                        |
| A review on a pull request, or a comment on its diff                                            | Pull request reviews, Pull request review comments | Pull Request Review Approved, Pull Request Review Rejected, Pull Request Review Comment    |
| A review thread being resolved or unresolved (GitHub only)                                      | Pull request review threads                        | not tracked                                                                                |
| **CI/build status** — Actions, a third-party check, or a classic commit status, on either forge | Statuses, Check runs                               | none: see below                                                                            |
| A repository gaining or losing a star                                                           | Stars                                              | none: waits for the next read                                                              |
| A repository being forked                                                                       | Forks                                              | Fork                                                                                       |
| A commit landing on a branch: the default branch's status, and a pull request falling behind    | Pushes                                             | its Push event                                                                             |
| A branch being deleted                                                                          | Pushes                                             | Delete                                                                                     |
| A release being published, edited, or removed                                                   | Releases                                           | Release                                                                                    |
| A repository being renamed, archived, or deleted                                                | Repositories                                       | not tracked                                                                                |
| A dependency advisory opening or closing                                                        | Dependabot alerts                                  | not tracked                                                                                |
| A leaked secret alert opening, closing or being checked                                         | Secret scanning alerts                             | not tracked                                                                                |
| A vulnerability report arriving or being published                                              | Repository security advisories                     | not tracked                                                                                |
| A code scanning alert opening, reopening, being fixed or closed                                 | Code scanning alerts                               | not tracked                                                                                |
| A deploy key or collaborator being added or removed                                             | Deployments, Members (organization)                | none: read hourly                                                                          |
| A package version being published, updated or deleted                                           | Packages                                           | Package                                                                                    |
| A deployment changing state, so environments don't wait out their five minutes                  | Deployment statuses                                | not tracked                                                                                |
| A branch's up-to-date or required-check rule changing                                           | Branch protection rules, Repository rulesets       | not tracked                                                                                |
| A workflow run held for approval, which has no check run                                        | Workflow runs                                      | not tracked                                                                                |
| An Actions run finishing, including a rerun, so a branch's pill leaves the old result           | covered earlier                                    | Action Run Failure, Action Run Success                                                     |

GitHub splits CI into two separate events because it has two separate CI
mechanisms with two separate APIs — **Statuses** is the older commit-status API
(what most third-party CI still posts to), **Check runs** is GitHub Actions and
any GitHub App-based check. Without either one, a pull request whose only checks
come from the other mechanism won't update its CI colour until the next poll —
everything else about that pull request still updates live. Forgejo sends no
commit status event at all, so a status from CI outside Actions reaches the
dashboard through the CI poll while the pull request's CI is pending, failed or
cancelled, and otherwise at the next refresh. Its own Actions runs send **Action
Run Failure** and **Action Run Success**, which refresh a branch's pill when a
run finishes, a rerun included. Forgejo sends them on the final state only, so
the pill can show the old result until then. A Forgejo that drops these names
falls back to the next poll. A pull request has no such delivery until its rerun
ends, so the CI poll looks for one itself.

A workflow run GitHub holds for approval creates no check run: one has been seen
to finish as `action_required` while the rollup held only the check that did run.
So **Check runs** can't report the hold, and the hook subscribes to **Workflow
runs** too. Check suites and
Workflow jobs are left out: check runs already report what they would.

Forgejo has no event for a Dependabot-style advisory or a branch rule. It sends
**Release**,
which the hook subscribes to. Nothing is fetched for it: the releases list
takes the release from the delivery, and the Branches row takes its latest
release from that list. A repository event isn't added there.

Forgejo has no event for editing a milestone. Its events only cover putting
an issue in one or taking it out. The milestones list takes a GitHub milestone
delivery as it arrives and reads nothing for it. An issue event marks that
repository's list stale on either forge, and the list is read again within a
minute or two, which moves the counts. A Forgejo milestone edited, closed or
deleted with no issue activity near it shows on the next visit to the
Milestones overview once that repository's list was last read 90 seconds ago or
longer (`ForgejoMilestoneViewMaxAge`, inclusive). The visit reads that list
again, one request for each such repository, and answers from what it saved.
Overlapping visits share one read. A repository whose budget is held is not
read, and the full read about every hour stays as the floor. GitHub's list is
not read on a visit: its milestone delivery already updates it.

## Deliveries that fetch nothing

Most deliveries refresh the repository they name. These are answered and fetch
nothing, because nothing on the board can have changed:

- a push of a tag, or to a branch that isn't the default branch and isn't any
  listed pull request's head or base;
- a draft or pre-release release, unless it's the release the row shows;
- a Dependabot alert's assignees changing;
- a ruleset for tags, pushes or repositories;
- a new or deleted rule for one named branch that nothing shown uses;
- a workflow run that is in progress or succeeded, or one on a commit and branch
  no row has;
- a Forgejo release, which the row takes from the delivery itself.

Any other delivery about a repository that isn't on the board yet refreshes it.
A delivery for a Dependabot alert, a branch rule or a held run first drops the
answer the dashboard had cached for it, so the refresh reads it again. A check
that's queued or running does the same for its commit's held runs, because
that's what GitHub sends when you approve one. A read that started before the
delivery is used once and not cached.

A repository that's renamed, transferred, deleted, or moved in or out of the
archive refreshes everything instead of the one repository, because only a
refresh of the whole list takes the old row off the board. A
[proven archive](#repository-visibility-and-archiving) is the exception.
GitHub's delivery also becomes a repository fact, which reaches every row of
that repository and shows nothing yet. It waits as other
deliveries do, then runs as the scheduled refresh does: it may skip repositories
that haven't changed, and it leaves a forge at its
[reserve](../the-reserve-for-your-own-actions.md) alone. It isn't queued
for the reset. The first scheduled refresh after that picks the change up.

## A repo the dashboard can't fetch

A repo whose fetch failed gets a "Failing since" badge under its name in
Settings, Repositories, with the time its fetch first failed. Its pull requests
and issues are then the last ones the dashboard could read. Once a repo has
failed past the cutoff described under
[Why a forge limits your requests](../why-the-forge-limits-your-requests.md),
the badge
reads "Still failing since" and the note says retrying hasn't helped. The page
learns that at the next refresh, so a repo crossing the cutoff keeps the
shorter wording until then. The badge goes when a fetch succeeds, and the time
starts again after a restart.

## Why a repo has no webhook

A repo without a hook says why on its row in Settings, Repositories, in one
line, with the longer text on hover or keyboard focus. The reason comes from the
server as `webhookReason`, and the page words it:

- `no_permission`: the connection can't administer hooks on that repo. The
  row's own note says so and links to the fix, so there's no second line.
- `forge_unavailable`: the forge was rate limited or unreachable on the last
  attempt. The row says the dashboard tries again, and it does, on its own.
- `forge_refused`: the forge answered the create with a refusal. The row shows
  when the next attempt is (the one-hour retry wait). The longer text says
  what the forge said, in its own words, only when the forge gave a plain
  sentence. When it gave none, the text says the forge refused and gave no
  reason, in the dashboard's voice.

The longer text opens over the rows below instead of between them, so the list
doesn't move. The Escape key hides it, and it comes back when you move off the
note and return.

A reason goes away as soon as the hook exists, when the repo leaves the list,
and while the public address below can't receive hooks, since no attempt is
made then. The page reads a reason that appeared after a pass on its next read
of the dashboard, not the moment the pass ends.

A public address that can't receive hooks (localhost, a private network
address, or plain HTTP on a public name) is the same problem for every repo, so
each repo without a hook says the forge can't reach this dashboard. Fix
`RP_ORIGIN` and the next refresh creates them.

## Polling only

A repo with no confirmed webhook still updates, but on a schedule (see
`REFRESH_INTERVAL` in the server's configuration) instead of the moment
something happens. Settings, Repositories and Branches say so with an amber
notice, "N repos refresh on a schedule instead of instantly", and a "Show only
these" button that narrows the list to those repos. The notice is not drawn when
every tracked repo has a hook.

Each such row in Repositories says why, and links to the fix:

- Your connection can't manage webhooks on that repo: "Fix in Connections"
  opens Settings, Connections.
- The public address can't receive hooks (see `RP_ORIGIN`): the forge can't
  reach this dashboard, so fix the address first.
- The forge didn't answer or refused the last attempt: the line says when the
  next attempt is.

On Branches the repo carries a "Polling only" chip, and "See why in Settings"
opens Repositories.

Each adapter declares what every event and action of its forge does: it is read
into what changed, fetched for, or ignored with a reason. A review, a review
thread or a comment is read into a fact that names the pull request or issue it
is on. What is shown still comes from a fetch, until a kind of fact has proven
it matches what a refresh reads. There are two exceptions. The first is a new
comment in the conversation of a pull
request or an issue (a comment on its diff is never
shown): once the dashboard has compared that forge's comment
times with later reads twenty times, with every comparison agreeing, the row's
last comment time moves from the delivery. An issue's row also needs twenty
agreeing comparisons of comments on issues, counted apart (below), and none that
differed. The comment counts still wait for the
fetch. The second is a
submitted review that approves or asks for changes: once the dashboard has
compared that forge's review verdicts with later reads twenty times, with every
comparison agreeing, it also marks the pull request as being rechecked until
the fetch lands. Requests for changes are counted on their own too. Once twenty
of those have agreed, with none that differed, one sets the row's review
decision from the delivery, and a read begun before the delivery can't take it
back until its author approves or their review is dismissed. A request no newer
than the pull request's last verdict is not shown, where the forge states the
time. An approval sets nothing: it says there is an approval, not what the
decision now is. A review that only comments, a dismissed or edited review, a
resolved thread
and a comment never mark.
A thread opened again (GitHub only) is compared with the next complete read: the
pull request should have at least one open thread. It is counted on its own. A
thread resolved before that read takes the comparison back, as it may be the
same one. Once twenty have agreed, with none that differed, a reopened thread
marks its pull request as being rechecked, and a row that counts no open thread
counts one from the delivery, until a thread is resolved or a read begun after
the delivery says otherwise. Only a person reopening a thread sends one, so the
record can take a long while.
A new comment on an issue is also compared with the next complete read of its
repository: the issue should be listed as updated no earlier than the comment.
That comparison is counted on its own, apart from comments on pull requests, and
a comment delivered a second time is counted once. It changes nothing by itself:
it only counts towards dating issues from deliveries.
Both GitHub and Forgejo deliver the comment's time, so both are compared.
A label added to or removed from a pull request or an issue is compared the
same way: the delivery gives the labels the subject has afterwards, and the
next complete read of its repository should list the same ones, in any order.
Forgejo's clear-all delivery counts as the empty set, even where its body
still lists the cleared labels.
Pull requests and issues are counted apart, a delivery sent twice is counted
once, and nothing shows or changes. GitHub's read lists at most 20 labels of a
row, so a row with more can be counted as different. Forgejo gives the time
the subject was updated, which may not move for a label change: two statements
that differ at the same time are then remembered without being compared.
A comment on a pull request also waits for the issues part of a read, and
is dropped after a day without being compared if that part keeps failing.
On GitHub, a review or a comment on a pull request the board holds fetches
only that pull request. A comment on an issue, a comment or review on a number
the board doesn't hold (an unknown number or a pull request not on the board),
and anything on Forgejo, refresh the whole repository. A delivery that names no
number is refreshed without one. A delivery of an event or action that isn't
declared, one a forge has added since for instance, is not skipped or filtered
because of what its body seems to say. It refreshes the
repository it names, or everything, with two exceptions on GitHub:

- a body with no subject but the repository, whose action is `renamed`,
  `transferred`, `archived`, `unarchived` or `deleted`, is still taken as a
  change to which repositories there are. It refreshes everything the way
  [those do](#deliveries-that-fetch-nothing), held back and leaving a forge at
  its reserve alone;
- a delivery of the `installation` event with an unknown action changes no
  installation and fetches nothing.

The log says `webhook event not declared, fetching as before` with the forge,
event, action and `count`, for each different one: the first time it arrives
since the dashboard started, then when its count reaches ten, a hundred, a
thousand and so on. The count is kept in memory, and only those lines show it.
The event name comes from a header the signature doesn't cover, so each name is
cut to 64 bytes and only 100 different ones are told apart, across both forges.
After that, every further new one is counted and logged as `event=other` with an
empty action, one count for each forge on the same schedule, and its own name
never reaches the log. Restarting the dashboard starts over.

## How a delivery is verified

Every delivery's signature is checked against the dashboard's secret before
anything acts on it — an unsigned or wrongly signed request is refused
outright, not just ignored. GitHub signs with `X-Hub-Signature-256`;
Forgejo signs with `X-Forgejo-Signature` (or `X-Gitea-Signature` on an
instance whose webhook was set up with the legacy "Gitea" type) — both
are an HMAC-SHA256 of the raw request body, keyed with the dashboard's secret. Once
verified, the payload's `repository` field is read to refresh just that
one repo instead of everything you track. A Forgejo Actions run delivery has no
such field and names the repo under `run.repository`,
which is read from that payload only. A delivery that names no repo (the
initial "ping", most concretely) falls back to a full refresh instead, so every
event type still results in _something_ refreshing either way.

## Linking another Forgejo instance

The token and secret stay the same when you link another Forgejo instance, so a
hook still set up on the old one would pass the check. Such a delivery is
answered and then ignored, so it records nothing, settles no pull request and
refreshes nothing, when two things hold: its repository address is on another
instance than both the saved one and the page address the saved instance gave
that repository, and the board lists that repository. Forgejo writes those
addresses from its own root URL, which can differ from the address you saved (a
container name, or plain HTTP behind a proxy), so a delivery matching either is
kept. A delivery for a repository the board doesn't list yet is kept as well,
because nothing proves where it came from. To cut the old hooks off for good,
delete them on the old instance.

## What a push does

A single push sends several deliveries within a moment: the push itself, the
pull request update, and a check suite for each CI system. Refreshing the repo
once per delivery would fetch the same data several times over, so the
dashboard waits for the repo's deliveries to go quiet and refreshes once. The
refresh runs 2 seconds after the latest delivery. A repo that never goes quiet,
a busy CI for example, is still refreshed 5 seconds after its first delivery,
so a burst waits at most 5 seconds and a lone delivery waits 2. A repo is also
refreshed at most once every 30 seconds by default, the browser tab's own poll
period: a delivery inside that interval waits for it to pass, and the one
refresh then reads everything that arrived meanwhile. A push's check runs send
deliveries over tens of seconds, and refreshing for each would multiply the
load on a forge that may already be struggling. After a rerun, a check change
can therefore show up to 30 seconds late. Set `WEBHOOK_MIN_INTERVAL` (a Go
duration such as `10s`) to change that
interval. `WEBHOOK_MIN_INTERVAL=0s` turns it off, so only the 2-second quiet
window and the 5-second cap apply, at the price of a refresh per burst of
deliveries. Two repos are held back independently of
each other. Only deliveries wait: the periodic
refresh, the CI-status poll, the refresh button and anything you do on a pull
request run at once. A delivery that arrives while a refresh of the same repo
is running is not lost; it causes exactly one more refresh when the running one
finishes. A delivery with no repository (the "ping") falls back to a full
refresh straight away.

## The rechecking cue

A push to a pull request's head branch also draws that pull request's CI pill
with the quiet "being rechecked" cue until the fetch lands, once the dashboard
has seen pushes compared with a pull request's head agree twenty times for that
forge, with none differing. A push counts once, however many pull requests have
its branch as their head, and counts as a difference if any of them differs.
Pushes to the default branch are compared with its row and don't count towards
this, and a push that names no commit is never compared, so it never marks.
Until then a push shows nothing on them.

The pull requests that target the pushed branch get the same cue on a count of
their own: the push is compared with their base commit, and after twenty pushes
agreed with none differing for that forge, a push marks them too, forks
included. It counts once per push, in the same way.

A difference of a push is told by the row it differed on and, when the cause is
known, a note after it: `head commit`, `base commit` or `main commit`, with
`behind` added when the read still held the commit the branch was at before
the push, so the read had not caught up, and `earlier` when it held a tip from
further back that an earlier delivery named. Pushes that land between a delivery
and the read that follows it are not a difference at all. When their own
deliveries arrive after that read was compared, in any order, and they follow
one another from the first push to the commit the read found (on every row that
differed), the difference is taken back and counted nowhere, neither as a
difference nor as an agreement. It is taken back once, and only within a day of
the comparison. A difference left without a note is one where the read held a
commit no delivery had named by then: the branch was rewritten or moved and
that delivery never came, or the read trailed further back than the pushes the
dashboard remembers. It remembers them in memory, so a restart forgets them.

The default branch's row shows the newest commit with CI, which is not always
the one the branch is at: a `[skip ci]` commit has no checks, and a commit's
checks can start after the push. GitHub's read also says which commit the
branch is at, so a push is compared with that one. Forgejo's read takes the
commit from the Actions runs, so there a row at the pushed commit counts as
agreement. A row at another commit counts as a difference when the same runs
list also has a run of the pushed commit on the branch: the forge knows the
commit, and what it shows is something else. Without such a run it counts as
nothing, since a `[skip ci]` commit and a run not created yet look the same. It
also counts as nothing when the row is still at the commit the branch was at
before the push, because a force push back to a commit that ran earlier reads
that way until its new run exists.

Asking Forgejo for the branch would answer every push, and was turned down. It
sends no ETag, so that read can't be cached or made conditional, and each one is
a full request. The runs list is read anyway, so this check costs none.

### The push differences that are left

The record read on 2026-12-25 covered pushes compared since 2026-12-20:

| Forge   | Agreed | Differed | Counted under               | Cause                            |
| ------- | ------ | -------- | --------------------------- | -------------------------------- |
| GitHub  | 2321   | 1        | `main commit behind`        | the read trailed the delivery    |
| Forgejo | 832    | 12       | `main commit behind`        | the runs list trailed the branch |
| Forgejo | -      | 53       | `commit`, the earlier label | unknown, and can't be recovered  |

- **GitHub, behind.** The read still held the commit the branch was at before
  the push. A newer push doesn't look like that, so this isn't one that landed
  between the delivery and the read. Either GitHub answered the read with the
  old tip, or the branch was force pushed back and that push's delivery had not
  arrived. The record can't say which.
- **Forgejo, behind.** The default branch's commit comes from the Actions runs,
  and either the pushed commit's run didn't exist yet, or the branch was force
  pushed back to a commit that ran earlier. Such a read now counts as nothing, as
  described above, so this class no longer grows.
- **Forgejo, `commit`.** Counted before a difference named its row and whether
  the read was behind. The logs that named the commits are gone.

Newer pushes that land between a delivery and its read, and whose own
deliveries arrive later, are taken back and so appear in no count. How often
that happened is not recorded.

Those Forgejo differences were counted by rules that have since changed, so
Forgejo's push counts, head and base counts included, start from zero with the
release that says so (`forgeComparisonRevisions`). GitHub's stand: its
`head commit` difference was counted by the rules still in use.

The record read on 2026-12-27, before that restart:

| Forge   | Agreed | Differed | Counted under                                       |
| ------- | ------ | -------- | --------------------------------------------------- |
| GitHub  | 3952   | 2        | `head commit` 1, `main commit behind` 1             |
| Forgejo | 1032   | 65       | `commit` 53, `main commit behind` 12, both as above |

Proof allows no difference, and no push tip is shown: a push sets no commit on
any row, and its rows are still read. Marking a pull request rests on its own
head and base counts, described under
[The rechecking cue](#the-rechecking-cue).

What caused GitHub's one `head commit` difference is not known: the logs naming
the commits are gone. Reading the comparison turned up one way to make that
exact entry without the forge being wrong. Only one newer push was taken back,
so two or more between a delivery and its read left a difference for good. They
are taken back now, and a read further back is counted as `earlier`. Both forges'
push counts start from zero with that change. If `head commit` turns up again,
it is neither of those two, unless the dashboard restarted in between.

The record read on 2027-01-01 showed no push difference since the push counts
were restarted: 4182 agreed on GitHub and 793 on Forgejo. That count is of every
push. The report leaves out the head and base counts that marking rests on.

## Pull requests and issues that change state

A delivery that closes, merges or reopens a pull request is also remembered and,
once the next complete read of the repository has finished, compared with it: a
closed or merged pull request should be missing from the read, a reopened one
listed. Every agreement and difference is counted, so a forge that reports state
late shows up before anything depends on it. That comparison shows and changes
nothing. Taking the pull request off the board, and putting it back, is the
hold described further down for a `closed` delivery, which works on its own. A
delivery already compared is not counted again when the forge sends it a second
time.

A `closed` delivery also adds the pull request to the list of those closed in
the last 90 days, and a `reopened` one takes it off. One that doesn't say
enough to list it is left to the next poll.

An issue that a delivery closes or reopens is treated the same way, and so is
one GitHub reports deleted or transferred, which Forgejo has no delivery for:
the next complete read of its repository should no longer list it, or
should list it again. Only that repository's issue listing has to have
succeeded, so a failed pull request or branch read doesn't hold the comparison
back. As with pull requests, the comparison shows and changes nothing; the issue
leaves the board through the hold described further down.

## Repository visibility and archiving

GitHub's `publicized` and `privatized` deliveries of a repository are remembered
the same way, naming the visibility the action says (a body saying `internal`
refines a privatization, and a body that contradicts the action states nothing)
and the repository's update time. The newest statement per repository is kept,
and two different answers at one time are dropped unseen. It is compared with
the repository row of the next complete read of the forge that began after it. A
read of only some repositories never answers, and neither does a row with no
visibility. A pair of different answers at one time is answered only by a read
that began after both, and once a read has passed it, no statement of
either side or any older is compared on its own for a day. Repositories are
matched by the name as the forge gives it, which GitHub spells the same in a
delivery and in its listing. `private` and `internal` count as the same,
because a privatization that says no more states `private` and the listing may
say `internal`. Agreements and differences are counted per forge under their own
kind. The record is kept for the connection across restarts. Once it has 20 of
these agreements and no difference, a privatization also changes the
repository's row at once, and a full read that began before it can't change it
back. One that makes it public never does: it can be old or
redelivered, so only a read says a
repository is public. Two different answers at one time leave the repository
private until a read. Either way the delivery still has the repository fetched.
Forgejo sends no such delivery.

GitHub's `archived` delivery of a repository the board lists is remembered too,
and compared with the next complete read of the forge that began after it, which
should no longer list the repository. Until the record has 20 of these
agreements and no difference for the forge, it changes nothing on the board; the
full refresh the delivery starts does that. After that, the delivery takes the
repository's rows off at once and starts no refresh. A full read that began
before it can't bring them back, and one that began after it and still lists the
repository decides once the settle window has passed. A read of only some
repositories never answers, nor does one that lacks the repository because a
GitHub App installation failed. A later `unarchived` delivery forgets the
archive, ends that hold and is not compared itself.

## Branch protection rules and rulesets

A GitHub `branch_protection_rule` delivery for a rule that names one branch,
with its checks enforced, states whether that branch must be up-to-date. The
next complete read of the repository is compared with it, on the pull requests
into that branch that the read shows as behind.

A `repository_ruleset` delivery carries the whole ruleset. An active one that
asks for strict status checks states the requirement for each branch it names
outright, or the default branch. It never states that a branch doesn't need to
be up-to-date, because a protection rule or another ruleset may require it. A
ruleset that uses patterns for all its branches, or excludes any, states
nothing. Its comparisons are counted apart from protection rules', as
`ruleset`.

A rule or ruleset that is deleted, or no longer asks, takes back a statement
that no read has compared yet. Either way the delivery still has the rows read.
The ruleset's rule parameters are read in the shape GitHub documents: none of
the ruleset deliveries recorded so far required status checks. Forgejo sends no
delivery for either.

## Edited titles

An edit that changes the title of a pull request or an issue is remembered the
same way, on GitHub and on Forgejo: the `edited` delivery names the new title
and the subject's update time, and a delivery that doesn't change the title, or
has no title or time, states nothing. The newest statement per subject is kept,
and two different titles at one time are dropped unseen. It is compared with
the title of the same pull request or issue, matched by forge, repository and
number, in the next complete read that began after it. A pull request's title
is compared only with pull requests and an issue's only with issues. A read
that no longer lists the row (it was closed) or gives it no title says nothing
to compare, and a read that failed to list the pull requests or the issues
leaves that kind waiting. Agreements and differences are counted per forge under
their own kind for pull requests and for issues.

## When a delivery is trusted

Until twenty of a forge's comparisons of one kind have agreed and none
differed, the title still comes from the next read. After that the delivery
also changes the title of the row at once, without waiting for the fetch it
asks for. A delivery older than the row, older than one still to be compared,
or no newer than a title already shown, changes nothing. Of two different
titles at one time the second is not shown, and the first is no longer kept
against reads, so the next read decides.

A release GitHub says was deleted is compared the same way, after it fetches
the repository's default branch row like any release. Only the deletion of a
release that was published as a full one and that the dashboard showed as the
repository's latest counts: the next read must name another release. (When the
publish of the same release is still waiting for a read and the board shows no
latest for the repository at all, the deletion counts too.) A deleted
draft or pre-release, or an older release while a newer one is the latest,
agrees with any read, so it is not compared. A tag made again afterwards counts
as a difference. The comparison only adds to the record of how often a delivery
and a read agree, and the row still comes from the read.

### GitHub check deliveries

A rerun is a new job under the same run, and a job's page address doesn't always
name the attempt. Where either the delivery or the read leaves it out, two job
ids that differ mean two attempts, so the finished job's fact is neither counted
against the rerun's queued job nor as agreeing with another job, and the rerun's
delivery replaces it, since the greater job id is newer. A held fact counts at
most one difference, however many reads meet it. Two jobs of one name, as a
matrix can give, share one held fact. The one not kept counts as dropped, so a
checks list read before it arrived is fetched again and not patched.
Differences counted before this could be a rerun, so GitHub's `check`
comparisons start from zero with the release that says so
(`forgeComparisonRevisions`).

### Forgejo run deliveries

Forgejo sends no event per check. It sends `action_run_success` or
`action_run_failure` once, when a whole run ends, and nothing when a run is
rerun or a job moves. The dashboard keeps each as a run fact and, when it next
reads that commit's checks, sets it against what the read says of the run. A run
that agrees counts once towards the `check` row of `get_webhook_fact_stats` for
Forgejo. A run the read finds ended another way counts as a difference, and so
does a first attempt the read finds still going after its delivery. A rerun
keeps the run's id, so a read that finds the run unfinished with a job past its
first attempt counts nothing, and the held run is forgotten until a delivery says
it ended again.

Once that record has twenty agreements and no difference, a run delivery also
marks the rows at its commit, pull requests and the default branch, with
[the rechecking cue](#the-rechecking-cue). The fetch the delivery causes is the
same one as before, and only a read sets what a row shows. So a late, repeated or
out-of-order delivery can mark a row, and the next read settles it. A rerun sends
nothing as it starts, so nothing is marked until it ends, and CI polling is
unchanged. A first difference ends the marking for that connection.

## Targeted fetches

A delivery that names one pull request, or the default branch, fetches only that:
the pull request through the same batched request the CI-status poll uses, and the
branch's own row. The issues a pull request links need nothing, since their rows
hold none of its data. A delivery that closes an issue takes its row off and
fetches only the pull requests that link it, whichever repository they're in.
Forgejo can't be asked about one pull request, so there a linking pull request
still on the board has the issue's repository refreshed instead. A delivery the
dashboard can't tie to a row it already holds (a new, changed or reopened issue,
a comment on an issue, a repository change, a pull request not on the board yet
or reopened, any delivery on Forgejo that concerns a pull request) refreshes the
whole repository, as before. A targeted fetch that fails removes nothing and has
the delivery's repository refreshed in its place, after the same wait. A linking
pull request in another repository then waits for the next scheduled refresh. If
the dashboard shuts down during the wait, or your account's connection is
replaced (you save new credentials) or removed, the pending refresh is dropped,
and the next scheduled refresh picks the change up.

A check delivery for a commit that no row holds fetches nothing. The dashboard
keeps the result and applies it when a later read shows which pull request or
branch the commit belongs to, so the delivery doesn't cost a repository
refresh.

## What a targeted fetch costs

A targeted fetch costs what it spends, like any other webhook fetch. A
repository whose targeted fetches are costly waits longer before the next one,
within its share of the budget below.

On GitHub a repository whose refreshes are costly waits longer still, even with
`WEBHOOK_MIN_INTERVAL=0s`, so that they stay within their
[share of the budget](../the-reserve-for-your-own-actions.md).

On GitHub a delivery's refresh also waits while the budget is at its
[reserve](../the-reserve-for-your-own-actions.md), until 30 seconds
after the reset. The deliveries that arrive meanwhile still cost one refresh per
repository. The exception is the full refresh for a
[repository that's renamed, transferred, deleted, or moved in or out of the
archive](#deliveries-that-fetch-nothing): it isn't retried at the reserve.

A `pull_request` delivery whose action is `closed` also takes that pull
request off the board before the refresh runs (merged or not). So does a
delivery that closes an issue, for the issue, and on GitHub one that deletes or
transfers it. GitHub can go on listing a pull request it just merged as open for
a few seconds, and a refresh that fails lists nothing, so the delivery itself is
trusted. The row comes off when the delivery arrives, before the fetch it causes
has run. An issue that a merged pull request closes isn't taken off by the
merge: it leaves the board at once with the delivery the forge sends for the
issue itself. That delivery refreshes no repository, except on Forgejo while a
pull request that links the issue is still on the board. The pull request or
issue stays off until a refresh that started after the delivery and read its
repository no longer lists it, or two minutes pass. A `reopened` delivery lifts
the hold, and the row comes back when the refresh after that delivery has run. A
reopen that arrives before its close finds nothing to lift, so the close that
follows takes the issue off the board even though it is open. It stays off until
the two minutes pass. A slow refresh left running counts as such a refresh when
it started after the delivery. While one is still running, no other refresh ends
the hold early. A slow refresh left running since before the delivery doesn't
put it back either, even if it answers after the two minutes.

## What the dashboard checks on its own

Each refresh also asks GitHub whether every repo's webhook is pointed at the
dashboard. A GitHub App without the repository webhooks permission gets
"Resource not accessible by integration" for all of them, so that answer is
remembered for an hour and the checks are skipped, with one warning in the log.
A connection that can't administer one repo is skipped for that repo alone. Grant
the permission, accept it on the installation, and the next check after the
hour sees it. Rows stay locked until then, up to an hour; restarting the
dashboard clears it at once.

The dashboard writes webhooks on its own, so it needs a credential that can: the
App's Webhooks permission set to **Read and write**, and on Forgejo a linked
account with admin on the repo.

- **A repo with no hook** that the dashboard can administer gets one after the
  next refresh, pointed at this dashboard with the current event list. A hook
  of this dashboard's that already exists is edited, never duplicated.
- **A hook that is switched off or lacks an event** the dashboard now subscribes
  to is edited in place on the first refresh after it is found. The dashboard
  lists each hooked repo's hooks for this at most once an hour, so a hook
  switched off later is switched back on within the hour, with no restart.
  Forgejo's hook edit leaves the `action_run_failure` and `action_run_success`
  events as they were, so for a hook missing those the dashboard reads it back,
  and if they are still absent it makes a new hook and then deletes the old
  one. That costs one more listing, one POST and one DELETE for that repo. The
  new hook has a new id and none of the old one's delivery history, and it is
  made from the dashboard's own settings: the URL, content type, secret and
  events. Anything set by hand on the old hook, such as a branch filter or an
  authorization header, is lost. The dashboard knows a hook as its own by the
  path of its URL alone, so a hook made by hand that reuses that path is
  replaced too. If a delete fails, the next pass deletes the leftover copy when
  a hook that has every event exists, and otherwise replaces them all again, so
  the repo ends with one hook. The exception is a forge that both won't keep
  the events and keeps failing the delete: each retry then adds a hook, until
  one of the two faults clears. A repo whose read-back or replacement failed is
  tried again after the retry wait (an hour), with a PATCH and a replacement
  each time. A forge that is unreachable, rate-limited or failing upstream is
  asked again on the next pass instead. If the forge still won't keep the
  events, the log says which the hook lacks and the dashboard stops replacing
  it until it restarts: tick them in the hook's settings by hand. A
  switched-off hook is still switched back on.
  The dashboard can't read a hook's secret back from the forge, so it can't
  tell a stale secret from a current one by looking.
- **A changed secret** is handled by remembering. The dashboard keeps a
  fingerprint (a hash, never the secret) of the secret it last wrote to every
  hook. When the secret in use differs, the pass rewrites the secret on each of
  this dashboard's hooks and never creates a second hook. On GitHub that is
  one edit per repo, because the dashboard reuses the hook it saw on its last
  check, and one listing first only when it has no recent sighting or the
  remembered hook is gone. On Forgejo it is one listing and one edit per repo.
  Once every repo has an answer the new fingerprint is stored, so a refresh
  after that makes no extra write. A forge that is rate limited or unreachable
  is asked again on a later refresh, and the fingerprint waits for it. A repo
  the forge refuses, or answers with an authorization error, is logged and
  tried again later. Which repos are done is kept in memory,
  so a restart in the middle of a rotation edits them again, which is safe.
- **A secret changed before this existed isn't detected.** The first start
  after this was introduced records the secret in use as the baseline and
  rewrites nothing, since there is nothing to compare against. A hook whose
  secret was replaced earlier still holds the old one until the secret
  changes again, which rewrites every hook the dashboard made.
- **A repo the dashboard can't administer**, a forge that is unreachable or out
  of REST budget, and a repo the forge refuses are skipped without failing the
  refresh. The dashboard asks a refused repo again after an hour, with no
  restart, and a forge that is down on the next refresh.
- **A public address a forge can't reach** (`RP_ORIGIN` on localhost, a private
  address or plain HTTP) gets no hook created, because it would never fire. The
  log says why the first time a repo needed a hook, and again only if the
  reason changes.

Requests run at most four at a time, each after a short random pause, and are
logged under the hook-maintenance kind. A locked or skipped repo is
tried again on a later refresh.

## Troubleshooting

- **On GitHub, everything about a pull request updates live except its CI
  colour**: the hook is working, it's just missing the CI-specific event — see
  the preceding table. The dashboard adds a missing event on its next hook
  check (see "What the dashboard checks on its own"), so wait for a refresh
  rather than editing the hook on the forge.
- **On Forgejo, a status from CI outside Actions shows up later than the rest
  of a pull request**: Forgejo has no commit status webhook event, so there's
  nothing to add to the hook. While the pull request's CI is pending, failed or
  cancelled, the dashboard looks for it itself, every `CI_POLL_INTERVAL` to
  start with. A pending pull request or a default branch with a job still
  waiting or running doesn't back off while someone's using the dashboard: with
  up to ten repositories like that, a change shows within about one interval,
  and with more they take turns, up to 15 minutes apart. Otherwise it backs off
  while nothing changes: up to 15 minutes for pending CI, and up to 5 for failed
  or cancelled CI, which it only checks while someone's using the dashboard. A
  new status on a pull request that's already green waits for the next refresh.
- **The forge shows the delivery failing, or your dashboard never
  updates from it**: the hook's secret doesn't match the dashboard's. A
  mismatched secret is indistinguishable from an attacker's forged request
  from this endpoint's point of view, so both are refused the same way. Look
  for `webhook signature invalid` in the log. The dashboard rewrites the
  secret on its own hooks when its secret changes, and a hook it didn't make
  can't be repaired, so delete that one on the forge and let the dashboard
  create its own.
- **A delivery arrives but the dashboard doesn't seem to reflect it**:
  every delivery is logged, each line naming the forge, the event type,
  and the delivery ID — `webhook accepted`, `webhook signature invalid`,
  or `webhook token unknown`, followed by `webhook refresh dispatched`
  once the triggered refresh is queued, which is before it runs (see "How a
  delivery is verified" for how long it can wait). No `LOG_LEVEL` change is
  needed to see them; each logs at its natural level (`INFO` for a
  normal delivery, `WARN` for a rejected one) regardless of what
  `LOG_LEVEL` is set to. A refresh that fails logs `scoped refresh failed`
  with the repo, the delivery ID and, for a pull request event, the pull
  request number.
- **You want to rotate the secret**: there's no button for it. The secret is
  generated once, the first time the Settings page is opened. If it is
  replaced in the database, the next refresh rewrites it on every hook the
  dashboard made (see "What the dashboard checks on its own"), with nothing to
  click per repo.
