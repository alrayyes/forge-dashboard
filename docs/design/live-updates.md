# Live updates and filters: how it works

This is the long reference for how the board refreshes and how filters behave,
with the stream, the status endpoint and the failure rules. To use the board,
start with the short pages instead:

- [How the board stays current](../how-the-board-stays-current.md)
- [Read the live control](../read-the-live-control.md)
- [When a forge is slow or can't be reached](../when-a-forge-is-slow-or-cant-be-reached.md)
- [After a restart](../after-a-restart.md)
- [Read the navigation counts](../read-the-navigation-counts.md)
- [Follow a pipeline live](../follow-a-pipeline-live.md)
- [Which filter choices a page offers](../which-filter-choices-a-page-offers.md)
- [Use the label, repo and author filters](../use-the-label-repo-and-author-filters.md)
- [Remember your filters](../remember-your-filters.md)
- [Link to a filtered page](../link-to-a-filtered-page.md)
- [Filter on a phone](../filter-on-a-phone.md)

## Polling and pushes

The board polls on the schedule in `readIntervalSeconds` (30 seconds today, set
by the server, or 2 until your first refresh has finished) and takes pushes
over a live stream, but
rows don't move under you. A change to a row's own content (CI,
merge status, behind, labels, title) updates that row where it stands; it never
reorders the list. Rows that are added, removed or reordered land by themselves
in one render, with nothing to press. They wait only while something would be
disturbed, and land the moment it ends: a row action is waiting for its answer
(or a Merge for its second click; an Update branch or bot rebase the server has
accepted holds nothing), a pop-up other than the
pull request pop-up is open, the mouse rests on the list (until you move away,
close a pop-up or leave the window), keyboard focus is on a control in the
list (until focus leaves it, on the pull request and issue lists alike; the
focus a tap or a click leaves on a button is not keyboard focus and holds
nothing, though a key press turns it into keyboard focus), a menu or an
explanation on a row is open, or a finger has just touched or scrolled the
page (for about a second). Being scrolled down holds nothing. A refresh you
asked for (Refresh now, or the one after your own merge) lands at once. When
rows land ahead of what you are reading,
the page scrolls by the same amount so nothing you can see moves. The pull
request pop-up itself doesn't hold the board: the list behind it keeps updating,
and the pop-up follows its own pull request (including a merge result or a
failure line). A change to any other row leaves the pop-up exactly as it is,
buttons included, so a click in it lands on what you were pointing at.
Focus stays on its row when the list redraws after a refresh you asked for.
When rows land, a row that joins fades in over 250 ms from 6px above its place
(ease-out), a row that leaves fades out over 150 ms (ease-in) and the rows
below glide to their new places over 250 ms, with the Web Animations API and
transform and opacity only. More than 5 rows added or removed together land
with the change cue and no motion, as do rows off-screen and a refresh you
asked for. With reduced motion on, nothing moves. Held rows never move.
When rows land, one polite line tells a screen reader
what changed ("List updated: 1 added, 2 removed"). A row that changed
in place also shows a cue for what changed: a 3px accent
`border-inline-start` and a tint (6% in dark, 14% in light) fading over 2
seconds, and a ring on the changed pill (label chip, Behind, milestone, CI)
fading over 1.2 seconds. A row whose only change is CI gets the pill ring and
no bar. The cue comes from the per-field change set of `diffItems`, never from
the row's text, shows only when a change lands (a held change shows none), and
under `prefers-reduced-motion` appears and clears at once (`steps(1)`).
Lengths and easing live in `web/src/lib/ui/motion.ts`. It announces nothing.

One live control leads the right-hand controls in the header of every
list card (Pull requests, Bots, Issues, Releases and Main branches): a
status word reading "Live", "Paused",
"Slow to answer", "Starting up" or "Not updating", "12 seconds ago",
a **Live updates** switch and a refresh button. On the Pull requests, Bots,
Releases and Issues cards the header stays at the top of the screen while the
list scrolls. It lets go on a phone showing the bulk buttons, where it is tall,
and on a screen 480px tall or less, so text enlarged to 400% still wraps. The
switch is your own control:
turning it off stops every automatic update until you turn it on again, which
applies what waited (Refresh now still works). The time is the snapshot's own:
it holds still while paused and moves to the newest one when you switch back
on, and a refresh that fails leaves
it where it was. "Live" means no forge has a cause: none is starting up, and
none is slow to answer. It doesn't promise that every
row is fresh, because a held server error, an unreachable forge's last rows and
a spent rate limit can all leave older rows under "Live". While a forge has a
cause, the control reads "Slow to answer" or "Starting up" (starting up wins
when both apply). It reads "Not updating" when the server hasn't answered for
twice `readIntervalSeconds` or the
live stream has been down for longer than one (never less than 30 seconds). It
goes back by itself when updates arrive, and a screen reader hears each change
once. Time spent in a hidden tab doesn't count toward the unanswered wait,
since the browser slows its timers there. The Main branches page has no poll, so
only the stream rule applies; it keeps reopening the stream, at most 30 seconds
apart. "Paused"
wins over all of these, and "Not updating" over the forge states. On Pull requests,
Bots, Issues and Releases that forge's chip says the same and a screen reader
hears it. The Main branches page has no forge health chips, so only the control
shows it there, and one polite line tells a screen reader which forge is "slow
to answer" or "starting up". It speaks once when a forge gains the state,
including one already there when the page loads, and stays quiet while nothing
changes. While paused, it waits for the page that switching back on or
Refresh now draws.
The pause isn't saved: a reload, or moving to another list, goes back to live.
The **Sort** control offers Last activity (the default, the server's order:
most recently updated first, whether or not a pull request is ready to merge),
Created, and Repository. Sort is saved with your other filters.

## Your own changes

Hiding or showing a pull request, ignoring or restoring a repository, and
changing an auto-update or rebase switch (from the board, the API or MCP) go out
on every open stream as soon as they are saved.

## Rows the page watches

The pull requests page also watches the rows you can see, in the order it
draws them, so their CI pills fold from the live jobs without a dialog open.
The stream takes eight watched subjects at once, and the pipeline panel keeps
the eighth, so at most seven rows are watched. Before the page knows which rows
are in view, it watches the first seven. A filter, a page of the pager, or a
grouping changes which rows are drawn, and scrolling changes which of them are
in view. The page watches the rows that came into view and stops watching the
ones that left. A re-render keeps the watch on the rows that are in view, so it
doesn't drop them and watch the first seven again. When the rows are swapped
for ones the last report didn't name, it watches the first seven until the new
rows are reported. Without an observer the first seven stay watched. A row
that isn't watched keeps the pill from the last refresh.

The server sends a row's new verdict before it lists the jobs again, and Merge
follows that verdict. So when the snapshot's CI turns to success after a
watched row's jobs arrived, and they still fold to pending, the row and the menu
pill read the snapshot until the jobs are listed again. A list that arrives
afterwards stands, a queued rerun for one.

The other way round, the jobs can show a run the snapshot doesn't know of yet.
The pill reads Running then, so Merge waits with it: the row draws none and the
dialog says it waits for CI. A snapshot that already says pending keeps the
server's answer, and so does an unstable pull request, which GitHub merges while
optional checks run.

When the live stream drops, a watched row reads the refresh again, so it doesn't
show a pill the stream can no longer vouch for. The row stays watched, and it
folds live again once the stream is back and lists it. A watch the server
refuses with 404 because it dropped that stream is not sent again, nor are the
ones queued behind it: the latest watch goes out when the next stream opens,
and the server logs that refusal as info. The Main branches page
does the same, except that a row falls back to the pill its snapshot
`runs` fold to. A run whose job list the forge cut short can't be folded, so
a row holding one keeps the status the server sent. The Issues page watches
the pull requests its rows draw a pill for, so those CI pills follow the live
jobs too. The
releases and bots pages share the pull request board but watch no rows, so
their pills read the refresh. A cancelled
run reads as cancelled on a watched row, as it does in the panel. On Forgejo,
jobs behind a failed one stay queued in a run that has finished, and nothing
starts them. A watched row and the panel leave them out of the waiting
count, so a failed run reads as Failed without a spinner. A rerun is a new
attempt, so its queued jobs still wait. The quick
filters and the auto-merge status still read the refresh.

## Menu counts and live readings

The menu pills count a row's live reading too. A pull request whose live jobs,
from a watched row or the open pipeline panel, say something else about CI than
the last snapshot did moves from one number to the other at once, on the menu
pill and in the link's name. A linked pull request pill that changes on the
Issues page moves the Pull requests menu pill the same way. The page works that
out from the server's numbers each time, so a snapshot that catches up counts
it once, and a row that is let go of, or a page you leave, goes back to the
snapshot's numbers. A draft or a hidden pull request is in no number, so it
moves none. The pills don't wait for a paused or held board to redraw its rows,
as they don't for a snapshot.

## The pipeline panel

The pipeline panel is one dialog on the pull request, bot, and Main branches
pages, so what follows holds on all three. It follows its row. While it is open,
a check's pill changes where it stands, in the order the panel already shows,
when the live stream says that pull request's or branch's CI changed. The
panel tells the stream which row it shows, and the server sends that row's job
list when the panel opens and again for each such change, and none while
nothing changes, so a finished pipeline is not read again, and a rerun
that starts sends it again once. A Forgejo pull request's list is also sent
again when its head commit gets a newer status, even if the row reads the same,
as when a rerun fails again. The panel never polls the forge, and the list
arrives as named `run` events that the plain snapshot readers don't see. There
is one event for each workflow run attempt, and one for each check that
belongs to no run. A rerun is a new attempt, so it sends a new event, and a
`gone` event retires the attempt it replaces. The last event of a list is
marked `final`, and the panel redraws once it arrives.
A run event also carries what the forge reported about the run attempt itself:
its `status`, its `conclusion` once it has ended, and when it started and
finished. They are the forge's words, and a run's conclusion can differ from
its jobs'. Each is left out where the forge gave none. A check that belongs to
no run, such as a legacy commit status or a third-party check, has none of
them, and neither does a GitHub check run whose workflow run the forge's lists
don't hold. GitHub gives no finish time for a run, so that one is always
missing there. A Forgejo run held back with no jobs yet arrives with nothing
but its status. A held GitHub run has no run event of its own, so it carries no
run facts.

## Webhook facts checked against reads

A GitHub check delivery is also kept, in memory and for a day at most, as a
forge-neutral fact about that check, and set against the next read of the same
pull request's checks (the panel's, or the MCP tool's). Where the read describes
the same run attempt differently, the server records which field differed
and logs it.

A check fact holds the check's name, commit, source, status and conclusion, its
run, attempt and check id, and what started the run. It also holds the check's
page address, its job id (a workflow job only), and the times it started and
finished, each as the `check_run` delivery said it. A `workflow_run` delivery
adds the run's number, its name and the workflow's name to the facts of that
run, in the words a read of the run uses. A field a delivery doesn't state stays
empty, never guessed: another app's check, for example, may carry no times. A
read that leaves a field out proves nothing about it, so only a field both
sides state can differ. `url`, `jobId`, `startedAt` and `completedAt` belong to
one attempt, so they are compared only for an attempt both sides name and
agree on. `workflow`, `runName` and `runNumber` are the run's, so they are
always compared, as are `status` and `conclusion`. None of this is on the API.

### The ledger of workflow runs

A GitHub `workflow_run` delivery is also kept in a ledger of runs, per commit
and run id, in memory and for a day at most. It holds the run's state and
attempt, never its jobs, and exists because a run held for approval or one that
failed to start has no job, so no `check_run` delivery names it. A run's state
only moves forward, a later attempt replaces an earlier one, and approving a
held run starts it. The ledger holds at most 500 commits and 50 runs for each,
and forgets the least recently named first.

The server says a commit's runs are known complete only when the ledger has
heard of one, none is held (waiting, or concluded `action_required`), none was
dropped to stay within the bounds, and no read has disagreed with it since one
agreed. Forgejo, which sends no such delivery, is never known complete.
The next read of the same pull request's checks is set against the ledger. A
run the read has jobs for and the ledger never heard of counts as a
disagreement, since a delivery was lost, and so does a run the ledger has
further along than the read. A held run the read doesn't list is expected. The
disagreement is logged and kept (at most 200, for a day), and puts the commit
back to not known complete until a later read agrees. It isn't counted towards
any trust, and nothing shown depends on the ledger yet. None of this is on the
API.

A fact that is only behind the read is not a disagreement. A read that says
the same as a fact is counted, once per fact. A GitHub commit status delivery
is compared the same way, with the status of that name only, and counts
towards no trust either way.

Until twenty reads have agreed and none of the same attempt has differed on this
connection, nothing is shown from these facts: the panel, the rows
and the stream read as they did without them. After that, a delivery that names
a pull request's head commit sets that row's `rechecking` flag and has the pull
request read again. A push to a pull request's head branch, a push to its base
branch and a review that states a verdict set the same flag, once the forge's
pushes compared with a head, its pushes compared with a base, or its verdicts
compared with a read, respectively, have agreed twenty times with none
differing. The counts, CI state and merge state stay as read until it
arrives, and the flag ends with it or five minutes after the first delivery.

### Releases, alerts and branch protection

A release, a removed release or a Dependabot alert that states its tag or
severity sets the same flag on the repository's main branch row, and a branch
protection rule that names one branch sets it on the pull requests based on it.
Each kind has its own count, and is trusted only after twenty agreeing
comparisons and no difference on this connection. None is trusted yet, as no
real deliveries have been compared, so these deliveries still only have the
row read again. What the delivery doesn't state (the release's notes, the
alert's count, the rule's other settings) is never set from it. Forgejo sends
no such event for a row to show, so nothing changes there.

A trusted check delivery that names the tip of a repository's main branch sets
the same flag on that row, keeps its status and counts, and has the branch read
again. The row's CI pill takes the same cue as a pull request's, and loses it
when a later message leaves the flag out. A row with no pipeline has no pill and
shows nothing.

### Reruns and cancels

A rerun or cancel done through the app needs no delivery and no comparisons.
A rerun sets the flag on its pull request and reads it again. A cancel names a
run, not a row, so it does that for every pull request of the repository that
shows checks running or waiting, and reads the default branch when that does;
with none of either, it reads the repository. A reopen reads the repository,
which lists the pull request again. These reads are paced and held for the rate
limit like a delivery's, and a refused action reads nothing.

### Saved counts and the stats endpoint

The comparison counts are saved in the database, so a restart keeps them, and so
does a settings save that leaves the connection as it was. They belong to the
connection: another token or app starts from zero, and disconnecting the forge
deletes them. A release that changes how a kind is compared starts that kind from
zero. Forgejo deliveries are not read this way yet.

`GET /api/v1/stats/webhook-facts`, and the `get_webhook_fact_stats` MCP tool,
report these comparisons and the ones for other kinds of delivery: for each
forge and kind, how many agreed, how many differed and which fields differed,
for the connections in use. `since` is when the oldest of those counts began. A
kind never compared has no row.

The `push` row also states `pullRequestHeads` and `pullRequestBases`: the
pushes compared with a pull request's head, and with its base commit. Marking
pull requests on a push rests on these counts, not on the push count, each
needing twenty agreements and no difference. Each is absent until one such
comparison was made.

## The rechecking cue on a CI pill

The row's CI pill keeps its word, count and fill while the flag is set, draws a
dashed track and a small refresh mark, and adds "The checks are being read
again." to its accessible name. The page reads the flag in one place:
true adds the cue and the note, and anything else, including a missing flag,
adds nothing. The cue never
says the checks passed or failed, and when the next message leaves the flag
out, it goes without a reload.

## Why a queued job waits

A queued Forgejo job also carries `waitingFor`, the reason it has not started:
`jobs` when it needs earlier jobs (Forgejo's `blocked`) and `runner` when it is
ready and waits for a runner (`waiting`). The row says "Waiting on earlier
jobs." or "Queued for a runner." A blocked job in a run that has failed never
starts, so it carries no reason and reads "Not started yet." as before, and a
GitHub check never carries one.
Each job in a run event carries a `status` (queued, in progress, completed,
waiting or unknown) and, once it has finished, a `conclusion`. The conclusion
is the forge's own word, not a fixed set: GitHub's `neutral`, `stale` and
`action_required` arrive as they are, next to `success`, `failure`, `cancelled`,
`skipped` and `timed_out`. The panel works out the word and glyph it shows from
those two, so a client of the stream does the same. The panel reads `neutral` as
passed, `stale` and `startup_failure` as failed, and a word it doesn't know as
unknown: neither a failure nor a pass.
If the stream is down, the panel says so with a Retry button. If the browser
can't hold a stream open at all, the panel reads the list once when it opens
and again on Retry, and doesn't follow changes. A change to any
check's state is announced politely once
("Checks updated: test is now Passed.", or "Checks updated: 2 checks changed."
when several moved), the same line again when the same thing happens twice, and
the panel redraws nothing when no check differs. With updates paused,
the panel holds the newest list and says "Live updates are paused. These
checks may be out of date."; turning updates back on draws the held list.
A redraw keeps keyboard focus on the same check's link or log, even
when checks before it came or went; if that check is gone, focus moves to the
close button.

## Draft pull requests

Draft pull requests are left out by default. The **Show drafts** toggle in the
filter bar, off to start with, brings them back, marked "Draft", and its muted
"N hidden" count says how many are left out. The choice is saved like the other
filters and goes with every dashboard request, refresh, and the live stream.
The toggle is always drawn, and dimmed while the page has no draft to show.
Each page counts its own: the server sends `hiddenDraftsByKind`,
the hidden drafts split by kind of pull request, so a draft
dependency pull request offers the button on Bots and dims it on Releases.

## What the stream sends

Each connection to the live stream starts with the whole snapshot, the same
data `GET /api/v1/dashboard` answers, so a reconnect always begins from the full
board. That is the only whole snapshot the connection sends. After it, the
stream names what changed, so a client redraws only that, and a refresh that
changed no subject sends no event:

- A `subject` event for each pull request, issue or main branch that is new,
  changed or gone. It carries that subject's data in the shape the dashboard
  endpoint lists it in, or `removed: true` when it is no longer listed. An
  event that changes several subjects sends several events.
- A `board` event when something that belongs to no single subject changed:
  forge health, the counts, repositories, rate limits, queued actions or
  auto-merged pull requests.

- A `restarting` event, once, when the server starts shutting down. It is the
  last thing on the connection: the stream ends right after it. Its data is
  exactly `{"restarting":true}`. The board answers with a calm "Restarting. Back
  in a moment." banner (a status, not an alert, and no forge named) instead of a
  lost connection, keeps the last data on screen and reconnects as usual. The
  banner clears when the stream opens again, and a failed read while it shows
  doesn't replace it. Anything else in that event is ignored, and so is the
  event for a client that doesn't know it. A read that gets no answer or a 502,
  503 or 504 says the same, and clears when the next read answers. It gives
  up after three failed reads in a row or 60 s, and the board then shows the
  real error: a restart is over by then (the drain is 5 s, the stop grace 10 s
  more).

## The service status

`GET /api/v1/status` answers the phase (`starting`, `ready` or `stopping`) and
the release tag as `version`, with `Cache-Control: no-store`. It needs no
sign-in, calls no forge and reads no database, so a page can ask it while the
stream is down or a read has failed.

- `starting` holds until the first live read of the forges since this process
  started has finished, whether each forge answered or failed, or until the
  grace `/readyz` allows for that first read (30 s from the first start) has
  run out, so a stuck read can't hold the phase for good. A server that
  answers from its saved snapshot is still `starting`, because the snapshot's
  `firstRefreshDone` is true then. With nothing connected yet there is nothing
  to read, so the phase is `ready`.
- `ready` is the rest of the time. A forge that is unreachable later does not
  change it: that is dashboard data, in `forges`.
- `stopping` is set when the shutdown drain begins, the moment `/readyz` turns
  503. The `restarting` stream event follows when the server stops its
  streams, at the end of the drain. A draining server still answers this
  resource with 200, and the body carries the phase.

`version` lets a page built from an older release see that a new one was
deployed.

### What the page does with it

The page asks when the stream drops, when a read of the dashboard fails, when
a lazy chunk fails to load, when the tab becomes visible and every minute while
it is visible. It asks again every 2 s while the phase is not `ready`, so the
words go as soon as the service is up.

- `starting` puts up the calm "Starting up. Back in a moment." banner, and the
  banner for a forge that is unreachable stays down until the phase is `ready`,
  since the first reads of the forges are the thing in progress.
- `stopping` says "Restarting. Back in a moment.", the same words as the
  `restarting` event.
- The first `version` an open page reads is the release it loaded with. When a
  later answer names another, a "A new version is available: 1.2.2 becomes
  1.2.3." prompt naming the loaded and the newest release, with a Reload
  button, shows on every page. An unknown version or a `dev` build is not
  named: the prompt says only what it knows. With both releases known, "What
  changed" lists their differences from the new release's `changelog.json`
  (and `changelog-older.json`, when the loaded release is further back),
  merged under one heading per kind. The
  page never reloads by itself, so an open dialog or an unsaved Settings
  change stays as it is.

### Retrying the read when a dialog opens

Reads a dialog sends when it opens are made by the page itself. When one
fails the way a restart does (502, 503, 504, no answer or a timeout), the page
retries it by itself and the dialog says "Updating. Back in a moment." with no
error and no Try again. The wait doubles from 1 s to a cap of 8 s, with random
spread so open tabs don't retry together, and a `Retry-After` is a floor on it.
After about 30 s, or for any other error, the usual error and Try again show.
Only reads retry: an action that fails is never sent twice. One shared helper
carries the policy; the pull request details dialog, the milestone dialog,
a check's Show output panel and the security alerts dialog use it so far. The
panel and the security alerts dialog wait on the same line they use for
Loading. The checks list itself arrives over the stream and the kept copy is a
quick optional read, so neither retries this way.

The events follow the connection's own `includeDrafts` and `includeHidden`: a
pull request that a filter now leaves out arrives as removed, and one it now
lets in arrives as changed. The server compares each snapshot with what that
connection was last sent, so a slow reader that misses a snapshot still gets
every difference in the next events. A snapshot that is older than one already
sent on the connection is dropped, so a subject never goes back to an earlier
state. The aggregator never dates a snapshot before the one it replaces, even
when the clock steps back, so a drop only means a snapshot lost the race. After
a forward jump or a step back, the stamp holds at the later time until the clock
catches up, and a held time saved to the snapshot cache comes back after a
restart. Nothing is lost or reordered. If one
were ever dated earlier, a client would see no event for it and the page would
keep the earlier state until the next snapshot dated at or after the newest one
sent. To make those comparisons, each connection keeps one serialised copy of
the snapshot it last sent, so the memory the stream uses grows with the number
of open connections. Earlier versions also sent the whole snapshot after every
change as a default message. They no longer do, so a client that only listens
for default messages must follow the named events instead.

The page applies these events to the snapshot it holds: a `subject` event
replaces, adds or drops that one pull request, issue or main branch, and a
`board` event replaces the facts that belong to no subject. Rows the event
doesn't name stay as they are. The whole snapshot
a connection opens with replaces what the page holds. The poll
still reads the whole snapshot on its schedule and puts right anything an event
missed.

## The pipeline dialog from the kept copy

The server keeps the last read of each pull request's jobs, in memory, so the
pipeline dialog can open at once and a repeat open costs the forge nothing. The
page asks `GET /api/v1/pull-requests/checks` with `cached=true` first, for a
pull request it isn't already watching (the board watches the rows in view).
When it answers 200 the jobs are drawn at once. When it answers 404, or fails,
nothing is shown and the dialog follows the live list through the stream's
watch, which is a read of the forge. After a 200 the watch follows too, and its
list lands over the kept one in place: the jobs keep their order and the
keyboard stays where it was. The kept call is bounded to three seconds and
counts as a miss when it runs out. The watch starts only after it ends, so that
a kept answer is never drawn over a newer live one. On a forge that always
answers 404 every open pays that one round trip before the live read. A branch
has no kept copy and always reads live. Every read of a pull request's jobs
replaces its copy, whether the pipeline dialog, the stream or the MCP tool made
it.

A kept copy is answered only while all of this holds, and otherwise it is a
miss, never a stale list:

- It was read less than a minute ago.
- No `check_run`, `workflow_run` or `status` delivery named the pull request's
  head commit since the read began. A delivery in the same instant counts as
  since. A `workflow_run` delivery is noted by commit only: it can report a run
  held for approval or one that never started, which no `check_run` reports,
  but it doesn't make the repo count as delivering checks.
- The head commit and the pull request's board row (CI state, check counts,
  the newest status) are as they were when the read was made. The stream lists
  again on the same row.
- The forge reports check changes by webhook. Forgejo sends no event for a
  commit status, so nothing could say a copy there went out of date: on Forgejo
  the answer is always a miss and the dialog reads live, as before.

Deliveries are held in memory, so a copy is not kept across a restart either.
The answer carries `readAt`, the time the read it comes from began.

## The pull request and issue pop-ups from the kept read

The server saves the last read of each pull request's and issue's details
(`cached=true` answers it at once). It also notes, in memory, when that read
began. The `cached=true` answer carries `current: true` when no delivery that
changes what the dialog shows (a comment, review, label, title, edit, close or
reopen) named the item since the read began, none arrived for the repository
that no item could be tied to, and the read is no more than 60 seconds old. A
delivery in the 5 seconds before the read began counts too, since a forge can
answer with what it held before it. The repository's webhook also has to work:
the last refresh found it switched on and subscribed to the issue, pull
request, comment, review and milestone events, when the read began and since. A
hook seen broken, or one the dashboard had to create or repair, withdraws every
earlier read of its repository. Then the page draws the kept answer and skips
the live read: it asks nothing more of the forge. Without `current`, or with it
false, the page draws the kept copy and reads live behind it, as before. A
webhook fact for the item still updates an open dialog. The page waits only a
moment for the kept answer before it reads live, so a slow one never holds the
dialog back. Forgejo never sets it. A reaction has no webhook, so nothing
reports one; only the 60-second limit bounds how long a new reaction can go
unseen.

A milestone's kept list works the same way, one repository and page at a time.
Marking it `current` needs the working webhook above, and no delivery about any
of the repository's issues, pull requests or milestones since the read began or
in the 5 seconds before it. It has no 60-second limit: the dialog shows no
reactions. Otherwise it draws the kept list and follows it with the live read.
Renaming, recolouring or deleting a label sends none of those deliveries (the
dashboard doesn't subscribe to label events, which would mean rewriting every
hook for a change in looks only), so the kept list shows the old label until
the next live read.

## When nobody is looking

The server refreshes your forges on a schedule (`REFRESH_INTERVAL`), but it
rests that schedule once nothing has used the dashboard for `IDLE_AFTER` (15
minutes by default). What counts as use is a tab someone is looking at: the page
tells the server when its tab is visible or hidden and sends a short heartbeat
while it is visible, and a visible tab with no pointer, key, or scroll input for
the period stops counting too. A forgotten tab in the background, a laptop with
the lid shut, or a browser that crashed (no heartbeat for three minutes) lets
the schedule rest. The live stream stays open and keeps delivering snapshots
either way; it just doesn't hold the schedule. A visible tab that nobody
is at, on a second monitor say, counts only until its input has been quiet for
the period. The first request after a rest, or a tab becoming visible again,
makes one refresh, and the live stream pushes it to the
open board a moment later; that first request itself, and a client with no live
stream such as the API or MCP, is answered with the data from before the rest.
A webhook delivery still refreshes the repository it names while the schedule
rests, and so does the schedule while a pull request armed for merge or a
behind one waiting for auto-update needs it.

## The status details

The word Live in the card header opens the status details, 520 pixels wide on
a desktop and a sheet from the bottom edge on a phone. It lists every forge, the
ones with a fault first. Each forge shows its name and a state pill that says
the state in words and an icon: Answering, Budget spent, Not reachable,
Degraded, Token rejected, Wrong URL or Sign-in expired.

Under the pill sit the forge's API budgets, drawn as on Insights: one gauge for
REST and one for GraphQL where the forge reports them, with what is left, when
it resets and the cost of the last poll. A forge that answers and has no request
limit (the `rateLimitKind` capability is `unlimited`) says "No limit."; one
that has a limit but reports no budget says "Not reported."; one that can't be
reached draws no gauge. While the
server holds a forge's background refreshes back to keep some budget for you,
the details say until when. That time can already be past, and then the line is
not shown. It is never a promise that a refresh comes at that time.

A forge with a fault also shows what to do about it, the forge's own incident
report, and the Why?, What still works and Last failed refresh sections where
they apply. Beside Retry (or Sign in), **Copy error details** puts that forge's
facts on the clipboard as plain text: its state, the older data, the facts of
the last failed refresh and any shared cause. Addresses, host names, tokens and
email addresses are replaced before anything is copied. Where the browser
refuses the clipboard, the text is shown to select and copy.

## The age in the status details

The live status details say how old the rows on screen are ("Showing data from
14:32, 3 hours ago"). For a failed full refresh with newer reads it is the age
of the last complete read. That age keeps counting once a second without a
refresh, so you can tell how stale the data is during an outage. With both
forges down it counts from the oldest data. A screen reader isn't told again as
it counts.

A forge whose failure the server kinds as unknown or unreachable, and whose
freshest read is under a minute older than the snapshot that reports it, is
worded as a failed full refresh, not as unreachable. The details say "The last
full refresh of GitHub failed" with the time of the last complete read, and adds
the freshest read only when it is later. The spoken health line and the chip's
label say "full refresh failed" too (a forge that is down draws no chip, so the
line is what is heard), and the rows marked Earlier data agree with them. The
rule is decided once per snapshot from its own time, never from the clock, so an
unchanged snapshot reads the same however long it stays on screen. The
snapshot's time can be moved on by another forge's refresh, so a forge that has
gone dark can still read "full refresh failed" for up to about a minute of
snapshot time after its last read. A forge nothing was read from keeps the
unreachable wording, and so do a failure with no kind, a wrong token or instance
URL, and an upstream error, which says what the forge answered.

A forge whose failure the server kinds as `signin_expired` (the linked
account's token no longer works) is not down, so the
details say the sign-in expired or was revoked. They offer a button labelled
"Sign in", which opens the sign-in page and brings you back to the page you were
on, and no Retry for that forge, since reading again fails the same way. Beside
a forge that is truly down, Retry stays.

## When full refreshes fail but webhooks keep landing

A full refresh that fails (the repo list can't be read, the pass runs past its
deadline, a rate limit) carries every repo's rows over and marks each repo as
last read at the time of the last good refresh. A webhook still refreshes the
one repo it names, and that repo's mark clears. The forge stays marked
unreachable while any repo holds only carried-over rows. Once a webhook has
refreshed every repo, the forge reads as reachable again and its error is gone,
whatever the last full refresh did. The next failed full refresh then carries
the rows over as read at that moment, not at the old time. A repo a webhook
refreshed during a failure is not marked again by the next failed full refresh.
This holds when a failed full refresh is still running as the webhooks land: the
webhooks' work stands when it finishes, and the forge stays reachable.

The server log names the cause of each failed full refresh: `full refresh failed`
carries the forge and a `cause` (the error kind, such as `rate_limited` or
`unreachable`), and `fetch deadline passed with the forge still fetching` names
a forge that was only slow.

When a forge's reply arrives whole and can't be read, say a proxy's HTML page
with a 200, the log also has `forge reply could not be decoded`. It carries the
forge, method, path, status, content type (cut at 128 bytes) and body length,
and nothing else the reply said. You get it whether a refresh, an action or
opening a row made the request, and for lookups that fall back quietly.
Signing in and connecting an account write it too, except for the request that
trades a code or a refresh token for an access token.

## When a forge is slow

The schedule waits three minutes for a forge, and so does the read made when a
queued action comes due. A refresh you ask for waits one:
the Refresh button, a sign-in, and the catch-up when you open the board after
nobody has been looking. After that minute you get the board back, but the read
keeps going for the rest of the three. Its rows appear when it answers, with no
second refresh. Until then the forge reads "Slow to answer" and keeps the rows
it had, and it isn't asked again. A forge never read before shows no rows yet,
and that isn't read as "nothing open": your saved auto-update choices are kept,
queued actions wait for up to an hour after they first came due, and its
controls stay off until it answers. With no pull requests from anywhere else,
the pages keep their loading placeholders instead of saying there are none.

Two kinds of forge don't change while they're read again. One still starting up
after a restart stays "Starting up". One that was unreachable stays unreachable,
with its error shown and its controls off, until a read succeeds. Queued
actions are held meanwhile, for up to an hour after they first came due. None of
this counts against the forge, however often you press Refresh.

A forge that has just answered wins over the restart wording. If the server
restarted a moment ago and a forge failed its full refresh but was read within
the last minute, the banner and the spoken line both say its last full refresh
failed, not that it is starting up, since the forge did answer.

Rows kept while a forge is slow never decide a queued action. While its forge is
slow the action stays queued and is tried again, for up to an hour after it
first came due. The buttons on those rows still work for you: you can see how
old they are, and nobody is looking when a queued action runs.

The same holds for other rows kept from an earlier read: those of a forge whose
server error isn't shown yet, and those of a repository or GitHub App
installation that couldn't be read.

## Troubleshooting a false unreachable status

The status details say a forge is unreachable when its fetch failed with no
answer (or says only the last full refresh failed, as said earlier), and also
when it was silent past the three minutes too often. The server log tells the
two apart. Look for these lines:

- `fetch finished` with `outcome=ok` (Debug level) is a fetch that answered, with
  its `duration`. Compare it to the deadline to see how close a healthy forge
  runs.
- `fetch finished` with `outcome=error` is a fetch that failed, with the
  `error_kind` (`unreachable` for no answer, `upstream_error` for a 5xx from the
  forge, `rate_limited`, `unauthorized` and so on). The log never carries the
  forge's reply text. For GitHub, `forge unreachable` adds the same `error_kind`
  and the `status` of a 5xx.
- `stopped waiting for a fetch, which goes on` (Info level, `path=waiting`)
  is a refresh you asked for giving the board back after its one minute. It
  isn't a miss.
- `fetch deadline passed with the forge still fetching` means the forge never
  failed. The three minutes ran out and the fetch was cancelled. `running_for`
  is how long it had run and `deadline` is the limit.
- `fetch finished` with `outcome=late` is a fetch that ended after the refresh
  that started it had stopped waiting. After a `waiting` line alone, its answer
  was applied. After a deadline line, it was dropped.
- `fetch skipped, the last one is still running` means the forge was not asked
  this pass because the previous fetch had not returned. `running_for` is how
  long that earlier fetch has been going. Both forges showing this together
  points at a slow host, not at the forges.

### Reading it without the log

You can read the same without the log. A forge whose last refresh failed or
missed carries `failure` on the dashboard response: its `path` (`error`,
`deadline` or `skipped`), `at`, how many in a row (`consecutive`) and
`lastReadAt`, about when its rows were last read, left out for a forge never
read. It also says what was being asked (`request`: `listing` the repositories,
`querying` them, or the whole `refresh`, which a `deadline` or `skipped` pass
always is) and, for a request that got no response, how it failed (`fault`:
`timeout`, `dns`, `refused`, `reset`, `tls` or `resources`; left out when
there was an answer or none fits). The fault is a class read from the transport
error, never its text, so it holds no address. It's there while the rows are
still held too, and only a full read that answers removes it. A webhook refresh
leaves it in place. That means a forge can read as reachable again and still
carry it. A restart or a change of settings rebuilds the aggregator, which
clears `failure` and the `consecutive` count. The status details show them
under **Last failed refresh** for each down forge, in plain words: what kind of
refresh it was, what it asked, how it failed when that is known, when it was
recorded, how many in a row and when rows were last read. It says what
happened, never why. All of it passes through the same scrub as the sentence,
so no address, host name, token or email is shown.

### How much of the forge is old

While `staleSince` is set the health also says how much of the forge is old.
`staleSince` is the oldest data on show, so on its own it dates all of it.
`staleRepoCount` is how many repositories still show an earlier answer (those
whose own `staleSince` is set), and `freshestReadAt` is when anything of the
forge last read fine: whichever is newer of `staleSince` and the last time a webhook
refresh read a whole repository. With no such refresh it equals `staleSince`.
Each webhook refresh that reads a repository lowers the count by one and moves
`freshestReadAt` on, until none is left and `staleSince` goes with them. After a
restart the saved rows count as old, one per saved repository. A webhook
refresh that lands before the full read fails moves `freshestReadAt` past
`staleSince` without making any repository current: the page may say "some
data is current" only when `staleRepoCount` is below the repository count. A
forge that last answered with no repositories has `staleSince` but neither
count nor `freshestReadAt`, as there is nothing old to count. A forge that
isn't stale has neither fact, and neither has one that only holds rows for a
slow pass (`cause: "slow"`, which has `rowsReadAt`). When only some GitHub
installations fail, the forge still answers and carries `failedInstallations`
instead, so there is no `staleSince` and no count. The status details say,
per forge, how many repositories show older data and when the freshest read was,
and leaves out whichever fact is absent. When every repository shows older data,
they say "All 3 repositories" and name no freshest read, since none is current.

### An unknown failure with a fresh read

A forge whose `errorKind` is `unknown` and whose `freshestReadAt` is later than
`staleSince` isn't called unreachable. The banner says its last full refresh
failed, and gives both the time of the last complete read and of the freshest
one. The forge's health chip, where it has one, and what a screen reader hears
say "full refresh failed" too. With nothing read since, or with a known error
kind, they still say the forge is unreachable. The forge's controls stay off
either way.

### When every forge fails

When every forge has a `failure` and they were recorded within three minutes of
each other, the dashboard response also carries `sharedFailure`, so a page can
tell a host that is struggling from forges that are. A single configured
forge counts, and it is left out while any forge still works.
`GET /api/v1/main-branches` doesn't carry it: it shares `ForgeHealth` but not
the dashboard response. `signals` lists what points at this server's side:
`deadline` (a `deadline` or `skipped` path), and the faults `timeout`, `dns` and
`resources`. `looksLocal` is true only when every forge's failure carries one.
It says "looks": a shared timeout can still be a network path outside the host.
Like `fault`, it is read from the classified failure, never from error text.
When `looksLocal` is true the status details say the problem looks to be on
this side rather than at the forges and list the signals.
Without it, or when it is false, they say nothing extra.

### Held deadline passes

A deadline pass is held, not shown at once: the forge keeps its last good rows
and health until `ForgeFailureThreshold` (3) passes in a row have missed, as
long as the forge was read at least once before. A skipped pass counts too, but
only once the earlier fetch is past the three minutes. A good fetch resets the
count, and a real failure (`path=error`) shows at once as before. So the banner
from these paths appears only when the forge stayed silent for several passes.

Each warning here carries a `path`: `deadline`, `skipped` or `error`. A real
outage shows `path=error` and the error kind. A slow forge shows
`path=waiting`, `path=deadline` or `path=skipped`, and a late line, and no error
kind. These lines also appear where no banner shows. The forge's health then
carries `cause: "slow"`, and the page reads "Slow to answer" instead of "Live".
It means the forge hasn't answered yet. A fetch still running clears it when it
answers. After a miss, the next pass that doesn't miss clears it, even when it
holds a 5xx or skips the forge to save its rate limit. A webhook that refreshes
one repository doesn't, so the wording can stay until the next full pass. Only
the third miss in a row shows the forge as unreachable, and that health has no
cause.

### The age while a forge is slow

While the cause is `slow`, the health also carries `rowsReadAt`: about when the
held rows were read. Pull requests, Bots, Issues and Releases show it beside the
chips as "Slow to answer, showing data from 3m ago", and the age counts on while
you watch. It isn't `staleSince`: the forge still counts as reachable, so no row
action locks. The line goes when the cause does.

Read the age as approximate. It's normally the last full read that answered, and
that includes one that couldn't read some repositories, whose rows are older. If
webhooks made every repository current after a failed full refresh or a restart,
it's the time of the last of those, so rows refreshed before it are older.
Webhooks can also refresh single repositories later, so some rows can be newer.
The age on an unreachable forge's rows is worked out the same way.

### The age after a restart

After a restart the age is whichever is newer of two times: the newest fetch
time among the saved rows, and the time of the forge's last full read. That time
is saved on every refresh that read the forge in full, even when no row changed.
A refresh that held the old rows (a 5xx, a missed deadline, a spent rate-limit
budget) or could not read every repository leaves it as it was. It is the time
the pass finished, which can be up to a deadline later than the read itself, the
same as a row's fetch time. On a quiet account the second is the recent one, so
the page doesn't say "48 minutes ago" over a read that finished seconds before
the shutdown. Each row keeps its own fetch time, so a repository that last
changed an hour ago is still not shown as newer than that.

After a restart the saved rows carry `cause: "starting"` (the same fact as
`starting`) and the page reads "Starting up", unless the saved rows are younger
than five minutes. Then the page says nothing of the start: no "starting up"
pill, no notice above the list, no "Earlier data" chip, "Live" in the list
control, nothing for a screen reader, and no "starting up" banner on the Main
branches page. It decides this itself from `staleSince`, so the API sends
nothing extra, and the actions on those rows stay locked until the forge
answers. A settings change rebuilds the forges without a restart and restores
the saved rows the same way. Each health then carries `startingReason:
"reconnect"` instead of `"server_start"`, and the web says the forge is being
read again ("Reading again"). The server only states the reason. At five minutes
and older the wording is as above, since the rows may really be old, and a forge
past `ForgeFailureThreshold` keeps its unreachable
state whatever the age of its rows. A first fetch that hits its
three minutes, and a pass skipped behind it, don't change that at first: no error
kind and no banner. Its late answer is dropped. When `ForgeFailureThreshold` (3)
passes in a row have gone unanswered, because the first fetch hangs or because
the forge is always slower than the deadline, it stops being "Starting up": its
health carries `errorKind: "unreachable"` and no cause, and the unreachable
banner shows over the saved rows. In the first five minutes after the start that
banner still says the forge is starting up (`recentlyStarted`). The next good
read clears the error. The log has the deadline and skipped lines for it. Each of
those lines, and the `fetch finished` line of a failed or late read, says
`since_start` (how long after the process started) and `pass` (which pass of
that forge it was, counting skipped ones). The first full read of each forge
after the start logs `first full read since start` with the same two fields and
its `duration`, so how long a forge's first read takes on your account is in
the log rather than a guess. A read that fails with an error rather than a
deadline is shown as an error at once, not held for three passes, but it counts
toward the same three in a row. Two kinds of error are the exception: the
forge's own 5xx, and a request that got no response with a `fault` of
`timeout`, `reset` or `resources` (a blip on shared egress under load, which
includes a reply cut off while it was being read). Those
keep the last good rows for the first two passes in a row and show only on the
third. `dns`, `refused` and `tls`, and any failure with no fault, still show at
once.

### What holding a failure costs

Holding a no-response failure has a cost. At the default `REFRESH_INTERVAL` of
20 minutes, a real outage that shows as `timeout`, `reset` or `resources` first
shows as the banner on the third pass, about 40 minutes after the first
failure. Until then the page shows the held rows as current: they carry no
`cause`, so nothing marks them old. The banner's Details still list the
failure and how many in a row it is. This reverses the earlier rule that a
request with no response is never held, because one such failure on a
busy host raised the banner for both forges while the forge was up.

While the forge is starting up there is no `full refresh failed` line; once it
is shown as down, a pass that hits its deadline logs one.

## The first load after a restart

A restarted server starts from the snapshot its last run saved, so the board
shows those rows at once. Their forge reads as starting up, with a stale time,
until a fetch from it answers in time; one that fails, or three passes in a row
with no answer, is shown as unreachable. Saved Forgejo rows come back
only for the instance and credential they were read with, so after either changes,
Forgejo's rows wait for the first read. The rest of this section
covers a start with nothing saved (for example a first install or a new database).
There the first snapshot is empty. While the snapshot's `firstRefreshDone` is `false`,
Pull requests, Releases, Bots, Issues and Branches show placeholder rows and one
polite line that names the page's own subject, not their empty states: "Loading
your pull requests…", "Loading your release pull requests…", "Loading your bot
pull requests…", "Loading your issues…" or "Loading your branches…". Insights
and Settings' Repositories say "Loading your insights…" and "Loading your
repositories…" to a screen reader only. The page picks the words; the server
sends the same flag for every page. The navigation shows a dash where a count
would be. After about ten seconds the line says the first refresh can take a
while. The placeholder doesn't animate under reduced motion. A snapshot without
the flag counts as loaded. An unreachable forge still shows in the forge health
banner. While the flag is `false` the server also advises a short
`readIntervalSeconds` of 2, so the rows appear soon after the refresh ends, not
up to 30 seconds later.

## The first refresh

With nothing saved, the first snapshot is empty until the first refresh for that
user ends. A snapshot restored from the last run already counts as loaded, so
`firstRefreshDone` is `true` for it. `firstRefreshDone` on the dashboard
snapshot tells an empty board from one that hasn't loaded: it is `false` from
process start until the viewer's first refresh has finished, whether it
succeeded or failed (a failed one shows in the forge health), and `true` from
then on (including after later refreshes and settings saves). The one
exception is a board with no pull requests while a forge's first read is still
running: it reads `false` until that forge answers. It is not stored,
so a restart resets it. The first refresh starts when the process does, from the
saved credentials, so it is usually done before you sign in. An account with no
saved settings has nothing to refresh, so it reads `true` at once. `GET
/api/v1/dashboard`, the stream and the `get_dashboard` MCP tool all carry it.

The page doesn't wait for that answer to say it is loading. The server can hold
`GET /api/v1/dashboard` for up to 15 seconds on a cold start, so if nothing has
answered after 200 ms the list pages show their placeholder rows, the polite
loading line and a dash in the navigation, and a warm
server that answers inside that time shows none of it. A failed first request
drops the placeholders. The "Still loading" text appears 10 seconds after the
page opens, and the page reads again after the interval the server advises
(`readIntervalSeconds`, between 1 and 300 seconds). The "… ago" time
stays hidden until a snapshot carries a real time.

## Navigation counts

Every item in the navigation shows how many items its page lists, and how many
of them are failing. It is one pill: a neutral **total**, then the outcomes,
failing (red) and passing (green), then a thin divider and the state, running
(amber, a spinner, or a still clock under reduced motion) and queued (an
hourglass), for what only waits for a runner and is filed under Queued on the
page. Each count has its own glyph so colour is never the only signal. Branches
counts default branches. Pull requests, Releases and Bots count their pull
requests (without the ones that belong to another of the three). All four show
the failing, passing and running and queued counts. The divider appears only
when a state count follows an outcome, and not on a phone. A pull request with
no checks gets a neutral count with a dashed circle, last, worded "without
checks"; it is not counted as running. One held for workflow approval is a part
of its own ("waiting for approval"), so the numbers add up to the total. All
four draw a stop glyph in neutral ink for what was cancelled, shown after
passing: a pull request whose only non-passing runs were cancelled, or a branch
whose last run was. Branches adds a neutral count with the same dashed circle
for the branches with no pipeline, so its numbers do add up. A zero is never
drawn. The total is left out when it would only repeat the pill's single count
(2 running of 2 shows "2 running", not the same number twice); with two
categories, or one that falls short of the total, it stays. Behind and in
conflict are not parts, so they are not numbers. Each is a glyph at the end of
the pill, on a tint, on every page that has a pill: a red triangle when the
page holds a pull request in conflict, then an amber up arrow when it holds one
behind its base branch. Conflict comes first, since it needs fixing by hand and
a behind one needs only Update branch. Under forced colours the tints go and
the glyphs keep the system text colour. The link's name says the same in words,
in the same order, after the numbers as drawn: "15 2 10 3, Pull requests, 15
total, 2 failing, 10 passing, 3 running", and "8 2 3 1 1 1, Branches, 8 total,
2 failing, 3 passing, 1 cancelled, 1 running, 1 without a pipeline". On a phone
the total sits on its own line before the counts, and with three-digit numbers
each count takes a line, so the busy tabs grow to about 110px. The markers are
said after the parts, with their counts: "8 2 6, Bots, 8 total, 2 failing, 6
passing, 1 in conflict, 1 behind the base branch". The header icon's tooltip
says the same without the leading numbers. The pill itself stays aria-hidden.
Issues counts open issues, without Renovate's Dependency Dashboard or what your
settings hide, and has no failed count. The server works the numbers out from
the same lists the pages show (`countsByKind` on `/api/v1/dashboard`), so a
page agrees with its icon, and a hidden pull request is in neither. The
dashboard pages set them from each snapshot. The other signed-in pages
(Branches, Insights, Settings and the rest) load them and ask again every 30
seconds while the tab is visible, so a refresh or a webhook changes them
without a reload.

A zero is never drawn: a page with nothing in it has no total, and nothing
failing means no red pill. A page with nothing to show leaves the navigation:
the Pull requests, Bots and Issues links are not in the header or the phone's
tab bar while their total is 0. Branches always shows. Releases joins it once
its count is known, with no number at zero. A count that isn't known yet is not
drawn either: until the first snapshot answers, the header holds only Branches,
Milestones, Insights and the page you are on, and the tab bar only Branches and
More, and the other links come in as their counts arrive. On a phone (760px and
below) the bar is Branches, PRs, Bots, Releases (Issues when nothing is waiting,
unless you are on Releases) and More; Bots comes and goes with its count. More
opens a sheet with an account row, Releases or Issues (whichever is off the
bar), Insights, Help, Settings and Sign out, last. Above 760px the account
button's panel lists Account, Settings, Audit log, Help and Sign out, and none
of those four pages has a button in the bar. The avatar button has an accent ring
on each of them, and the page's row is marked current. Every menu button in the
bar shows its name: below 1024px the counted ones drop their icon, and from 901px
to 1023px the menu keeps the compact spacing. On a phone the More sheet's Help
row covers Help. Every page's footer links to Help beside Disclaimer and Privacy.
On Help or one of its docs no control on the phone's bar is
current: More is deliberately not lit, and the sheet's Help row and the footer
link mark the page. The menus grow as counts arrive, and a count that reaches 0
removes its link. The page you are on keeps its own link until you leave it. A
snapshot that fails at page load leaves the counts unknown until a later read
succeeds, which the page makes within the poll interval. A failed read after
that keeps the last counts, and so does a snapshot that carries no
`countsByKind`. The links also stay out while the server's first refresh is
running, and come back when it ends. The page still opens when typed into the
address bar, and says it is empty.

Every link is a full page load, so each page starts with no counts. The last
ones the server gave are kept in the tab (`sessionStorage`) and drawn when the
next page paints, so the numbers and the links don't blank between pages. They
are a hint: the first real answer replaces them, a first refresh still running
or an answer with no counts forgets them, and so does a 401 from the session or
the dashboard read, and signing out, so a visitor with no session never sees
them. The pages that need a session draw them at once, since a 401 there sends
the visitor to sign in. The public pages (disclaimer and privacy) draw them only
once the session answers 200, so a tab whose session has expired never shows the
last visitor's numbers. A browser that blocks `sessionStorage` just starts
empty, as before. The header and the tab bar are also named for a
cross-document view transition (`@view-transition`), so a browser that supports
it draws them from the old page into the new one without a flash; with reduced
motion nothing animates.

The pages start with their list, with no row of tiles repeating those numbers.
The list's header says how many rows show: "12 pull requests"
with no filter, "1 of 12 pull requests" when a filter narrows it. The Failing
pill filters to failing pull requests, and All clears it. A page with nothing
open says so, even when its nav item is hidden.

When the filters on Insights leave no pull requests or no issues to chart while
some are open, the page says so, announces it, and offers **Clear filters**,
which empties the filters on that page and no others. On a phone the filters
sit behind a **Filters** button, with a line that says what they are set to.

The CI status and busiest repos counts on Insights are links to the list that
shows the same number, carrying the Insights filters, as in "3 failing pull
requests, show them". Bots and releases are listed on their own pages, so a
count that spans more than one of those pages stays a plain total with a link
for each underneath. A count of zero isn't a link.

On a phone the numbers sit on top of each tab's icon. An item's accessible name
says
both in words, and opens with the numbers as drawn so the name contains the text
on screen: "12 3 8 1, Branches, 12 total, 3 failing, 8 passing, 1 running" on
the header icon, "12 3 8 1 Branches, 3 failing, 8 passing, 1 running" on the
tab, which shows its numbers before its word.

The menu runs Branches, Pull requests, Releases, Bots, Issues, then the rest.

`GET /api/v1/dashboard` and its stream carry `countsByKind`, grouped by the pull
request's `kind` (`regular`, `dependency`, `release`) plus `issues`. The page
decides which badge shows which kind: Pull requests, Bots and Releases, in that
order. Each kind has a `total` and how many
have CI `running`, `failed`, `passed` and `cancelled`, or `noChecks` when it has
none, or `awaitingApproval` when its only failure is workflow runs held for
approval. Each pull request is in exactly one of those, so they add up to the
`total`. `issues` has a `total` only. Each kind also carries two facts that are
not parts of the total: `behindBase`, how many of its pull requests are behind
their base branch with something left to merge, no conflict and CI that isn't
failing, and
`inConflict`, how many are in conflict with it at any CI state. Any kind, on
every page, can hold either. A draft, a hidden pull request and, for
`behindBase`, an empty one never counts. The server works each out once with a
rule on the pull request (`navBehind` and `navConflict`), so a live CI update
moves the count without a copy of the rule, and the mocked dashboard in the
e2e specs takes the same rules from a table the Go tests generate. The pill
draws each as a marker with no number, and the link's name and tooltip say the
count. They count what each page shows when it opens. Pull requests leave out
ignored repos, drafts and hidden ones (even while Show drafts is on or the
hidden list is open). They are always present, zero when nothing is there.

The API also still sends `navCounts` and `hiddenDraftsByPage`, the same numbers
grouped by page. The web app reads neither. They stay for a page opened before a
deploy.

The Branches badge isn't in `countsByKind`. The page counts the default branches
in `mainBranches`, the same rows the Main branches page lists, so the badge
and the page's filter pills come from one count. A snapshot that carries no
`countsByKind` leaves the Branches badge as it was, like the others. Every
supported server sends them, so this is a rule for a server that doesn't, not a
case to handle. A branch with no pipeline is
counted as `none`, so a branch's states add up to the total. A repo ignored for
pull requests is left out of both.

## Rows when you switch pages

The rows work the same way. The last answer the server gave is kept in the tab
(`sessionStorage`, without the auto-merge announcements and queued requests,
which belong to the answer that carried them) and drawn on the first frame of
the next page, through the same handler an answer takes. The live control says
"last snapshot, may be out of date" beside its own "updated" time until the first
answer from the server replaces the rows in place, the way any later answer
does: no redraw of the whole list and no scroll jump. While live updates are
paused, or the stream is down and no answer comes, the note stays. A page you
haven't opened in this visit, a deep link or a reload in a new tab, starts with
the loading state as before. An answer saying the first refresh is still running
is not kept, a 401 or signing out forgets the rows, and a browser that blocks
`sessionStorage` just starts empty. An answer that lands after the sign-out is
not written back, until the session checks out again. A copy stored by another
version of the page, or one the page can't draw, is dropped and the page waits
for its first answer. A burst of stream messages is written at most every two
seconds, and the newest as the page is left.

If you changed the issue settings since the kept rows were drawn, the first
answer filters them again under the new settings, even when no row changed.

Branches and Insights draw from the dashboard read the app already holds. Moving
to either page keeps the last answer instead of dropping it: Branches lists the
rows of its `mainBranches`, and Insights its charts, in the first frame, with no
loading state. Branches then reads its own list once, and the next dashboard
answer replaces what Insights drew. An answer older than the one held, such as
a slow read that lands after a newer one, is ignored, and a failed read leaves
the rows on screen without an alert. After a failure that ended the read (a 4xx),
or with nothing held (a deep link or a reload), the page waits for its first
answer and shows the loading state as before.

## Which filter choices a page offers

The repo, author and label choices on the pull request, release, bot, and issue
pages and on Insights come from what the page can show: the items every other
filter lets through, and without the Dependency Dashboard while it is hidden. A
repo whose only issue is that one isn't offered until **Hide Dependency
Dashboard** is unchecked. Hiding it again clears a repo picked on that basis.
The Created and Updated ranges and the forge buttons on Insights follow the
same rule: a range or a button appears only when something in the results is in
it. A picked date range stays listed, and a picked forge that nothing matches
any more is cleared. On Insights, once the repo filter (and the title) leave one
forge, its pill is drawn in place of All and a forge picked at that moment is
cleared. The quick pills, the Auto-merge and the Refs controls are the
exception, and are described below. On the pull request page the repo,
author and label choices and the age choices also follow the board's own
filters (the quick pills, Auto-merge and the closing-issue choice; on the issue
page, the closing-pull-request choice), so an author with nothing in the list
on screen isn't offered and picking a choice never leaves an empty list. The
quick pills, **Auto-merge** and **Refs** stay where they are instead: every
choice is drawn, one that matches nothing with the other filters is dimmed and
says why, in its tooltip and to a screen reader, and the picked one is never
dimmed so it can be taken off. A dimmed choice can still be pressed, except a
Forge pill, which takes focus and shows the reason when it is pressed. Each
pill keeps its count, worked out from the same pool, so it moves with every
filter that changes what the pill would show. The one thing that hides a group
is configuration: there is no Forge group when only one forge is configured. A
choice that dims under keyboard focus keeps it.

Settings, Repositories offers only what would change its list. A choice in the
Forge, Ignored, Auto-update or `Rebase bots` group is offered only if picking
it would give a different, non-empty list, or it is the active one, and a group
with nothing to offer is not drawn, label and all. So Auto-update is missing
while every repo the other filters leave has it the same way. The default
(**All**, or **Hide** for Ignored) stays beside whatever is offered, so a pick
can be undone, unless a shared value takes its place (below). Each Forge,
Ignored and Setting pill but **All** carries the count of what picking it
would list against the other filters and the search, without rows kept after
a toggle. A drawn pill with a count of nothing is dimmed, unless it is
picked. Forge needs two
forges or a picked one. The search box goes while at most one repo is listed,
counting a row kept after a toggle, and it holds no text. The whole bar goes
when only one repo is tracked, unless that repo is ignored or a filter is set.
Toggling a row can add or remove a group or a bulk button above the list. The
page scrolls to make up for it, so the control you pressed stays where it was.
At the top of the page, or where the page is too short to scroll that far,
blank space is added above or below the list instead, until you change a filter
or the toggle is undone. If the control you are on goes, focus moves to another
one.

## The value every result shares

With nothing picked, a filter whose resting choice is All, Any or Anyone shows
the value every listed item has in that choice's place: a pill group hides the
resting pill and marks the shared one, and a dropdown names it in its trigger.
Exactly one value has to hold every item. Where choices overlap, as the age
ranges or "has a leak" do, two that both hold everything leave All. Nothing is
written to the saved filters, the address or the counts, so the resting choice
returns as soon as the results differ. A group with no resting choice, such as
Ignored on Settings, is left alone. On a board with two forges narrowed to one,
the Forge group is drawn to say which.

## The Label filter

The Label filter takes several labels at once and shows the pull requests or
issues that carry **any** of them, so ticking "bug" and "security" lists
everything with either. Pick one to see it by name, or two or more to see the
count ("2 labels"). The button opens a group of checkboxes, one per label on
offer, with a **Clear labels** button under it. Tab and Space tick and clear a box,
Escape closes the group and puts focus back on the button, and each change is
announced once with the number of results. A label on a row does the same as
its checkbox: click it to add it to the pick, click it again to remove it.

Each choice is drawn as the chip a row shows: the label's colour behind its
name, with the same black or white ink. The name stays text and the checkbox
still carries the ticked state, so the colour is only a way to pick by sight.
When a name has different colours in different repos on the page, its chip is
neutral rather than claim one repo's colour. That check looks only at the
items the other filters leave, the same ones the choices are drawn from, so
narrowing the list to one repo can give a name its colour back and widening it
can take the colour away. A colour that is not six hex digits is ignored, in
the filter and on the rows alike, and the chip stays neutral.

It matches any rather than all because that is the question a triage usually
asks, and because every label offered then still leads to a non-empty list.
Some trackers match all and some any, and users of both ask for the other, so
the group says which one this is.

The other filters' choices follow the labels ticked, and the label choices
follow the other filters. A ticked label that a later filter leaves nothing for
is cleared, and the others stay. On a phone each ticked label also shows as its
own chip in the row under the search, and the group sits in the Filters sheet
with 44px choices.

A label saved before the list existed is read as a list of one, so nothing
needs doing after an upgrade. A pick holds up to 20 labels and 1000
characters, and the server refuses a longer one. The browser keeps the saved
filters in one cookie of about 4 KB, and label, repo, and author each
take a share of it, so a pick is also held to 1000 characters as that cookie
writes it; labels in a script that takes several
bytes a letter run out of room sooner, and the page stops ticking more once
the room is gone. A saved pick over any of these limits is cut down to fit
when the page loads. That includes a pick saved by an earlier build, which
allowed up to 2000 characters as the cookie writes it: one over 1000 is cut to
fit. The page shows a notice naming each filter and the choices it dropped, once
when it loads, so tick the rest again.

A long title search on top of the picks can still push the cookie past its
limit when the page saves. The page then cuts the title search first, then the
last names of the largest pick one at a time, then the largest other saved
value, and stops as soon as the cookie fits. A notice names what was cut. The
notice shows only on the save that cut: after a reload the cookie is already
trimmed, so nothing is left to report. The copy kept on the server stays whole.

If the server still refuses a
save, the page says the filter was not saved and does not send it again by
itself. The pick is saved in the same field as before, the labels in
lowercase one after another. A page that doesn't offer one of the saved labels
leaves it saved and says so, as it does for any other filter.

## The repo and author filters

The repo and author filters work like the Label filter: each is a button that
opens a group of checkboxes, the pull requests and issues shown are the ones
that match **any** ticked repo and **any** ticked author, and the button names
one pick or counts several ("2 repos", "2 authors"). Each has a Clear button
under the choices. A repo is listed with its forge, under a heading per forge
when more than one forge has a repo on screen, so one name on two forges stays
two choices. Each heading is a named group for a screen reader, and a single
picked repo is named with its forge in the button and the chip ("acme/web
(Forgejo)").

An author is listed the way a repo is: one login on two forges is two people,
so it is two choices, each under its forge's heading when several forges
show, and a pick matches only that forge's pull requests and issues. A
single picked author is named with its forge in the button, as a repo is. An
author matches on the whole login, in any case. The filter used to match
any login that contained the saved text, so a saved `ann` also showed
`annabel`; it no longer does, and the list offers whole logins to tick. A
partial login saved by hand, such as `ren` for `renovate[bot]`, is not on offer
either, so it is set aside and named under the filter bar with a Clear button,
and it is dropped for good once you change the author control.

Each repo shows its own logo and each author their avatar beside the name, in
the choices and on the chips below the search on a phone. When there is no
image, or it does not load, the first letter of the name stands in. The images
are decoration for sighted readers; the name beside them is what a screen
reader speaks. An avatar or logo is shown only over HTTPS, and this server
fetches it.

The choices narrow each other as the Label filter's do, so ticking a repo
drops an author who has nothing in it. Pick the control you care most about
last, or tick the other one again afterwards. A value saved before the list
existed is read as a list of one. A pick holds up to 20 values, and the server
refuses a longer one. A page that does not offer a saved repo or author leaves
it saved and says so. The Insights page shows the same two controls.

A pick filter that offers only one value, with nothing picked, can't narrow the
list, so it leaves the bar. That goes for the repo, author, and label filters
alike. It comes back as soon as a second value turns up, and it stays while it
holds a pick, even a pick that is the only option, so you can still clear it.
If it was in focus when it went, focus moves to the control before it. The
created and updated ranges already offer only the choices that exist and
always keep their "any" choice, so they stay. The forge buttons follow the
rule above.

A live update redraws an open panel's choices without moving you: keyboard
focus stays on the checkbox you are on, even when the update adds a second forge
and the repos regroup under their headings. If that choice is gone, focus moves
to the panel's button, the panel stays open and a screen reader hears that the
choice is no longer offered.

## Remembered filters

Filters are remembered per account, in a cookie and in a copy on the server,
so they follow you to another browser. The repo, author, label, created
and updated choices each page offers come from its own list. When
you open a page that doesn't offer a saved choice (an author who wrote no
pull request, on the pull requests page), that page shows its list without
it and leaves the saved choice alone, so it is still set when you go back to
the page that does. The page says so under the filter bar (`Saved author
"x" is not on this page.`) with a Clear button, and Clear filters is on and
ends the saved choice too. Changing that control on the page ends it as well.
An author saved by an old release as a bare login (`ann`, with no forge) is
no longer converted: it is ignored, so the filter shows no author, and the next
save leaves it out. Forge-qualified authors (`github:ann`) saved beside it stay.
Text typed in the title search or the hide-titles pattern is sent to the
server half a second after the last key, and at once when you leave the page
or switch tab, so a value typed just before leaving is kept. The title search
stops at 200 characters to keep it small in the cookie. A title in a script
that takes several bytes a letter still counts for more there, and with three
full picks it can pass the cookie's room.
Each save carries a revision number in both the cookie and the server copy. When
a page loads, the server copy is applied unless the cookie holds a newer
revision, so a value typed just before a reload is not replaced by an older
copy whose save was slow or lost. The page then sends the cookie's state to the
server. A copy with no revision, or the same one, wins as before.
What is deliberately not remembered: the page you were on and the page size,
the open Filters sheet on a phone, held updates, open menus and pop-ups, the
hidden pull requests panel, and the expanded rows on Branches. The Branches
status, forge, advisories and search follow you to another browser the same
way.

## Filters in the address

A link to Pull requests, Issues, Releases or Bots can set that page's filters,
as in `/pull-requests.html?ci=failing&repo=github:acme/api`, which is what the
counts on Insights do. The page then shows those filters alone: your saved
ones are left out for this visit, and nothing is written over them. Group by
and sort stay as you saved them, and so does Show drafts unless the address
names `drafts`. Changing a filter on the page saves that one filter. The Clear
filters button ends your saved ones, as it always does. The filters stay in
the address, so a reload applies them again. They're also kept while the page
has no rows, such as during the server's first refresh, or only the rows kept
from the last page, so they apply once the server's rows land.

| Name                 | Values                                                                |
| -------------------- | --------------------------------------------------------------------- |
| `forge`              | `github` or `forgejo`                                                 |
| `repo`               | the forge and repository, as in `github:acme/api`                     |
| `author`             | the forge and login, as in `github:ann`                               |
| `label`              | a label's name                                                        |
| `milestone`          | `t:` and the milestone's title, or `none`                             |
| `title`              | the text to search titles for                                         |
| `created`, `updated` | `60`, `1440`, `10080` or `43200` (minutes)                            |
| `ci`                 | `failing`, `running`, `queued`, `passing`, `cancelled` or `no-checks` |
| `merge`              | `conflicting`, `out-of-date` or `behind-base`                         |
| `review`             | `ready`, `needs-review` or `review-requested`                         |
| `auto-merge`         | `on` or `off`                                                         |
| `refs`               | `yes` or `no`                                                         |

`repo`, `author`, `label` and `milestone` can be given more than once. A name
or value that isn't listed here is ignored, and so is a repository, author,
label or milestone the page doesn't offer.

Two more names cover what an Insights count leaves out. `drafts=yes` or
`drafts=no` sets Show drafts, and `dependency-dashboard=show` or
`dependency-dashboard=hide` sets Hide Dependency Dashboard on Issues.

## Filters on a phone

Below 760px wide the filter bar folds down so the first screen shows pull
requests. Closed, it is one search row (the title filter and a **Filters**
button) and the active filters as chips. The pill groups (Forge, CI, Merge,
Review) are in the sheet. The button's count, as in "Filters (2)", is how many
filters are on: each pill group, repo, author, each label, created, updated, and
Show drafts. Each active filter also shows as a chip you
can tap to remove without opening anything.

**Filters** opens a bottom sheet with the rest of the controls: the pill
groups, Show drafts, repo, author, label, created, and updated, with the repo,
author and label dropdowns each named above it. Sort and group aren't in the
sheet: they're in the list's header.
Filters apply as you change them, and the sheet's **Show N results** button,
which closes it, says what you would see, so a refresh can't change something
you are editing. A screen reader announces the count as it changes.
**Clear filters** resets everything and leaves the sheet open on the full
list; it is off while no filter is on. Escape, the close button, or a tap outside
closes the sheet and returns focus to the Filters button. On wider screens
nothing changes except that the title filter now sits first in the bar.
