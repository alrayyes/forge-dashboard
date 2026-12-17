# Pull request actions

For what each block means, in plain words, see
[How Merge is held back](how-merge-is-held-back.md).

## Where the actions come from

Which actions a row offers, and why a blocked one is blocked, come from the
server: each pull request in `GET /api/v1/dashboard` carries a list named
`allowedActions`, and the page renders what is listed without any rules of its
own. Only
live state is the page's: a rate-limited or unreachable forge, a missing token,
an action already in flight.

The bot actions are named `bot_rebase`, `bot_recreate` and `cancel_bot_rebase`,
whichever bot opened the pull request. Only Dependabot has a recreate, and it
is listed beside its rebase, so that entry tells a client which bot it is.

## Merging a known commit

An API client can pin a merge to the commit it looked at, by sending the pull
request's `headSha` as `expectedHeadSha` to `POST /api/v1/pull-requests/merge`.
If someone pushed since, nothing is merged and the answer is 409 with the code
`head_moved`. Without the field, whatever is at the head gets merged. The
dashboard's own auto-merge for Forgejo always pins the commit whose checks it
read, and tries again later if a push beats it.

The page's Merge button sends the head the row showed when you pressed it. If the
branch has moved since, the failure line says so, nothing is merged and the page
refreshes the board, so you can look and merge again.

## The Merge confirm step

The first press on Merge arms a confirm step. Its button says what the second
press will do, by the repository's method: `Create merge commit`, `Squash and
merge`, `Rebase and merge`, or on Forgejo also `Rebase, then merge commit` and
`Fast-forward merge`. Its accessible name adds the pull request's number. Where
the merge deletes the head branch, the step says `Deletes the branch`. Where the
method isn't known the button reads `Confirm merge?`. Escape, a click elsewhere,
`Cancel` and eight seconds without a press all cancel it, and a screen reader
hears "Merge confirmation cancelled" when the time runs out. Arming the step is
announced too, naming the button to press as it reads, such as "Press Squash and
merge or Cancel". Where the method isn't known it says "Press Confirm or Cancel".

The armed step says how to back out: `Esc or click away to cancel` with a mouse
(`(hover: hover) and (pointer: fine)`), and `Tap elsewhere to cancel` otherwise.
The other keyboard hints, `Esc closes this.` in the bulk action pop-ups and the
`/` in the search box, show only with a mouse too.

Both facts come with each pull request as `mergeMethod` and
`mergeDeletesBranch`. On GitHub the method is the first the repository allows of
merge commit, squash and rebase, passing over a merge commit where the base
branch requires linear history. That rule is re-read at most hourly, or at once
on a branch rule webhook, so a change to it can reach the button after it
reaches the merge. The branch goes where "automatically delete head branches" is
on, unless it is a fork's, the default branch or protected from deletion. On
Forgejo the method is the repository's default merge style, and this app's merge
keeps the branch unless it is asked to delete it.

## The primary action

One entry in `allowedActions` can carry `primary: true`, the action the row and
the phone card draw as the main button. The server picks it, so no client does.
Merge is primary when it is offered and not blocked, unless CI is failing. An
empty pull request has Close. Failing checks make Rerun failed primary when
nothing below applies: it isn't, for a conflict a person has to fix, a draft, a
stacked pull request or a hold for workflow approval, which a rerun can't
release. When being behind the base branch is what holds
Merge back, Update branch is primary, or the Renovate or Dependabot rebase for a
bot pull request. A behind bot pull request has its rebase as primary whatever
else holds Merge back (checks running or failing, auto-merge armed), so a stale
bot branch can be fixed from the row. An armed row draws it too, outlined, beside
its switch (below). A conflict,
a draft, or a stacked pull request never qualifies, and neither does one whose
checks are held for workflow approval, which a rebase can't release. Update
branch is offered while checks run
too, but never as the primary action, since the reason Merge is waiting is the status
then. Like it, the rebase is
offered while checks run: it does restart them, but only when someone clicks
it, and a stuck bot pull request is the case it is for. A rebase that is
already requested is not listed at all, so it is not primary: Renovate's lists
the cancel instead, and Dependabot's lists nothing, since it has no command to
withdraw a request. A behind bot pull request also lists Update branch, on
GitHub and on Forgejo, beside the rebase: it asks the forge to update the branch
at once and sends the bot no command, so a stale bot branch catches up without
waiting for the bot. It is never the primary action of a bot pull request, which
keeps the rebase, and a conflict, a draft or a pull request that isn't behind
get it exactly as any other pull request does. Update all keeps its meaning for
bot pull requests. Every other state has no primary action: a waiting,
conflicting, draft or stacked pull request, or one the forge blocks, leaves its
reason to `status`. A
blocked action is never primary, and at most one entry is.

A row with auto-merge armed has the `Auto-merge` switch, turned on, in its action
column, whatever the server marks primary. The one other button is the cure on a
pull request behind its base: `Update branch`, or the Renovate or Dependabot
rebase for a bot's (below). Merge, Recreate and Close stay in the pop-up's
footer. Where an armed row has a
chip, on a phone it and
the switch share one line under the pills, with no divider, so the chip adds no
line for the button. Where the card can't give the chip 9rem beside the switch,
as at 320px, or at large text, the chip takes the whole line and the switch the
next one. At some sizes in between (390px at 125% text, 430px at 125% to 150%,
600px at 125% to 200%) the chip stays on the CI pill's line and only the switch
moves down. The switch is the full width whenever it has a line to itself. A
stopped auto-merge draws no wait chip there, and its switch takes the line after
the divider.

## What a row draws

The row draws one button: the primary action, or, while Merge is locked, the
greyed Merge with its reason. A pull request with neither draws none, so a
draft, one waiting on CI and one with nothing to act on
show their status and nothing to click, except a behind bot pull request, which
shows its rebase (or, once a Renovate rebase is requested, its cancel). A behind
bot pull request that is ready to merge keeps Merge as its main button and draws
its rebase beside it, or the cancel while a Renovate rebase is requested. A
behind person's pull request whose row button is Merge, or none (ready to merge,
failing checks), also draws the Update branch the server lists in the row bar,
beside the main button. On a phone the two share one line, and shrink a little
at 320px before they would wrap. A locked Merge that prints its own reason takes
the full line, so Update branch sits under it. From 1191px of list width the
note, like the pills, starts at the left of its slot, and the Close-locked cue
starts at the CI pill; a narrower list right-aligns them with the button, and a
phone card left-aligns them. A confirmed conflict (the forge says conflicting
and, on Forgejo, a refusal named it) draws its warning and one button: no locked
Merge, no locked Update branch and no Behind chip, since none of them unlocks
anything the warning doesn't name. The button is a link, `Resolve ↗`, in the
right-hand slot. It opens the pull request's page in a new tab, where the
forge's own tools resolve a conflict, and is the row's one solid. Its name is
`Resolve on <forge>`, so the visible word fits the slot with any forge. A bot's
pull request keeps the warning alone. A behind bot pull request whose rebase was
just requested shows its waiting chip and no Behind chip, since the request
already does what it asks for. When the request times out ("No reply from
Dependabot yet") the chip comes back.
An unconfirmed Forgejo conflict keeps its live Update branch, because updating
is how it gets confirmed (a refusal that names the conflict confirms it, even on
a row still checking), and its "Conflict not confirmed" pill stands alone: a bot
row draws no Behind chip beside it either. The pop-up's footer still lists
Merge and Update branch locked, each with its reason, except Merge while CI is
failing. A conflict row still keeps a Close, the cancel of a pending Renovate
rebase and a Merge already confirming or running. A pull request that is behind
the base branch is a case where a locked Merge is not the row's button: the row
draws no Merge of its own. A behind row says so with one chip beside the CI
pill, "Behind main" (the base branch's name, or "Behind base" when the server
sent none), and no boxed note under the title. The chip's longer words, "Bring
it up to date to unlock Merge", are text a screen reader reads, not a hover. A
conflict outranks it, and so does the forge not having answered yet; it
outranks a wait for CI and an armed auto-merge. Update branch is in the action
column, drawn the same way whether the row is plain or armed. A row has one solid
accent button, the action that finishes the job: Merge when it is offered,
otherwise a bot's rebase as the row's main button. A bot's rebase, with
Dependabot's chevron, is outlined while a live Merge sits beside it, so a
behind bot pull request that can merge has Merge as its one solid. Update
branch is solid when it is the row's only finishing action, and outlined when
one of those sits beside it. An outlined button keeps its size and slot. A
greyed button is not solid, and a Retry is. The confirm step of Dependabot's
Recreate is the warning tint, not a solid.
A row's buttons sit in two slots. The solid one is last in the bar and takes the
right-hand slot: Merge comes after the Update branch or rebase beside it, in
the markup and so in Tab order, and on a list wide enough for the one-line row
it has the same width and x on every row. What sits beside it is on its left.
Between a phone and that one-line row, where the rows stack, a lone control holds
the same slot width, so right edges match on every row and left edges match for
lone controls; a pair shares the width and is not aligned on the left.
On a phone the main button is as wide as its label, not the full line, and ends
at the card's right edge; the switch or the outlined button beside it shares
its line. A greyed Merge that shows its reason on the row takes the right-hand
slot too: the button and its note share one left edge, and the pair ends at the
bar's right edge.
A bot's rebase sits inside the note on top of it, and the greyed Merge is in
the pop-up. A behind bot pull request whose Merge is held back by
something else too (checks running, say) draws its rebase on the row. Every
other action is in the pop-up's footer, one click away, and there is no "More
actions" menu.

Beside the `Auto-merge` switch a row draws the `Auto-update` switch, to its
right on the same line, whenever the pull request has an automatic update
setting and nothing is behind to update by hand. It is the pop-up's "Update this
branch automatically", the same setting: a press is saved at once, for this pull
request only. Its name never changes and its state is `aria-checked`, so a row
that draws the switch has no "Auto-update on" chip beside it; a row that
doesn't, a ready one, keeps the chip for a choice of its own. Where it can't
apply it is `aria-disabled`, still in the tab order, and its tooltip says why. A
row that is behind has Update branch in its place, a confirmed conflict has its
Resolve link alone, and a row with no `Auto-merge` switch, a ready one for
instance, has no `Auto-update` either. The pop-up keeps the note about what the
setting follows and the reset to the repository's setting.

## Why Merge is blocked

When runs wait for someone to approve them, that is the reason Merge gives,
ahead of being behind the base branch, whatever the merge state the forge
reports (blocked, or not yet known) and for any author. A single held run is
enough, even when a missing review also blocks Merge, since the approval is the
one step that is sure to be needed. Checks that are still running are a plain
wait and keep their own reason. For a behind pull request in that state, Update
branch, the Renovate and Dependabot rebases and Dependabot's Recreate are listed
but blocked with the approval reason, because a new head would be held again.
Each says to approve the runs first, then it can run. None is primary, so the
status shows the approval with no `action`, and the blocked Update branch and
rebases show locked on the row with that reason, Recreate in its menu. A
stacked, draft or empty pull request keeps what it had, and so does one that is
not behind. A conflicting pull request is never in this state, so its rebase
stays. Once the runs are approved, the pull request is an ordinary behind one
and Update branch is primary again.

## The status line

Each pull request also carries `status`: the one reason it is waiting on
something or can't be merged (a check still running, a conflict, a draft, a
parent it is stacked on), with the same `code`, `message` and `next` as a
blocked action. `next` is left out where
[How Merge is held back](how-merge-is-held-back.md) already explains the
mechanics, so a row shows the headline alone. It is null when nothing holds the
pull request back. An empty
pull request, whose branch is already on the target, offers `close` and no
`merge` or `auto_merge`, since nothing can unlock Merge; its `status` says there
is nothing to merge.

While the forge hasn't said yet whether a pull request merges, its `status` and
the blocked entry on `merge` carry the code `status_unknown` ("Merge status not
known yet"). It passes by itself, so a client can show it as a wait. A draft keeps
`not_mergeable`, since a person has to act on it.

The row shows `status` in one place: a block with an icon and words ahead of its
actions, and a locked Merge is described by it, so the reason is read without
hovering. A pull request with no status has no block.

A wait on CI running is said once, by the CI pill (Running or Queued). The row
draws no "Waiting for CI" chip or text, and the `Auto-merge` switch is its only
button. A wait the pill doesn't show, Forgejo checking for conflicts, a merge
status the forge hasn't reported yet or CI results being refreshed, is said once
as a one-line chip: "Checking for conflicts", say. The chip reports status only.
Where the server offers auto-merge (it does while CI runs), the `Auto-merge`
switch is the row's action, in the column Merge sits in. It is a switch with one
name, off or on (`aria-checked`): the thumb moves right and the track fills when
it is on, and turning it off cancels. Focus stays on the same switch when you
turn it on or off. While the row's own merge is under way (Merging) the switch
is inert: it is dimmed, `aria-disabled`, still in the tab order, a press sends
nothing, and its description says the merge is under way. It works again when
the row leaves Merging, with no reload. If the server refuses a change because a
merge of that pull request is under way (a merge the row didn't start), the row
shows the server's line, "Try again once that finishes", and the switch stays
usable instead of locking. The pop-up draws the same switch in its header, in
place of the "Auto-merge on" chip, with who holds a merge this app runs beside
it. Where auto-merge can't be turned on it is unavailable there and the reason
is printed beside it. While the request is out the switch itself says so
(below), with no chip beside it. An armed wait draws no chip: the switch shows
it is on, and what the pull request waits for is the switch's tooltip, which is
its accessible description, and the pop-up. A chip stays for what the switch
can't show: `Merging` (a merge under way). A stopped one is the `Stopped` chip
in the merge-state slot, below. There is no locked Merge and no dashed
placeholder. Where an armed pull request is behind and Update branch or a bot's
rebase is listed, the row draws that button, outlined, right of the switch,
whatever auto-merge waits for, and beside a `Merging` chip or the `Stopped` chip
too. A blocked one is locked with its reason. Dependabot's is the rebase alone,
with no Recreate menu. A stopped row (a refused merge, not an empty pull
request, which keeps its Close) also draws `Open ↗`, a link to the pull request
on the forge, in the right-hand slot after the switch: it is the row's one
solid, named `Open on <forge>`, and an Update branch beside it is outlined.
Where a live Merge or a bot's main rebase is on the row (a merge the forge
never ran offers Merge again), that button keeps the fill and Open is left
out. A
confirmed conflict (its warning and its Resolve link stand alone) and an action
already queued are the exceptions. The longer explanation of a chip is its
tooltip, which opens on hover and on keyboard focus and is the chip's
accessible description, so a keyboard, a touch screen and a screen reader all
get it. A waiting row whose chip is its only extra, with no
button and no merge-state or comment pill, is no taller than a normal one. On a
list 1191px wide or more, a row with a button or such a pill beside the chip
puts the chip on a line of its own, because every row shares the same columns.
The row grows by that line, once, when the chip arrives. An armed row with a
chip is the exception: its chip stays on the CI pill's line, beside the switch,
wherever it fits there without lying over a pill, which the page measures in the
browser. Where it doesn't fit, the chip and the switch make a second line, and
the row is taller than one with Merge (about 28px more at 1280px). At the
default text size, from 1280px of window width, that happens beside a comment
pill. The Pull requests, Releases and Bots pages share the row, so they share
the chip. When the forge allows the merge, Merge takes the slot back, and a
screen reader hears "Merge is available." only if focus is in that row. The
pop-up's footer has no chip, so it keeps the words as a line of text. Reasons a
person can act on keep their locked Merge and printed words. The tooltip only
names `Auto-merge` when the row has the switch; a row where the server doesn't
offer it, or the forge is rate limited, says only that Merge unlocks by itself.
A queued action (Update branch waiting for a rate limit to reset) keeps its own
chip and Cancel in place of the waiting chip. On an armed row that chip has no
Cancel of its own: it is in the pop-up. A merge status the forge hasn't reported
reads "Status unknown", with the code `status_unknown` behind it. If the forge
still says unknown after two minutes on this page, the chip changes to "Still
waiting", "Over 2 min", as soon as the two minutes have passed, and its tooltip
says to open the pull request on the forge, since a forge that never reports (a
pull request with no checks, say) shouldn't look as if it is about to. The count
starts again if the forge reports a status or the pull request leaves this
page's list. The `Auto-merge` switch stays on the row throughout. A draft keeps
its locked Merge. The words follow the CI pill: while the pill reads the live
jobs and says they have finished, an unarmed row, which drew no chip while CI
ran, gains one that says "Waiting for the forge", with "Updating from the latest
CI results" in its tooltip, and the Merge button stays away until the next
refresh. If the row still waits after one refresh, the forge is counting a check
the jobs don't show, such as a status from an external CI. On Forgejo the
pipeline list shows those statuses beside the jobs, so the pill waits with them.
The server also sends `pendingChecks`, the names of the checks it waits on that
no job shows: a pending status no job stands behind, and a check the branch rule
requires that nothing has reported (on Forgejo that counts as waiting, so the
row stays pending; on GitHub the name comes from the same lookup that keeps it
pending). The tooltip names them, "The forge is waiting on deploy/gate, a check
the pipeline doesn't list", and the locked Merge in the pop-up says the same.
With no name, which is the case when Forgejo's branch rules can't be read
without admin on the repository, the tooltip points at the pull request on the
forge instead. An armed row follows the pill the same way, whatever its status
says, when the last refresh read CI as pending: it draws no chip, and the
refresh words are on the switch and in the pop-up.

## Debugging a stuck row

To find out why a row is stuck, set `LOG_LEVEL=debug`. The server then logs one
`merge status held` line when a pull request enters Status unknown, Checking
for conflicts or Waiting for CI, again when the forge's raw values change, once
when the state passes two minutes and when it ends. Each line carries the
forge, repository, number, head commit, the forge's own mergeability and
merge-state words, and how long the state has held. The count starts when the
server first sees the state, so a restart begins it again, and the two-minute
line comes with the next refresh or webhook update, not on a timer. The same
facts are on `GET /api/v1/pull-requests/merge-state` and the
`get_pull_request_merge_state` MCP tool, so an agent can read them without log
access.

## Behind the base branch

When the status is "Behind the base branch", it also carries `action`: the
action that clears it (Update branch or the Dependabot or Renovate rebase). It
is the same action the server marks `primary`. The page draws that button inside
the row's status block and leaves out the row's own copy, so the warning and its
cure are one control. An armed row draws the words without the button. The
pop-up's footer still lists every action. A conflict, a check still running and
a draft have no `action`, and neither does a Renovate pull request whose rebase
is already waiting, which shows the cancel in the row (on an armed row, only in
the pop-up). Once Renovate has taken the request and is rebasing, the cancel
goes too: clearing the box then withdraws nothing, so the row keeps only the
waiting chip.

## Status block layout

On a list from 761px to 1190px wide the status block takes only the height of
its words and the fix button's 30px target, with 4px of padding above and
below. The phone card and the one-line row keep their own spacing.

## Actions in the pop-up

The details pop-up (see Pull request pages) draws the same actions in its
footer, built by the same code as the row's buttons so the two cannot disagree.
The order in the footer is the primary action first, then the others, then Close
pull request last, in a "Close without merging" section of its own below them,
under a divider and held to the left, so it isn't in the corner where you'd look
for a pop-up's Close. It stays there when it is the primary action. An issue's
pop-up has no such section: closing an issue is easy to undo. The status block
under the pop-up's header is the same `status` message the row shows, and a
locked Merge in the footer is described by it. Their ids carry a `dlg-` prefix,
so the row and the pop-up never repeat one. One more difference: a stopped
auto-merge has no text line of its own any more (it is the `Stopped` chip
below), so a phone card draws the status block like a wide row does. The pop-up
keeps its own.

## Stacked pull requests

A pull request stacked on another open one shows a chip with only its place, such
as `Stack 2 of 3`. The dependency is said once, in the note on the child, which
names the pull request it is stacked on. Two stacks listed one after the other
are set apart by a gap and a rule, and each list is named by its size and its
bottom pull request. The members sit together in position order, at the slot of
the first one in the list, as a plain nested list with a thin rule beside each row.
A filter that matches any member keeps the whole stack and dims the rest. A
child says it targets its parent's branch, not main, so auto-merge isn't
offered, and its Merge shows the server's reason. Tapping the chip lists the
stack. Above a phone the chip, the note and the reason a
stacked pull request can't merge sit in one band under the row: the chip and
note on the left, the reason beside them, each at least 28 characters wide, so
the row grows by about one chip line and two lines of text. When the band is
too narrow for both, the reason wraps under the chip block. On a phone they stay
under the title, the chip is short, and the title is what gets cut. The server
works out stacks from the branches (`stack`, `stackedOn` and `stackChildren` on
each pull request).

`stack` also says what the stack is as a whole, and says it the same on every
member. `id`, `members` (the open pull requests, bottom to top) and `state` (the
worst CI state among them) are always there, since a stack that exists always
has them. `checks` (their counts added up) is optional: it is left out while
any member's counts aren't reliable yet, a recheck included. `total` and
`merged` are optional too and count the pull requests that merged out of the
stack while a child stayed open. The server
keeps that in memory only, from merges it saw, so after a restart, or when
nothing is known to have merged, both are absent and a client says how many are
open. Neither is ever sent alone.

## Check counts that are incomplete

On Forgejo, while a run that is still going has jobs the counts leave out (it
has none yet, or no status points at it), the server sets `checksIncomplete` on
the pull request. The CI pill on the row, the pop-up header and the Bots page
then shows its state word with no count and no fill, on a phone too, so a total
that is still growing is never shown, and its accessible name says the list
isn't complete yet. The pills on an issue row, and in the
Related band, carry the field too. GitHub's rollup says nothing about checks
still to be created, so it is always false there.

The check total is not always right. It can be zero or too small when the
server couldn't read the whole list: on Forgejo when a page of statuses fails
or there are more pages than the server walks (a job with no status yet is
still counted, so the result can be a small partial count), on
GitHub when the rollup is of an earlier commit than the head (a push still
being processed), and on the unauthenticated fallback, which has no counts. It
can also grow while a run goes, on both forges, as checks that didn't exist yet
appear. Only Forgejo flags it, with `checksIncomplete`; GitHub's is always
false. So the UI shows a count, such as "12 of 44 checks done", and never a
percentage or a progress bar.

## Runs held for approval

A pull request whose workflow runs are held until someone approves them (the
server's `runAwaitingApproval` is `waiting`) doesn't read "Failed". The CI pill
says "Waiting for workflow approval" and still opens the pipeline panel. An "Approve
on GitHub" link beside it opens the pull request's checks page in a new tab,
where GitHub's own button approves the runs. The dashboard doesn't approve
anything itself. The locked Merge button says the runs are waiting for approval.
Where the server can't tell (`unknown`), the row says neither that the runs wait
nor that they were approved. The page reads the answer, never the forge's name.
The pipeline panel lists each held workflow as "Waiting for approval", with an
"Approve on {forge}" link (the forge's name) to that run's page, once per
workflow even when a rerun left several held runs. Where a required check
never reported, the held workflow is what holds the merge back, so it sits with
the required checks and says "Blocking". The Failing pill and the
Failed number in the menu pill follow one answer from the server, `failingCi`,
which leaves these pull requests out when held runs are the only failure:
nothing failed, someone has to approve.

## Checks waiting for a runner

A pull request whose checks all wait for a runner, with none running and none
run yet (skipped ones aside), carries
`queuedOnly: true` beside `ci`, which still says `pending`. A default branch
carries the same fact beside its `status`, which still says `running`. It is
false when any check runs, when a run is held for approval, and when the forge
doesn't say which waiting checks are queued. It comes from the counts the
server already holds, so it costs no forge request.

## Runs that fail to start

On GitHub, a workflow run that ends in `startup_failure` creates no jobs, so
GitHub lists no check for it. The pipeline panel lists it anyway as a failed
row named for the workflow, with the line "The workflow didn't start, so it ran
no jobs." and a link to the run, and the row's Failed number counts it. A run
counts only while it is the newest run of its workflow on the head commit, so a
rerun that started clears it. A required check that nothing on the head
reported is listed as "Not reported" with "Required check {name} hasn't
reported." The panel and the pull request row share one workflow-runs read per
head commit, kept for a minute, or until a webhook says the commit's runs
changed. A `failure` or `cancelled` run with no jobs is not listed, since telling
it from a normal one takes a request per run.

A "Not reported" row blocks the merge but doesn't count as failed. When it is
the only problem, the dialog has no failed check, so it offers no Copy log or
Rerun failed checks, and the Failed number stays at zero. The same goes for a
default branch: when the newest commit has no check run because a workflow
ended in `startup_failure`, the Main branches row reads Failed and names the
workflow and links the run, rather than showing the result of an earlier commit.

The workflow-runs read takes the newest 100 runs of a head commit. A held or
`startup_failure` run further back goes unseen.

A job that really failed beside a held run still counts as failed. With
auto-merge armed, the status line says it is waiting for workflow approval, not
that a check failed.

## Links in the pipeline panel

Every link in the pipeline panel that leaves the dashboard opens a new tab and
ends in an external-link icon. Every job row, whatever its status, opens its
page from the same trailing icon button, after the Copy button when there is
one. Its tooltip and accessible name carry the words: "Open job on GitHub" (or
Forgejo) for a job with output, "Watch on GitHub" for a running one, "Open on
GitHub" for a queued one, "Approve on GitHub" for a held one and "Open check
page" for a check from an external status. The footer holds one outlined
button, "Open run on GitHub", pinned under a divider so it stays on screen
however long the list is; it opens the run page. When the checks belong to
several runs (more than one workflow, or a re-run), one link can't open them
all, so the button picks one and says which it opens: "Open latest failed run
on GitHub" for the newest run with a failed check (even when a newer run
passed); with nothing failed, `Open latest running run on GitHub` for the
newest run with a running check; then "Open latest waiting run on GitHub" for
the newest run with a queued check or one waiting for approval; otherwise
"Open latest run on GitHub" for the newest run. The choice follows the checks
as they change. A branch's panel on Main branches follows the same rule. While
its checks name one run or none, its button is "Open run on GitHub" and opens
the address the server gives the branch. A failed branch also keeps that button
and address while its checks show nothing failed in any run, because the panel
may not list the failure. Otherwise, when a listed check failed that belongs to
no run (a commit status, another service's check) and no run has a failed
check, the button is "Open failed check page" and opens that check's page. It
reads the same where a failed branch's address is a listed failed status's own
page. A held workflow reads "Approve on" followed by the forge's name.

## The tiers of a row

A pull request row draws what it shows as three tiers. A **state**
(`Running`) and the **outcome** it leads to (`Failed` or `Passed`) share one
CI slot: one pill of a fixed size with a glyph and a word, so a finished run
turns into its result in the same place and the row doesn't move. The glyphs
are the ones in the pipeline panel, and `Failed` is the heaviest weight. The
running glyph spins, and holds still under reduced motion. An **attribute** is
something set on the pull request that holds until someone changes it:
`Auto-merge` on, `Draft`, `Bot` (a Dependabot or Renovate pull request),
`Out of date` and the automatic branch update. The Bots page leaves `Bot` out
of its rows, since every row there is a bot's; the details pop-up still shows
it. An armed row has no `Auto-merge` chip either: its switch, turned on, already
says it is armed, and a second chip under the title would make the row taller
than a normal one. The pop-up keeps the chip.
Attributes are quiet outlined chips with a small icon and no fill or motion,
in a cluster under the title, with the labels, never inside the CI slot.
`Out of date` is the one exception, and only in the details pop-up: a row
says the same thing with the merge-state chip beside the CI pill ("Behind
main"), so it draws no `Out of date` chip. The chip is left off while a bot
rebase or an Update branch is requested or queued for the rate-limit reset (the
waiting chip says the fix is under way) and beside a confirmed conflict. The
pop-up's header draws the same "Behind main" chip beside the CI pill, in place of
the `Out of date` chip and the "Behind the base branch" block. While the chip is
left off the pop-up keeps the block, and a confirmed conflict outranks both.
An Update branch locked by that conflict is described by the conflict's words
rather than printing its reason again. The Out of date quick filter and the
badge read one answer the server sends on each pull request, `outOfDate`, so the
page holds no copy of the rule. The Update all count still reads `behind`. The Out
of date pill is drawn in the warning colour on a tinted fill with a larger icon
and heavier text, so a stale pull request stands out. It is readable in both
themes
(4.5:1 for the words, 3:1 for the outline).

## The behind-the-base chip

Next to Out of date in the Merge group, the Bots page draws a chip that reads
`N behind the base branch` (the count first). It lists only the green bot pull
requests that are behind with something left to merge. The server owns that
rule and sends it on each pull request as `greenBehindBase`, so the page holds
no copy of it. The menu's `behindBase` count is a wider rule (any kind, CI not
failing), sent as `navBehind`. Drafts and hidden pull requests are left out of
both, even while Show drafts or Show hidden lists them. Out of date stays wider
and lists them at any CI state.

The chip and Out of date are one choice, like the other pills in a group:
pressing one lets go of the other. Pressing the chip again clears it, it turns
amber while pressed. When no pull request qualifies it reads 0 and is disabled,
like any other pill.

## Blocked and conflict chips

Blocked stays a merge pill, since it says what the merge needs. A confirmed
conflict on a row is the red "Conflict" chip beside the CI pill and no boxed
note: the server's words ("Merge conflict", and what to do) stay on the page as
hidden text that a locked button is described by, and the file names of a refused
merge stay as a line of text. The pop-up still draws its "Merge conflict" status
block and no chip.
Forgejo has one `mergeable` flag. It is false for a conflict and also while the
forge rechecks after a base push, so a Forgejo pull request that is false with a
moved base says "Checking for conflicts" (`mergeStatus: checking`) for about 90
seconds, two refresh intervals. The row prints no "Checking for conflicts" pill
beside it: the waiting chip says it once, and on an armed row the switch and the
pop-up do. A Forgejo row is Conflicting in one of two ways. If a merge or update
of it was refused with a conflict (HTTP 409 naming one), the row says "Merge
conflict" at once, even inside the window, and names the files git reported ("In
a.txt, docs/b.md"). If the flag is still false for the same head and base after
the window and no refusal named a conflict, the row says "Conflict not
confirmed", since the flag is false for a stuck check too. The reason is real
text beside the pill, with no tap to open it and no hover hint, and Update
branch stays available on it when the row offers one (a behind pull request),
because a refused update is how it gets confirmed. The words are said once: the
pill carries them, the row's status block stays out, and the locked Merge is
described by the printed reason. The reason names only what the row can do: "Use
Update branch to find out" when the row has the button, otherwise "Wait for the
forge to finish checking, or open the pull request on the forge". While the
forge's budget is spent the row draws no controls, so the reason says what holds
them. While the forge is unreachable the printed reason stops at what is known:
the row is marked **Earlier data** and the sentence about that is said once
above the list. The API's blocked reason for Merge follows the same rule: it
names Update branch only when the pull request lists it. None of this depends on
the forge: the words come from the one rule below. Either way the status is
`conflicting` for the Conflicting filter, and the server sends
`conflictConfirmed` and `conflictFiles` for the page to word it. The remembered
refusal is kept in memory by repo, number, head and base, so a new head or a
base push drops it, and so does a restart. GitHub reports conflicts itself and
is unchanged. On a list 1191px wide or more (74.5rem, so a large root font size
turns it off) a pull request row is one vertically centred line, and the whole
list is one grid. The author, the dates, the CI pill, the merge-state and
comment pills and the action each start at the same x on every row, stacked and
grouped rows included, and a live update to one row leaves the others where they
are. The Releases and Bots pages draw the same list, so their columns line up
the same way. The status area has three columns: the CI pill, the merge-state
and comment pills (a Conflicting pill takes the same column as the comment pill,
and both stack there when a row has both), and the action. Each has a minimum
width and grows for every row at once when one row needs more. The comment
column is 8.75rem, so a wait chip such as Still waiting sits beside the CI pill
on their shared line, and a chip arriving moves no title. The action column
starts at 8.5rem, as wide as the Close pull request button, and grows until
the buttons of a row sit side by side, and the reason printed under a locked
Merge can widen it too, up to 13.5rem. Where that would take the title under
200px, as with Merge beside a bot's rebase in a 1280px window, the second button
wraps under the first and that row is taller. A row's button turning from Merge
into Close moves no column. The CI pill has one width in every state, so it
takes the same room from the title of every row. On the narrowest of these
lists, 1191px to 1207px wide, the title can go down to about 183px. A row with
nothing in the comment column, the action column or both does not keep the room
for them: its other columns move to the arrow and its repository name and title
take what is freed. The repository column grows until the longest name in the
list is whole, up to the same cap as a wide list's, and the title gets the rest.
That row no longer lines up with rows that fill those columns, but rows that
fill the same columns do: the CI column is as wide as a CI pill, which is the
same in every state. A live update that empties or fills a column moves that
row's pills across. It moves no other row's unless it also changes the longest
repository name. A row with a waiting chip, a note or an armed auto-merge keeps
the list's columns. A title still too long wraps to a second line and is cut
only there. The attribute chips and the status note ("Behind the base branch",
say) sit under the title, so a row that has one is taller and its pills stay
centred on the title and the note together. Rarer lines (a close cue, a queued
note) take a line of their own under the columns. The waiting chip never moves a
column. On a row with no button and no merge-state or comment pill it sits after
the CI pill, and the row is no taller than one without a chip. Otherwise it
takes a line of its own under them, starting where the CI pill starts, and the
author and dates centre on the two lines. A waiting chip with a second line,
such as `Rebase requested` with the bot's name, takes that line too, so you can
read all of it. Its detail is cut short with an ellipsis, with the whole text in
the tooltip, when there isn't room for it. A narrower list keeps the wrapping
status cell, with the chips and the note in it, which is a stack of lines at
280px wide. The repo, the title and the arrow start at the top of the row, so
the CI pill and the title's first line share a centre whatever is under them.
Only the one-line row keeps the other pills and the action on that line. A row
with both Merge and Update branch puts the two buttons side by side in the
action column, so it is as tall as a row with one. The column is wide enough for
the pair at 1191px. The column before it is about 8.75rem, so a long merge-state
label such as "Conflict not confirmed" wraps to a second line there and the
comment pill keeps its count inside it. Tab follows the layout: Update branch on
a behind pull request is in the action column at every width, so Tab reaches it
after the CI and comment pills. On a phone (760px and narrower) the card is the
title with its labels, chips and note, the author and times, one line of pills
(the CI pill, then the merge-state and comment pills), a divider, and the action
across the full width at 44px tall. The Passed and Failed pills keep their word
beside the counts. A row with no action, such as a draft, ends
after the pills. The note is plain text with no hover or press state. A card
with no waiting chip keeps no room for one, so it ends at the action; a chip
arriving grows it once, downwards.

## What a row may claim

What a row may claim while its forge can't be asked is decided by one rule,
which the page and the server both apply, so they never disagree. It reads the
forge's health and never its name, so a Forgejo row and a GitHub row get the
same words. Each claim is one of three: confirmed (the forge answered), carried
over (the forge can't be asked, so the row is an earlier answer, with since-when
and the reason; a forge whose first read is still running counts the same, so a
pull request it hasn't listed yet isn't taken as closed) or unknown (the forge
answered but hasn't said, which only an unconfirmed conflict is). The same
answer says whether a control may be drawn: none is while the forge can't be
asked, and none is while its budget is spent (a spent budget says nothing about
how old the data is, and locks only the actions it blocks: see [Rate
limits](rate-limits.md)). The Dependabot buttons, the actions in the issue
dialog, the row controls, the queued-action offer, and the auto-merge,
hidden-pull-request and queued-action checks on the server all ask it, so a new
case lands in all of them at once. The pills for checks, merge state, out of
date and auto-merge ask it too, as a claim of kind `state`: while the forge
can't be asked each carries "earlier answer from 10m ago" as its tooltip and as
text for a screen reader. A row names its forge kind, not its host, so a pill
reads as carried over when any host of the kind can't be asked, while a row's
actions stay open as long as one host answers. The server's allowed actions ask
it with the forge's health (`AllowedActionsOn`): while the forge can't be asked
every action is listed blocked with the code `forge_unreachable`, the rule's
reason as the message and the since-time as `since`, whatever the earlier answer
said. The kinds `state` and `action` differ in one case: after a refresh refused
for the rate limit, with its budgets reported, the rows are carried over but the
actions stay open, apart from those a spent budget blocks (`rate_limited`). The
sentence for a carried-over row is the same on the server and the web, apart
from the since-time the web puts in the words and the server sends as a field. A
row that carries its own since-time, a main branch row or a repo marked
`staleSince`, asks the same rule: `rowClaim` takes that time, `ClaimOfRow` takes
it on the server, and a row with one is carried over, in the same words and with
the same since-time. Forge-level and scheduling checks of `Reachable` (the
webhook upgrade, the reserve, the repository list in Settings, the snapshot
cache, and which forges the aggregator asks) are not row claims and read the
health directly.

## Rows from an unreachable forge

A pull request row whose status the server sends as `forge_unreachable` (on
Pull requests, Releases and Bots) doesn't print that sentence. It carries the
marker **Earlier data** beside its other chips, and the page says the sentence
once above the list, naming the forges and the age of the oldest data when
known. It counts every loaded pull request, so filtering or paging doesn't change
it. The notice names every forge that is down or starting, and after a
restart, when every forge with saved rows is still starting, the notice says Forge
Board is starting up and the rows are saved until those forges answer, with no
forge blamed. "Isn't answering yet" is kept for a forge that was asked and missed,
and when a starting forge shares the notice it is said to be starting up, not
failing. When the saved rows are
less than five minutes old, neither the notice nor the marker shows. The marker
keeps the server's sentence for a screen reader and as a tooltip, and it
describes the row's title button and any locked Merge or Dependabot button. The
page stops naming a forge as soon as it answers, without moving focus, even while
the list is held (updates paused, an action running, a dialog open); held rows
keep their markers until they're redrawn. The pull request's dialog still prints
the sentence, and a row waiting on something of its own keeps its words.

After a refresh refused for the rate limit the server sends no such status, so
the page marks that forge's rows from its health. The notice, the pills and the
marker say the rate limit refused the last read, with the age of the forge's
data, and never that no action can run, also when another forge in
the banner is unreachable. A row whose own status is `rate_limited`
doesn't print that sentence either, since the banner says it. **Queue** for the
reset is still offered on a pull request that is behind, even while Update branch
or the bot rebase is listed blocked as `rate_limited`.

## Locking controls by forge

The page locks controls by each forge's `actionLock`, not by `reachable`. From a
server that doesn't send it, an unreachable forge locks everything, unless it
was refused for the rate limit and reports its budgets.

One exception: after a full refresh that failed for an unknown reason, a pull
request in a repository read since (no `staleSince`) isn't locked or marked as
earlier data by the server. The forge stays unreachable, so nothing queued or
armed runs on it, and any other kind of failure locks the repository too. The
page doesn't lock a row whose actions the server lists none of as
`forge_unreachable`, though `actionLock` still says `all` for the forge.

## Four limits

Four limits to know:

- The interactive CI pill carries its words and its count in its accessible
  name, the other pills in hidden text, and a pill whose caller names it (the
  one on an issue's linked pull request) in that name.
- With two hosts of one kind and one down, a row may be on the healthy host: its
  controls stay on, yet its pills read as carried over and say "no action can
  run", so the tooltip can overstate. The page can't tell which host a row is
  on, so it takes the cautious side for claims.
- API clients see `forge_unreachable` in place of a row's own blocked code (a
  `conflict`, say) while the forge is down. It is a blocked reason on an
  allowed action, never the body of a refused request, so the page's refusal
  parser doesn't list it.
- Update branch entries that auto-update would hide stay listed, blocked, since
  the rule runs after that choice.

## When Merge is clickable

Merge is clickable when the forge reports the merge is actually possible, and
it's the row's button when it is the primary action. Otherwise it stays on the
row, locked (`aria-disabled`, no click), with the reason printed beside it: a
merge conflict, a draft, a branch that's behind, or "Blocked by the forge" when
the forge says no without saying why. While only CI is running, or Forgejo is
checking for conflicts, Merge is a line of text instead. A failing check is
named only when CI itself reports failing, and then Merge is gone everywhere
(see below), since nothing unlocks it but a green run. A token missing the
right permission,
or the forge being unreachable, locks it too. Merge asks for confirmation first:
the button turns into Confirm and Cancel, and the step ends on Cancel, a click
anywhere else (which still does what it would have done), Escape, or after 8
seconds, shown by a thin line that runs down and waits while the pointer or
keyboard focus is in the pair. A screen reader hears `Merge confirmation
cancelled` when the time runs out. A line under the buttons reminds you that
Escape or a click elsewhere cancels. Only one Merge or Close is armed at a time,
and double-clicking Merge arms it without confirming. If the forge still refuses,
the server re-reads the pull request and answers with a code and a short reason.
A toast tells it, and the row's own line shows it at once, with the actions. The
reasons are: already merged or closed (the row switches to "Merged", a purple
pill with a merge glyph, or to a plain "Closed", and drops off the list on the
next snapshot), a conflict, behind the base branch, a check pending or failing,
branch protection, a missing permission, or a rate limit with its reset time.
Each reason has a fixed code (`ActionError` in the API). A Merge or Close that
succeeds takes the pull request off the board at once, even if the forge goes on
listing it as open for a few seconds; the server holds it back for up to two
minutes. Update branch appears when the forge reports it's possible; it doesn't
ask, since a merge from the base branch is easy to reverse and a merge itself
isn't. A GitHub pull request counts as behind whenever its base has commits it
lacks, even in a repo that doesn't require branches to be up-to-date, and Merge
stays allowed there. On a pull request that's behind but also conflicts with its
base, Update branch is locked with a note that the conflicts need fixing by
hand, since the forge would refuse the update. Close is in the pop-up's footer
on every open pull request, regardless of mergeability, and on the row only when
it is the primary action (a pull request whose branch is already on the base).
It reads "Close pull request" and is a neutral button, never green or red:
closing is reversible, since the pull request stays listed as closed and can be
reopened, so the warning tone is kept for the confirm step ("Confirm close pull
request?"). For one that turns out not to need merging at all (a duplicate, or
one whose content already landed another way) it's the action that applies. It
asks for confirmation the same way Merge does. Escape drops an unconfirmed
Close. If the forge refuses a confirmed Close, the button reads locked and the
reason is its description. The row says so too, in a short note under its
status: "Close locked" and the reason, in words. That way you don't open every
pop-up to find the refused one. The note goes when the lock does: a permission
lock stands until you dismiss the failure line, and a rate-limit lock clears on
the next refresh. A Close from the pop-up doesn't shut it. The pop-up stays on
the pull request, the header says "Closed", and the footer offers "Reopen pull
request" with focus on it, so a slip is one press from undone. There is no
timer; Reopen stays until you close the pop-up, and a screen reader hears
"Closed. Reopen it if that was a mistake." once. The confirm step before Close
stays, because a closed pull request can leave a branch behind that a reopen
can't bring back. Reopen puts the pull request back on the board with a refresh
and returns the pop-up to its normal footer. Closing the pop-up without
reopening leaves it off the board, as before. The dashboard can't know in
advance whether the forge reopens a pull request, so it asks and reads the
refusal: one that was merged says "It was merged in the meantime, so it can't be
reopened.", and one the forge won't reopen, usually because its branch was
deleted or rewritten, says so in words and drops Reopen, leaving the link to the
forge. A permission or rate-limit refusal reads the same as for any other
action, and a forge error keeps Reopen with Retry and Copy. A permission refusal
is re-read too: if the pull request turns out to be merged or closed, that is
what the row says, not "check your token". Only a rate limit skips the re-read,
since it would be limited as well.

## Permission refusals

A permission refusal shows the server's own sentence when it sent one, so the
row names what is missing: updating a branch that changes workflow files needs
the GitHub App's Workflows permission, and the row says "GitHub won't let this
app update a branch that changes workflow files. The app needs the Workflows
permission, or update the branch by hand." Only a refusal with no message falls
back to "Missing permission — check your token in Settings."

## Closing an issue

An issue's pop-up closes the same way, with a confirm step, a Closed header and
Reopen as the undo, and adds a comment that posts before the close. See
[Closing an issue from its pop-up](issues.md#closing-an-issue-from-its-pop-up).
On Forgejo a rate limit comes from a proxy in front of it, and its reset time is
read from the `Retry-After` header. Forgejo's API says only whether a pull
request can be merged, not why, so a Merge it refuses on a pull request that
can't be merged is reported as a probable conflict, with the message saying it can't
tell a conflict from a merge check that is still running. When Forgejo answers
that the conflict check is in progress, the toast says "Still checking for
conflicts. Try again in a moment." and the pull request is not called
conflicting. A missing review or
check is named when the refusal's own text names it.

## What shows after an action

Turning auto-merge on or off shows on the row and in the pop-up as soon as the
server accepts it. The page does not read the board again after the answer. A
read no newer than that answer doesn't put the old state back. After an enable,
what the pull request waits for arrives with the next read. A refused request
changes nothing.

Every other action (Close, Update branch, Enable auto-merge, Dependabot and
Renovate `rebase`) answers a refusal the same way as Merge. A pull request found
already merged or closed switches its row to "Merged" or "Closed" with a polite
toast, whichever button was clicked. Otherwise the reason is in plain words,
and Retry shows only for a reason that can pass by itself. A few codes belong
to one action: update branch can say there is nothing to bring in,
Enable auto-merge can say the repo doesn't allow it or that the pull request is
already ready to merge, and Renovate `rebase` can say the label is missing on the
repo.

## Closing a pull request that is already closed

On Forgejo, Close on a pull request that is already closed is not refused.
Forgejo treats it as done and answers success, so the dashboard shows no
"already closed" message: the pull request is closed, which is what was asked.
Closing one that is already merged is refused, and the row says "Merged". Merge
is refused on both, and the server classifies it as `already_merged` or
`already_closed` from the re-read. The
`already_merged` answer also carries `mergedBy` and `mergedAt` when the forge
reports them. The board doesn't show them yet.

## When Retry is offered

A locked action offers Retry only when waiting might fix it, such as a 502. When
a forge's API budget is spent, the forge goes read-only: the controls that need
that budget (Merge, Update branch, the Dependabot and Renovate commands, Close
and, on its GraphQL budget, Enable auto-merge) are not drawn at all, and one
banner at the top says so for that forge ("GitHub is rate limited. Read-only
until 14:32.") with a live countdown. When only one budget is spent the banner
names what is affected. REST drives Merge, Update branch, the bot commands and
Close, and GraphQL drives auto-merge, so the others keep working. A "What still
works" disclosure under the banner lists the read-only actions: the pipeline
panel, the link to the pull request on the forge, and browsing and filtering the
last data. A "Why?" under the banner explains the limit in a few sentences, so
it isn't taken for a fault in the dashboard. It links to the forge's own rate
limit rules when the forge publishes them (the budget's `helpUrl`; GitHub's is
`docs.github.com`), and shows no link when it has none. For the
full explanation, see [Rate limits](rate-limits.md). Other forges are
unaffected. The controls come back by themselves at the reset
time, with a polite "Rate limit reset, actions available again" toast. While the
forge is read-only the server stops refreshing it until the reset, so the rows
are the last ones it saw. The live control's updated time shows how old they are.

## Hosts of one forge kind

A row names its forge kind, not the host. With several hosts of one kind,
the controls are held back only when every one of them is unreachable or out
of budget, and the Dependabot commands only when every one of them can't
send them. With one host down and another healthy the controls still draw,
and clicking a row from the down host fails with the forge's own answer. The
queue button is not offered while any host of the kind is unreachable.

## A forge that can't be reached

A forge that can't be reached gets the same treatment. Its controls are not
drawn either, and no row carries a Retry or a pointer to a status line. One
banner that stays in view while you scroll, on a phone too, says "GitHub is
unreachable. Showing data from 14:32, `3h ago`. Retrying automatically." and has
the one Retry, which forces a refresh for the forge that failed. The toolbar
refresh button stays as it is: it updates the whole list. The banner is the one
place that says a forge is down: the toolbar draws no chip, age line or
cause line for it, and a healthy forge's pill is untouched. When both forges
are down it is still one banner, "GitHub and Forgejo are unreachable.", with
the age of the oldest data. When the cause is a wrong token or instance URL it
says what to check in Settings instead of "Retrying automatically.". A forge's
status link, named from its label ("GitHub status") and shown whenever a forge
that has a status page is down (also in the combined banner), opens that page
in a new tab. The page comes from the forge's `statusPageUrl`: GitHub's is
githubstatus.com, and a Forgejo instance is self-hosted and has none.

When GitHub can't be reached or answers with a 5xx, the dashboard also asks
GitHub's status page whether it reports an incident, and the banner adds a
second line, for example
`GitHub reports an incident: Degraded performance. Affects: Pull Requests.`
Only the components the dashboard uses count (API Requests, Pull
Requests, Actions and Webhooks), so an outage elsewhere on GitHub adds nothing.
The page is read only after a call has failed, never while GitHub works, and
the answer is reused for a minute, so a burst of failures makes one request. The
request carries nothing about you, your account, or your repos. If the page can't
be read, or reports nothing on those components, the banner is as it was, and
the failure is logged once. The API carries the facts as `providerStatus` on
the forge's health (`indicator`, `components` and `incidents`).

## A forge that answers but fails

A forge that answers but fails is not unreachable. If GitHub replies 502, 503 or
504 (a gateway timeout on a heavy query, say), the banner reads "GitHub returned
504 Gateway Timeout. Showing data from 14:32, `3h ago`. Retrying
automatically.", and the API and MCP output carry the same text with
`errorKind: "upstream_error"` and `upstreamStatus: 504`. The dashboard tries
the request three times, waiting about 0.2 and then 0.4 seconds (randomised)
between tries so a burst of failures does not retry in step. It also waits for
three failed refreshes in a row, whatever the cause, before it shows the forge
down, as long as the latest failure is a 5xx or a request that timed out,
was reset or ran out of host resources. While a failure is held, the page
keeps the last good data and shows nothing for up to about two polls. One
failure among healthy refreshes changes nothing on the page, and the first good
refresh clears the count. A request refused, or one whose name or secure
handshake failed, still shows as unreachable at once. When the forge answers
again the controls return without a reload, with a polite "GitHub is reachable
again, actions available" toast, and the banner clears. A row's own reason for
Merge (stacked, waiting for CI) shows whenever its forge can be reached.

## A missing token permission

A missing token permission locks that action on that pull request, with no Retry
either, and the reason points to Settings. Other pull requests and other actions
stay usable, since a fine-grained token can lack one permission and have the
rest. The lock lasts as long as the failure line that explains it: dismiss the
line and the action is free again, with no reload. A failure line stays on its
row however many refreshes arrive, and goes when you dismiss it, act on the row
again, or the row leaves the board. The exception is a failure that passes by
itself, one where the request never got an answer (it says "Couldn't reach the
server"), a forge answered 502, 503 or 504, or the forge failed on its own side
with a 5xx of its own. The last one has the code `forge_error` and says "The
forge had a server error. Try again in a moment." instead of the forge's own
words. A refused action on a stacked pull request (`stacked`) locks with the
server's sentence until the parent merges, and the next refresh frees it. Of the
other codes in the spec, `forge_unreachable` is a blocked reason (see above),
`not_rate_limited` answers a queue request and shows as that request's error
line, and `not_open` is how a queued action that found its pull request gone is
recorded; none of them comes back as a refused action's answer. A code the page
doesn't know is shown like `unknown`: the server's sentence, action clickable.
A failure line carries a Copy error button, and so does its toast when the row
isn't on the page. It puts one JSON block
on the clipboard for a bug report: the status and body the server answered with
(or the browser's own error when nothing answered), the action, the time, and
the row's state when it failed. That state is the forge, repository, number,
head commit, merge status, whether the conflict is confirmed, the row's status
code, auto-merge, the check counts, whether it is behind, the allowed actions
(each with the code of what blocks it) and the dashboard version. It leaves out
titles, descriptions, comments, avatars and links to people, tokens and
headers. A failure on something that isn't a pull request row, such as a
branch's rerun, copies the failure alone. Where the browser gives no clipboard,
the same text shows in a box to select, and a sentence says so for screen
readers; a successful copy is announced the same way.
Update branch is tried a second time on the server first, after a short wait,
since asking again changes nothing it shouldn't; every other action is left for
you to retry. A request that gets no answer is not taken as a failure straight
away. Update branch, Merge, Close, Enable auto-merge and Cancel auto-merge read
the pull request again first and, when it shows the action ran (no longer
behind, gone from the board, closed, or with auto-merge on or off), settle on
that with no error. Rerun failed checks does not: a rerun leaves nothing in a
snapshot that tells it from a pull request whose checks changed for another
reason, so a rerun request that gets no answer says so and can be retried. The
refresh an action asks for once the forge has accepted it never reports an error
of its own: if that call drops, the action still counts as done and the next
poll brings the board up to date. Copy holds the status the forge answered with
(`upstreamStatus`) and, from GitHub, its request id (`requestId`), which is what
its support asks for, and the server log line carries both. That line clears
itself after ten seconds, holds while you hover it or have focus inside it, and
when it clears the row is read again from the server, since the write may have
landed before the connection dropped. Nothing is announced when it clears, and
an error toast waits for you as before. A 429 on a click the snapshot hadn't
foreseen still greys that one action out with its reason until the next
snapshot. The header shows each forge's remaining budget and reset time as text,
one line per budget and labelled ("GH GraphQL", "GH REST"), since GitHub keeps
the two apart. A remaining count over its limit shows how many are left and no
ratio. Which locks offer Retry follows the refusal's `code` (`rate_limited` and
`permission` don't), not the words in its message. The banner at the top of the
page follows how much of each budget is left (see [Rate
limits](rate-limits.md#what-the-dashboard-shows)). The server sends the numbers
and the page grades them against its own clock.

## Queueing an action for the rate limit

While a forge is rate limited, you can queue Update branch, `Dependabot: Rebase`
or `Renovate: Rebase` to run when its budget comes back, instead of returning to
click again. `POST /api/v1/queued-actions` stores the choice on the server,
so it survives a page reload and a server restart. A client that doesn't
want to know which bot opened a pull request queues `bot_rebase`. The older
`dependabot_rebase` and `renovate_rebase` are still accepted, and the item
answers `bot_rebase` either way, so the page calls it `Bot rebase` once it is
queued. The pull request
carries the waiting item as `queued`, for a row to show a waiting chip,
`Queued · 14:32` with `Resets in 8m` and `Cancel` (the "Queue update" button
comes back once you cancel). With auto-merge armed the row offers neither: the
queue button and `Cancel queued update` (or rebase) are in the details pop-up.
The dashboard's `queuedActions` list holds the items and, once they ran, their
outcomes for 24 hours.

It only works while the forge really is limited (a spent budget whose reset is
still ahead), for a pull request that is on your board, behind its base branch,
and offering that action. At the reset, plus a 30-second pad, the server reads
the board fresh and looks at the pull request again before it does anything. It
runs the action only if it still applies. Otherwise it records why it did
nothing: the pull request was merged or closed, caught up, picked up a conflict,
or already has the request. A forge that is still limited moves the item to the
new reset. It also waits when there's no fresh picture to look at: the forge
doesn't answer, is slow, or has a server error the board isn't showing yet, or
the repository's pull requests couldn't be read, including when its GitHub App
installation failed. Rows kept from an earlier read never decide it, including
rows kept because the budget was spent when that read began, even if the reset
has passed since. It's tried
again every five minutes, and the item is recorded as failed once an hour has
passed since it first came due. Retries, a later reset and a server restart
don't start that hour again. A
refusal is recorded with the same `code` and `message` the button would have
shown. It runs with your own saved credentials for that forge and no one else's,
and does nothing if you have removed them.

### Merge and Close can't be queued

Merge and Close can't be queued, and the API answers 400. They would act
unattended on a pull request whose checks or commits may have changed in the
meantime. To merge once the limit lifts, arm the forge's own auto-merge instead.
After a restart the server starts the dashboard if an action is waiting, so
the action still runs at the reset without anyone signing in.

On the page, a pull request that is behind its base on a forge whose REST budget
is spent gets a button where Update branch would have been: "Queue update for
14:32", or `Queue rebase for 14:32` for a Dependabot or Renovate pull request.
Queueing posts to `/api/v1/queued-actions`. The row then says "Update branch
queued for 14:32" with a Cancel button. Cancel reads "Cancelling…" and ignores
further clicks while the request runs. Once the server accepts it, the row drops
the queued action without waiting for the next read. If the server refuses, the
chip and button come back and the page says why. When an outcome arrives while
the page is open, a polite toast says whether it was done, skipped with the
reason ("Already merged") or failed. No queue button is offered for Merge or
Close, for a pull request that isn't behind, or while the forge has budget left.

## Old data in the header

A forge that fails a refresh keeps showing its last good pull requests and
issues, and the header says so next to it: "Showing data from 3m ago". The
time comes from the server's `staleSince`, which is gone again after the next
good refresh.

## Auto-merge

On a GitHub pull request that isn't already auto-merging, the pop-up's
`Auto-merge` switch is off; turning it on arms the forge's own native auto-merge
(GitHub's `enablePullRequestAutoMerge` mutation) instead of switching to
GitHub's own UI just to turn it on. It picks a merge method the repo actually
allows, the same `merge` > `squash` > `rebase` precedence Merge already uses,
with no override of its own. Merge is skipped when the default branch requires
linear history. A squash, from Merge or from auto-merge, is titled with the pull
request's own title and its number, `title (#N)`, whatever commits the branch
holds, so a stray commit message can't become the subject and the changelog
entry. Its body is the pull request description, sent explicitly: given a title
alone GitHub writes a body that repeats the title, which release-please reads as
a second commit and lists the change twice. Available whenever the pull request
isn't a genuine conflict — unlike Merge, a pending or not-yet-required check
doesn't hide it, since arming auto-merge ahead of CI finishing is the whole
point. The switch only shows when GitHub itself accepts the request
(`viewerCanEnableAutoMerge`): a stacked pull request whose base branch has no
protection rule has nothing to wait for, so GitHub refuses it and the switch
stays hidden. When GitHub's answer isn't known, the switch shows as usual.

### Auto-merge on Forgejo

On Forgejo this app does the merge itself. Turning the switch on stores your
intent for that pull request and sends nothing to Forgejo. The pull request then
shows the `Auto-merge` switch turned on (and a chip where it merges or stops),
and the details pop-up's switch is on, with "Managed by Forge Dashboard" beside
it. The note follows the server's `autoMergeHeldBy` field: a merge scheduled on
Forgejo itself reads "Scheduled on Forgejo" (the forge's label, so another forge
says its own name), and when the server doesn't say who holds it the chip has no
note, since the page never guesses. After each refresh the server merges an
armed pull request once its checks have passed and Forgejo says it can merge,
with the repo's own merge method, the same as Merge. A pull request you didn't
arm is never merged. Checks that fail, conflicts, a draft, a stack parent that
hasn't merged yet or no checks at all keep it waiting, and it merges once that
clears. The switch's tooltip and the pop-up say which: `Waiting for CI`,
`Waiting for parent`, `Rate limited` and so on. One that has stopped because the
forge refused the merge (including a token without merge permission), or because
the pull request went empty, draws a `Stopped` chip in the merge-state slot,
beside the CI pill, with the forge's reason as text next to it. A failed check
is the Failed pill's to say and a conflict is the Conflict chip's, so neither is
a `Stopped` chip. The Auto-merge switch keeps its fixed label and is described
by the reason text, so a screen reader reads both. The row has no `Stopped:`
text line, no stopped wait chip and no boxed note. The same words are in the
pop-up. When the server merges one it tells the page, which shows "Auto-merged
owner/repo#N after checks passed" for the next few minutes. If Forgejo refuses
the merge, the server doesn't ask again until the pull request changes (a rate
limit or an unreachable forge is retried after five minutes), and the log
records each attempt by repo and number. Closing or merging the pull request
elsewhere removes the intent, once Forgejo confirms it. A token that can push
but not merge only finds out at the merge itself.

### Auto-merge with failing CI

A pull request whose CI is failing never offers Merge, whether auto-merge was
armed or not and whatever else holds it back: a draft, a conflict or a branch
that is behind with failing CI draws no Merge either. The row, the phone card
and the pop-up's footer all say the same thing: no Merge button, locked or not,
and no printed note under the title. A pull request the forge would merge, whose
only failing checks are not required (GitHub's "unstable" state) is the same.
The page reads the pull request's `ci` field, the one the pill shows, rather
than the single blocked code, which names only the first reason. A Merge already
confirming or running stays until it finishes. The reason is said once, in the
action area. That is the status block, which you read without hovering: "CI is
failing" on an unarmed row, and the server's "Blocked, CI is failing" on a row
whose auto-merge stopped. The pop-up has them too. Other
rows drop a blocked Merge too (a conflict, a branch that is behind, a waiting
chip, an armed row), so failing CI is one of several cases, not the only one.

### A merge scheduled in Forgejo

A merge scheduled in Forgejo's own web UI ("Merge when checks succeed") shows
as auto-merging too, with its switch turned on. Forgejo's pull request JSON
has no field for it, so each refresh reads the pull request's timeline (`GET
/repos/{owner}/{repo}/issues/{n}/timeline`): the latest of the
`pull_scheduled_merge` and `pull_cancel_scheduled_merge` events decides. That
is two extra requests per pull request (a page, then the empty page that ends
the read, since Forgejo drops some rows after paging and a cancel can sit on a
later one), so it only runs for open pull requests that aren't drafts or
empty, at most eight per repo per refresh, eight at a time. The ones over the
cap are read on the next refresh, oldest read first, and keep their last known
state until then. A failed read keeps the last known state too and never fails
the refresh. Cancel auto-merge also calls Forgejo's
cancel endpoint (`DELETE /repos/{owner}/{repo}/pulls/{n}/merge`), and treats
"nothing scheduled" (404 or 409) as done.

### A scheduled merge that fails

A forge can fail to run a scheduled merge: it gets one try, and a try that
fails can drop the schedule without telling the timeline. When the forge holds
the merge, checks have passed and it still hasn't merged five minutes later,
the pull request's `autoMerge` says `stopped` with code `forge_has_not_merged`,
and why when the server knows. Merge stays offered whenever the forge would
take it, and the row draws it beside the `Auto-merge` switch, the only time
it does while armed. A push starts the wait again.

### Who holds the auto-merge

Each pull request that is auto-merging also carries `autoMergeHeldBy`, so a
client can word it right: `dashboard` when this app holds the intent and merges
itself, `forge` when the merge is scheduled on the forge (Forgejo's scheduled
merge, or GitHub's auto-merge). With both on Forgejo it is `dashboard`, since
this app's loop merges and turning the switch off clears both. It is absent whenever
`autoMergeEnabled` isn't true, and absent means unknown: don't guess it.

Every pull request also carries `autoMergeManager`, armed or not: `dashboard`
when this app stores the intent and merges (Forgejo), `forge` when the forge's
own auto-merge does it (GitHub). It is absent for a forge this build doesn't
know, and absent means unknown: don't guess it, and don't say auto-merge is
unavailable.

Where there is no pull request at hand, each forge's capabilities carry the same
fact as `autoMergeManager`: `app`, `forge` or `unknown`. `unknown` is sent for a
forge this build doesn't know, and isn't a no. The older boolean
`autoMergeHeldByApp` is gone from the API.

### The note under a Forgejo repo

Under a Forgejo repo's heading, when pull requests are grouped, a note says that
Forge Dashboard handles auto-merge there, not Forgejo, and links to the "Forgejo
auto-merge" card in Settings, which explains it in plain words.

## Where results show

Merge, close, auto-merge, Update branch, and the Dependabot and Renovate actions
all report on the row you acted on, not in a banner at the top of the page. A
wait shows as one chip in the row's action area (below), and a failure gets a
status line under the actions: "Failed" with the reason, a Retry button, and a
Dismiss button. Each pull request in flight has its own. While the failure's
error toast is showing, the row's line is still there, so the actions have one
home: Retry, Copy error and Dismiss sit on the row, and the toast only says the
reason and offers Show row. When the row isn't on the page (filtered out, or on
another page) the toast keeps Retry and Copy error instead, and it follows the
row: the buttons move to the toast when the row leaves the page and back when
it returns. Dismiss on the row closes the failure's toast too; dismissing the
toast leaves the line. The pull request's own dialog always keeps the line. A
failure says one plain sentence: the server's own reason when it gave one, or
"The forge refused this action and gave no reason." The raw error text stays in
the server log, and off the row. A **Copy** button beside the failure (on the
row, in the toast when no row is on the page,
and under a failed **Rerun failed checks** in the pipeline panel) copies what
the server really answered, for pasting into a ticket or a chat: one JSON
object with the HTTP status, the response body as it arrived (the raw `error`
included), the action, the pull request's forge, repo and number, and the time.
The button says "Copied" for two seconds. A failure with no answer at all
copies the action's context and the browser's own error. Where the clipboard
can't be written (an insecure page, a refused permission), the same text shows
in a box to select. Retry shows only for a failure that can pass by itself, such
as the forge not answering. The line clears when you dismiss it, when you start
another action on the row, or when a refresh shows the pull request gone.

## Toasts

A toast appears bottom-right when something completes or fails: up to three at a
time, the newest on top, with the `owner/repo#N`, a one-line message, "Show row"
(scrolls to the row and focuses it; if a filter hides the row it clears just
that filter, if the row is on another page it moves there, and if the pull
request is merged or closed it says so) and a dismiss button. Success toasts go
after about six seconds and wait while you hover or focus them. Error toasts
stay until you dismiss them. One action has one toast: when its state moves on,
the words in it change. With a finger or a pen, swipe a toast sideways, more
than about a third of its width, to close it. A shorter swipe springs back,
and a finger held on a toast pauses its timer. The dismiss button still works,
and a mouse doesn't drag. A reload keeps a row's failure line for as long as the
tab stays open, up to 40 entries (they live in the tab's `sessionStorage`; with
storage blocked nothing is restored). A restored failure has no Retry. A request
still queued comes back from the server, which holds it on the pull request
until a refresh shows it landed or the wait runs out. One polite live region
announces each event once and never reads out the countdown, and with reduced
motion on, toasts appear without animation. The banner at the top is left for
global conditions such as a rate limit or an unreachable forge.

## The waiting chip

The waiting chip is how a row says "something is happening, hold on". It is one
chip in a slot in the row's action area. The slot takes room only while a chip
is in it. It has an icon, a bold label of at most three words and a lighter line
naming the actor or the reason. The fuller explanation is a hint that opens on
hover and on keyboard focus (the chip takes focus), and a button shows only
where one exists. The states: `Rebase requested` and then `Rebasing` for a
Dependabot or Renovate `rebase`, `Recreate requested` for a Dependabot recreate,
`Updating branch`, `Merging` and `Closing` while the forge answers, and
`Merging` for an armed auto-merge
on either forge, with the `Auto-merge` switch, turned on, in the column Merge sits
in. An armed wait has no chip of its own. What it waits for
(`Waiting for CI`, `Waiting for parent`, `Rate limited`, `Waiting for ready`,
`Waiting for forge`), the line that goes with it and the server's sentence are
the switch's tooltip and a block at the top of the pop-up. The control is a
switch: the word `Auto-merge`, then a track and thumb, with no button's fill or
border. `Update branch` sits right of it on a behind pull request, in the same
look as on any other row (never inside the note), and a bot rebase is outlined
there. Armed or not, the switch comes first on the row, on
screen and in Tab order, and the action button follows it;
Merge, Recreate and Close are in the pop-up,
and so are the
queue button while the forge is rate limited and the Cancel for an update
already queued. An Update branch the forge refuses leaves its reason on the
row's failure line. The switch's
accessible name is `Auto-merge` in every state, with `role="switch"`, and
`aria-checked` says whether it is on. On, the thumb sits right on a filled
track; off, it sits left on an outlined one, so colour is not the only
difference. Its target is 44px tall, which reaches into the row's padding. It is
as wide off, on and while a request is out, so the action column keeps its right
edge and nothing moves. The pending state lives on the switch: the thumb
is already where the request takes it, drawn as a spinner so it doesn't read as
the pale unavailable look, with `aria-busy="true"` and `aria-disabled="true"`.
It is not the native `disabled`, so the switch stays in the tab order and keeps
focus, and a press while the request is out sends nothing. No `Arming` or
`Cancelling` chip appears. While it is pending the board is held, so a stream
snapshot ahead of the answer doesn't redraw the row; the answer, or the stream
message if that lands last, draws the settled state once. Nothing re-reads the
board after the answer: the server published the row before it
answered. A refused request puts the thumb back and shows the usual failure
toast. The details pop-up draws the same switch. A screen
reader hears the pending request and its outcome once, from the polite feedback
line (`Enabling auto-merge…`), not from the switch. Focus stays on the same
switch, on and off, and a refused request leaves it there.
When the forge holds a green pull request for a reason the row knows, the
tooltip and the pop-up name it instead of `Waiting for forge`: `Waiting for
review` (a review is required), `Changes requested` (needs a new review),
`Waiting for check` or `Waiting for checks` (the required checks nothing has
reported, named beside it) and `Waiting for rule` (a branch rule). With no
reason it keeps `Waiting for forge`, with `The forge gave no reason`. On the
row, a plain armed wait's reason is the switch's native `title`. It shows on
hover, not on keyboard focus or touch, so those users read it in the pop-up. On
a merge Forgejo itself holds, the title gives the reason first and then what
pressing cancels. Once nothing is left to wait for, the row's chip reads
`Merging`, and the tooltip and pop-up tell them apart: Forgejo's is `Merging
next` (this app merges it on its next refresh, also when the holder is unknown),
`Merging` when the server says Forgejo itself holds the merge (it merges when
checks pass), and GitHub's reads `Merging` (GitHub merges it as soon as it can).
Pressing the switch on a merge Forgejo holds cancels the merge scheduled on
Forgejo, and its hover text (`title`) says so. On GitHub, pressing it turns
GitHub's own auto-merge off with `disablePullRequestAutoMerge`.

### The chip on a desktop

On a desktop the chip is a compact status, not a banner. It is as wide as its
icon, its bold label, its lighter line and its button if it has them, 30px
tall, up to the room it has. An armed chip has only the icon and the word. On
the wide list that room is the whole status area (about 440px at the default
font size) when the chip has a line of its own, and the last two columns (about
270px) when it shares the CI pill's line (an armed chip shares those two with
the switch). The lighter line shows whole when
there's room for it and is cut short with an ellipsis when there isn't, which
happens sooner on the shared line, at a large root font size or at 200% zoom.
The hint always has the whole sentence. The slot is not drawn while it is
empty, at any width. On a list narrower than the one-line row (761px to 1190px
of list width) the status cell stacks, so a waiting chip takes a line of its
own at the cell's right edge, 30px tall.

### The chip on a phone card

On a phone card the slot reserves nothing. With no chip the slot is not drawn,
so the card is no taller than its content and the divider sits within 16px of
the pill line, with no band under the action either. A chip takes its own room,
59px plus the 6px flex gap, and the divider then sits 10px under it (the flex
gap and the bar's top margin). An armed row has no divider under its chip,
because the switch is beside it, or on a line under it. The trade-off: when your
own tap makes a chip appear, the card grows once, downwards, by about that
much. Nothing above the chip in the card moves and the page keeps its scroll
position, the change is announced once by the live region, and with reduced
motion on there is no animation (the card has none to turn off). Clearing the
chip shrinks the card the same way. `tests/phone-row-status-gap.spec.ts`
measures all of it.

## Auto-merge wording

The server's auto-merge sentences never name a forge. Where one would, it says
"the forge" and the page swaps in the forge's capability label (GitHub,
Forgejo), in the Stopped chip's reason text and the switch's description. The server
sends the facts and the code, the page owns the wording.

An armed pull request that is behind says whether that is what holds it. Where
the base branch needs the branch to be current before a merge (GitHub's `strict`
branch protection setting, Forgejo's "Block merge if the pull request is
outdated"), the forge waits until someone updates the branch, so the switch's
tooltip and the pop-up read `Waiting for update` and say the branch has to be
updated first. The row draws no chip for it, and Update branch is on the row
and in the pop-up. Where the rule is off, or can't be
read, being behind isn't blamed: a pending, cancelled, or failing check is named
instead, as it would be on a branch that isn't behind. A conflict still stops
it, with the armed state kept. The rule is a fact about the branch, sent as
`baseRequiresUpToDate` on a behind pull request. It is read from the forge's
branch protection once per branch and kept for five minutes (one when it could
not be read) and then dropped, so a refresh costs no call per pull request. A
read cut short by a cancelled request is not kept. On GitHub the answer is true
when classic branch protection (read with admin rights on the repo) or a ruleset's
required status checks rule asks for it, and false when either could be read and
none does. It is unknown only when neither could be read.

## Empty pull requests

When a pull request goes empty, because its branch
landed on the base some other way, the app cancels an armed auto-merge on it
(GitHub's with the same mutation, Forgejo's by dropping its intent) and the
row's `autoMerge` status says "Auto-merge was cancelled: there is nothing left
to merge." for ten minutes. A pull request that is not empty, or not armed, is
never touched. When a request ends well the chip reads `Settled`
for four seconds and goes. A wait with no change for two minutes reads `Still
waiting` with `Check again`, which reads the row from the server now. Each
change is announced once through the polite live region, the ticking age, and the
refresh countdown are kept out of it, and nothing is announced when the chip
clears. With reduced motion on, the spinner is a still icon. Icon and words
carry every state, not colour. On a phone the chip fills the card's width
without widening it, and its button is 44px high. One rule sets the chip's
wording, so every row says the same. A failure or a timeout is not a wait and
stays a text line with Retry and Dismiss.

## Update branch and bot rebases

Update branch, `Dependabot: Rebase` and `Renovate: Rebase` only ask the forge or
a bot to act, and the result shows up on a later refresh. On a row, Update
branch is gone the moment you click it, along with the "Behind the base branch"
message and the locked Merge that went with it: a wait that clears by itself is
one line, and the row's `Updating branch` chip is that line. Keyboard focus
moves to the chip, so you don't lose your place, and no greyed button is left to
tab to. The chip says the request went out and counts down to the next
background poll. The details pop-up keeps its own Update branch button, which
reads "Queued…" and ignores clicks (`aria-disabled`) while the request waits. If
the countdown runs out before the refresh lands, it reads "Refreshing…" instead.
An unrelated refresh doesn't clear it. Update branch clears once a refresh shows
the branch caught up. If the request fails, the button comes back and the row
and an error toast say why. While it waits, the CI pill reads Running with no
count and no fill, since the old result belongs to the commit being replaced.

The server keeps the request: a branch update the forge accepted shows up on
the pull request as `updateRequest`, with a phase (`queued` or `expired`), when
it was asked and `expiresAt`. It clears on the first snapshot from a fetch that
started after the request and shows the pull request no longer behind or with a
new head commit, or when the pull request is gone, and goes `expired` after
five minutes still behind. Like `botRequest` it is in memory per account, so a
server restart forgets it. The page only draws it: the click shows the
`Updating branch` chip at once, and after that each snapshot decides. A
snapshot without the record finishes the row with a `Settled` chip ("Branch
updated"), the `expired` phase ends it with a timed-out line, an error toast
and Retry, and a record the page never clicked (a reload mid-wait) starts the
row with the chip.

### Dependabot and edited branches

Dependabot refuses to rebase a branch that holds a commit it didn't write, such
as a bot refreshing a lock file on it, and answers "can't rebase it". The server
reads the head branch's commit authors and sets `editedByOthers` on such a pull
request. It then offers Update branch and Recreate and leaves the Dependabot
rebase out, and auto-update calls the forge's branch update rather than posting
the comment. Recreate stays because it is the way to discard the foreign
commits. A branch of more than 20 commits counts as edited, and the
unauthenticated REST fallback can't tell, so there it is always false.

### Waiting on the bot

A bot `rebase` waits on the bot, not on the dashboard. The request button
goes (a Renovate request leaves its cancel, a Dependabot one nothing), and the
chip reads `Rebase requested` with the bot's name and an age that ticks along,
kept out of what a screen reader announces. Its hint says the bot acts on its
own schedule and that it can take a few minutes. Dependabot is asked with the
`@dependabot rebase` comment and Renovate with the `rebase-check` checkbox in
the pull request body (the `rebase` label when the body has none), and the hint
says which. The request lives on the server: a successful Dependabot or Renovate
request shows up on the pull request as `botRequest`, so a reload mid-wait still
shows the chip, with the age counted from when it was asked. The page only draws
it. When the server moves the request to `rebasing` (the bot pushed, and CI
hasn't restarted), the chip reads `Rebasing`. When the server drops it (CI
showing pending, two minutes after the push, or the pull request leaving), the
chip reads `Settled`, then goes, and a toast says it finished. When the server
marks it `expired` (ten minutes with no sign of the bot), the row says it timed
out, with an error toast, and a Retry.

### One request at a time

Once a rebase is requested, the pull request offers no second request. While
Renovate's rebase checkbox is ticked, a rebase is already waiting for Renovate,
so the server lists `cancel_bot_rebase` instead of `bot_rebase`, and
the row draws `Cancel Renovate rebase` and no `Renovate: Rebase`; the pop-up's
**More actions** menu does the same.
The cancel clears the checkbox in the pull request description
(`POST /api/v1/pull-requests/bot-rebase/cancel`). The server reads the box
from the description in the same list call (no extra request), so it holds
whether the box was ticked here or on the forge. Renovate clears the box once it
has rebased, and the next snapshot offers the rebase again. If the refresh
after a cancel fails, the row stays without the cancel until a snapshot that
has read the forge arrives, instead of drawing it again from the old one. Once
Renovate is rebasing, the cancel is gone on purpose, even if the box is ticked
again meanwhile: from the description alone that looks the same as a box
Renovate is still consuming, and clearing it would withdraw the wrong request.
A box found already ticked, by a click or by a queued request that was skipped,
is shown as ticked and offers the cancel only while Renovate isn't rebasing.

### Requests with no way back

Two requests have no way back, so they list neither action and the wait chip is
all the row shows: a Renovate rebase asked for with the `rebase` label (there is
no box to clear), and any pending Dependabot command. A Dependabot `rebase` and
`recreate` are both left out of the list while either waits, which also stops
one from being sent over the other. A request that timed out is no longer
pending, so the commands come back.

### How Dependabot answers

Dependabot tells you it got a command by reacting to the comment with a
thumbs-up, and it can then take several minutes to push. The server looks for
that reaction on each refresh while a Dependabot `rebase` is waiting, and the
chip's second line changes from "Dependabot" to "Dependabot got it", with one
announcement for screen readers. If no thumbs-up shows after ten minutes the row
says "No reply from Dependabot yet. The command may have been dropped or rate
limited.", and offers `Ask again` (it posts the command once more) and `Open
comment`, a link to the comment on GitHub. A thumbs-up that turns up after that
revives the request. An acknowledgment gets another ten minutes to become a
push. Looking up the reaction needs no extra permission, and if GitHub can't
answer, the chip stays on "Dependabot" and shows no error. Renovate and
`Dependabot: Recreate` have no such signal and read as before.

### The `botRequest` fields

The server's `botRequest` has these fields: the bot, the action, a phase
(`queued`, `rebasing` or `expired`), when it was asked, `expiresAt` (when the
server stops waiting in that phase) and, for a Dependabot `rebase`,
`acknowledgedAt` (when its thumbs-up was first seen) and `commentUrl`. It moves
along on each snapshot from a fetch that started after the request: a changed
head, or a pull request that was behind and isn't, means the bot pushed. An
expired request goes after an hour. The record is in memory per account, so a
server restart forgets it and a browser reload doesn't. The page shows the
request as queued the moment you click, until the next snapshot says otherwise.

### Queued Dependabot requests

A queued Dependabot request names itself: `Rebase requested` or `Recreate
requested` on the chip. While either command is pending the server lists
neither `bot_rebase` nor `bot_recreate`, so the page draws no
button for the other one. Recreating over a pending rebase would throw its work
away, and rebasing during a pending Recreate is pointless since recreating
rebuilds the whole pull request. Dependabot has no command to withdraw a
request, so Recreate stays held back for the whole wait, on purpose, not only
for a few seconds after the click. The command you just sent shows as
`Rebase requested` or `Recreate requested` in the row's wait chip and nowhere
else: the row draws no disabled button beside it, so it has no dead stop when
tabbing. The pop-up's footer lists the command as locked, with its reason ("The
bot has your request. No need to ask again."), until the server lists the
request. If another tab already sent the same command, the server answers 409
with the `already_requested` code and the page shows the command as requested,
not as a failure. Both commands come back once the bot has acted or the request
has expired.

## Bot actions beside Update branch

A Dependabot or Renovate pull request lists Update branch beside the bot's own
`Rebase` action (below), which stays the primary one. A pull request counts as Renovate's
when its author is GitHub's Renovate App (`renovate`, `renovate[bot]`), is an
account named `renovatebot`, or when its head branch starts with `renovate/`,
Renovate's default prefix, whoever the author is. A Forgejo or GitLab instance
can name its Renovate account anything, so if neither default catches it, save
its login as `botAuthors` with `PUT /api/v1/settings`. The Settings page
has no field for it, and saving that page keeps the list. The request changes
only what it sends, so the list can go on its own. `renovateAuthors` and
`renovateRebaseLabel` are the older names of `botAuthors` and `botRebaseLabel`.
You can send back the whole object you read with either name changed: the value
that differs from the saved one wins, and the save is refused only if both
differ from it and from each other. Until you save the list, that
account's pull requests look like a person's. A release-please pull request
does get one, because release-please has no `rebase` command. It only
regenerates its pull request when the release notes change. A release pull
request can therefore fall behind with nothing else to catch it up. When
release-please does regenerate it, it force-pushes the branch, so the merge
commit Update branch adds is overwritten rather than conflicting.

### Dependabot commands

A Dependabot-authored pull request on GitHub instead gets its own pair of
buttons — `Dependabot: Rebase` and `Dependabot: Recreate` — that trigger
Dependabot's own [comment commands](https://docs.github.com/en/code-security/dependabot/working-with-dependabot/managing-pull-requests-for-dependency-updates#managing-dependabot-pull-requests-with-comment-commands)
(`@dependabot rebase` / `@dependabot recreate`) instead of you switching to
the forge to type them yourself. GitHub only — Dependabot doesn't run on
Forgejo.

### Dependabot on the Bots page

On a Bots page row, `Dependabot: Rebase` is the main button and a chevron
beside it, named `More Dependabot actions`, opens a menu with `Dependabot:
Recreate`. The rebase is the common, safe command. Recreate is the heavier
fallback: it rebuilds the pull request and discards any edits made to it, so it
asks first. Choosing it swaps the buttons for `Confirm recreate?` and `Cancel`,
with a line saying what it discards, and only `Confirm recreate?` posts the
comment. Escape, a click elsewhere, `Cancel` and eight seconds without a choice
all cancel it. The pop-up lists `Dependabot: Rebase` and `Dependabot: Recreate`
as separate buttons, and Recreate asks first there too. The menu opens under
the button, so a row on a phone doesn't grow sideways.

### Who Dependabot listens to

Dependabot only honours these commands from a user with push access, and
it ignores GitHub App accounts whatever permissions the App holds.
So when you've connected a GitHub App, the commands go out as you: with your
saved personal access token, or with your linked GitHub account when no token
is saved. With no installation, reads and commands go out as the linked account
and the buttons work. With an App, no saved token and no usable linked account,
both buttons are locked with a reason that names both ways to unlock them, and
the background pass below skips Dependabot pull requests, rather than posting
comments Dependabot would only refuse.

## Updating a branch without a click

A repo with a behind pull request can also be brought up to date without a
click at all, by enabling auto-update-branch for it in Settings. The Update branch
button then stays off that repo's rows, except to flag a conflict, and on a
release-please pull request that has not been switched on itself. The "behind"
reason on Merge says whether the app or you update the branch. For a
Dependabot pull request specifically, that background pass drives the same `@dependabot
rebase` command the manual button does rather than a generic branch update
— and if that `rebase` leaves the pull request's CI failing, follows up with
`@dependabot recreate` on its own, the same way you'd notice the failure
and click Recreate yourself. A Renovate pull request gets the same
treatment as the manual `Renovate: Rebase` button below it — the
body's `rebase-check` checkbox ticked (or the configured `rebase` label when the
body has none) instead of a generic branch update, since that's Renovate's
own rebase/retry trigger, not a comment command.
The repo's setting never reaches a release-please pull request, so nothing
writes to a release branch unless someone switched that pull request on. Until
then the manual Update branch button is the way to catch one up. Switched on,
it follows the same rules as any pull request: a draft is never updated. The
pass doesn't check for a conflict or a run held for approval first, so it asks
the forge, and a generic update the forge refuses, for a merge conflict or a
missing permission, isn't tried again until the pull request changes or an
hour passes, and any other failure waits five minutes, so a stuck pull request
costs one request, not one per refresh.

### The pass budget

The pass has a budget of its own. A refresh waits 30 seconds for the update and
auto-merge calls that follow it, then moves on and cancels the call still in
flight, so a forge that hangs on them can't hold the board at old rows. The
cancelled pass stops there: only the pull request whose call was in flight takes
the five-minute wait, and a cut-off merge shows no failure, since the forge never
answered. The pull requests it hadn't reached are tried on the next refresh.
Only one pass runs at a time. A refresh, or a webhook that brings a passed check,
that finds one still going doesn't lose its writes: they run as soon as it ends,
with a budget of their own. Only the newest waiting snapshot is kept, and the
log says so once, as a warning that names how many it stood in for.

Cancelling relies on the forge client giving up when its context does, as the
HTTP client does. A client that ignores its context keeps the single slot past
the budget, so the queued writes start late and from a snapshot that could
already be stale. The next refresh still publishes, since it doesn't wait for
the slot.

### Updates that auto-merge turns on

Auto-merge turns the update on by itself where it is the only way forward: the
pull request is behind, its base branch requires an up-to-date branch, and
auto-merge is on for it, whether the forge or the dashboard holds it. Neither
switch needs to be on. A draft, a release-please pull request and a conflicting
one are left alone, and switching auto-update off for the pull request wins. A
bot pull request still gets its own rebase.

When an automatic update is refused or fails, the pull request says so under
`autoUpdate.failure`: a `code`, a `reason` to show, `failedAt` and `retryAt`. A
conflict or a missing permission waits an hour and anything else five minutes. A
push to the pull request retries it at once, and so does a push to its base
branch after a conflict. The failure is gone once an update goes through, and
isn't served for a pull request that nothing is going to update.

An app needs GitHub's optional `Workflows` permission to update a branch that
changes workflow files. The pass reads the pull request again after a
permission refusal, and where that's the cause, `reason` says so in the same
words as the Update branch button. Granting the permission doesn't retry at
once: press Update branch, or wait for `retryAt`.

### Limiting rebases to bot pull requests

A repo can also rebase only its bot pull requests. Switch on rebase bots for
it in Settings, Repositories, beside Auto-update, and the background pass
sends a behind Dependabot or Renovate pull request its own rebase, the same
`@dependabot rebase` comment or Renovate rebase label as before, never a generic
branch update. Human, draft and release-please pull requests are left alone.
With both switches on, the rebase-bots switch decides a behind bot pull
request. With only Auto-update on, nothing changes. A choice made on a single
pull request still wins: a bot pull request switched off stays put. The
setting is off by default. `POST /api/v1/repos/rebase-bots/enable` and
`/disable` set it, and `rebaseBots` on each repo in `GET /api/v1/dashboard`
reports it. With a GitHub App installation, no saved personal access token
and no usable linked GitHub account, the switch is locked, for the same reason
the Dependabot buttons are. The lock covers the whole switch, so Renovate pull
requests wait too.

### A choice for one pull request

Each pull request can also have its own say, whatever its repo does. Every
pull request in `GET /api/v1/dashboard` carries its own state under
`autoUpdate`: whether the pass updates it (`enabled`), where that comes from
(`source` is `repo` for the repo's setting, `pullRequest` for a choice made on
this one and `autoMerge` when only a waiting auto-merge turned it on), and, for
a draft, the reason under `unavailable`, because the pass never touches one
however it is switched. A release-please pull request ignores
its repo's setting: `enabled` is true only for a choice made on it, and the
choice is kept while the repo is on.
`POST /api/v1/pull-requests/auto-update` with `enabled` true or false sets it,
so a pull request you are still testing stays put while the rest of the repo
keeps updating, or the other way round for one pull request in a repo that
doesn't update by itself. The dashboard only keeps a choice while it differs
from the repo's setting: choosing what the repo already says, or sending
`enabled` as `null`, hands the pull request back to the repo, so a later
change to the repo's setting reaches it. That includes the repo being
switched to match a choice made earlier: the pull request follows the repo
from then on. The one exception is that an off choice is kept while auto-merge
is on, even though it matches the repo, so auto-merge can't switch updates back
on. The choice is forgotten as soon as the pull request is merged
or closed, so one that reopens follows its repo again. It is also forgotten
once the pull request is no longer open or its repo is no longer tracked, and
a pull request the dashboard doesn't hold is refused. Update branch comes
back on a pull request you have switched off, and goes away on one you have
switched on.

Where an armed pull request is held only because its branch is behind, the
page names what happens next. With the dashboard updating it, the wait reads
"The dashboard will update the branch" and, where only auto-merge turned updates
on, the switch gives that as the reason. For a Dependabot or Renovate pull
request it says the dashboard asks for the update, since the bot can refuse.
Switched off, it reads that the merge is stuck until the branch is updated, and
Update branch is offered. A failed update is named there, with its reason under
the switch.

An agent sets the same choice with the `set_pull_request_auto_update` MCP tool,
which takes `forge`, `fullName`, `number` and `enabled`. It does what the
endpoint does, answers the same refusals, and writes only this app's own
setting, so it sends nothing to a forge. Read the effective value and its
source back from `autoUpdate` on the pull request in `get_dashboard`.

### The pop-up switch

In the details pop-up this is the switch "Update this branch
automatically", just before the buttons: the same switch the rows draw for
Auto-merge, with a track and thumb that say on or off and a name that never
changes. It shows the effective value, and the line under it says whether that
is the repo's setting (and that a change here applies to this pull request
only) or a choice made for this pull request. Changing it saves at once.
"Use the repo's setting" appears only while the pull request has a choice of
its own. On a draft or a release-please pull request the switch is greyed but
still reachable by keyboard, and the line under it gives the reason. A row
carries a small "Auto-update on" or "Auto-update off" marker only where the
choice is the pull request's own.

## Renovate rebase

A Renovate-authored pull request, on either forge, gets a `Renovate:
Rebase` button that ticks the `rebase-check` checkbox in the pull request's
body, which every Renovate pull request carries and which needs no setup on
the repo. Renovate doesn't read comments as commands, so the checkbox and a
label are its only rebase/retry triggers. The dashboard edits that one
character and leaves the rest of the body alone. If the box is already
ticked the button answers `already_requested` and changes nothing. A body
with no checkbox falls back to adding the configured `rebase` label
(Settings' own `Renovate rebase label` field, described earlier). On Forgejo
that label has to already exist on the repo (its labels API takes an
existing label's ID, not an arbitrary name); the button reports that plainly
instead of silently doing nothing if it doesn't.

## The CI pill and its panel

On a pull request with any CI reported, the CI pill is a button that opens
a panel listing every individual job/check against its head commit —
status, name, and a link to that job's own page on the forge — instead of
only the pill's own summary. (Filtering by CI state is the quick pills' job.)
Fetched fresh every time the panel opens, not cached, or part of the regular
dashboard refresh. Commit statuses are listed beside the jobs, since the
row counts them too. On GitHub a status with the name of a check run and the
same outcome (passed, failed or still going) is the same job reported twice and
is listed once; where the two disagree, both are listed. A commit with no check
run or Actions job lists its statuses alone. If GitHub's statuses can't be read
for a commit with check runs, the panel still lists those runs, with any
statuses it had read before the failure.

### Progress while running

While a pipeline is running, the pill also says how far it is: the word
Running, then a count for each state that has any, in the order passed, running,
waiting, failed, then unknown, each with its own glyph. A state with no checks
is left out. An unknown check is one in a state the server cannot grade, such
as a status or conclusion the forge added later: it is not a failure and not a
wait, and a pipeline that would read passed does not while one is present.
In the pipeline dialog an unknown check names the word the forge sent, beside
the label and in its tooltip, so you can tell what it was. A forge that sent
no word shows the label alone.
A pull request whose only odd check is unknown is pending, so the Running
quick filter lists it; there is no filter of its own. On a
phone the word goes and the counts stay. The server tallies the counts from
what it already reads to work out the CI state, so on GitHub they cost no extra
request, and a pull request that has none keeps the plain pill. A cancelled job
and a run held for approval are not failures while others still run, so they
have counts of their own, on a pull request and a default branch alike, and the
counts add up to the jobs the pipeline lists in every mix. On Forgejo a job left
blocked in a run that has already failed, which nothing will start, is counted
as not started: it is no wait, so it isn't waiting, and no failure, so a failed
pull request stays failed. The pill words it "not started" and draws it with a
dashed ring after the waiting count.
On Forgejo a held job is not told from a waiting one, so it stays
in the waiting count. Its statuses only say pending, so when any are pending the
server also reads the jobs of the runs on the commit that are running (one call
for the runs, one for each of them, read side by side, at most eight at once),
and the jobs in progress show as running. A queued or blocked run isn't read, a
running pull request run (any `pull_request` event) leaves the running push run
out so no job counts twice, and a commit with no pending check makes no extra
call. Runs are matched to the commit ignoring the case of its SHA.

### Cancelled

A pull request whose only trouble is a cancelled job reads Cancelled: the same
word and grey pill a main branch uses, and the word the pipeline panel gives the
job. Nothing broke, so it is not Failed. On GitHub, whose combined state calls a
cancelled run a failure, the server reads the rollup itself: with no failed or
timed-out check, no failed status, no run held for approval and nothing running,
the row's `ci` is `cancelled`, `checks.failed` is 0 and `checks.cancelled`
counts the cancelled runs. A real failure beside it stays Failed, and a
cancelled run beside one still going stays Running; either way the cancelled
runs are counted in `checks.cancelled` beside the others. The pill says how far
the run got, drawn like the Failed, Passed and Running pills: the word
`Cancelled`, then a count for each state that has any, each with its glyph,
usually passed and cancelled. Skipped checks are counted apart from passed ones,
and jobs not started have their own count. On a phone the word goes and the
counts stay, as on a Running pill (a Passed or Failed pill on a pull request row
keeps its word). Its accessible name reads `Cancelled 4 9: 4 passed, 9
cancelled out of 13 checks.`, where the total is every check the pill counts.
The branch pill stays the word alone; the count is in `checks.cancelled`.

### Cancelled runs that a later run replaced

On GitHub, a cancelled run that a later run replaced doesn't count at all. Two
events a few seconds apart can start one workflow twice, and a concurrency group
cancels the first run. When a later run of the same workflow, started by the same
event, has a check of the same name that passed, failed or is still going, the
row and the pipeline panel leave the cancelled one out, and the row reads
whatever the later one does. A later check that was skipped or ended neutral
tested nothing, so the row stays Cancelled. A check of the same name from another
workflow file, or from a run another event started, replaces nothing either.

Later means a higher run number, or a later attempt of the same run, so a rerun
of an older run that ends cancelled is left out too. The server looks at the
head's first 100 checks. The panel can still list a cancelled job the row leaves
out when the token can't read Actions, or while the later run is held as waiting
or pending.

A Cancelled row is not in the Failing
pill or the Failed number of the menu pill, and it is not a pass either, so
Ready, Merge and auto-merge still wait for a run to pass. Forgejo records a
cancelled job as a failure status, and the server leaves those out of the failed
count and counts them as cancelled. When that leaves no failed check and nothing
waiting, the row reads Cancelled too, with `checks.cancelled` counting the
cancelled jobs beside the jobs that passed before the stop. A run that was
re-run and passed has no failure statuses left, so it reads Passed. The page
folds the jobs the panel lists the way a branch does, and the row follows the
panel: a cancelled job beside one still going is Running, beside a real failure
it is Failed, and beside passed jobs alone it is Cancelled, counting how many of
them passed and how many were cancelled. Close the panel and the row goes back
to what the server sent.

### Pill size

The CI pill is one fixed-size pill, the same width and height in every state, so
a refresh never moves its neighbours. It shows a word and, while a run goes, one
count inside it after the word ("Running 6/36"), in the same colours. The pill
fills from the left as checks finish: "Running 12/44" is filled by 12 of 44. A
finished pill is filled whole and shows the word alone, "Passed" or "Failed". A
failure with checks still going says "Failing" and keeps its running marker. A
pass of only skipped checks says "Skipped" and is not filled, a cancelled run
keeps its word and is not filled, and a run held for approval says "Approval",
with the whole phrase in its accessible name. A forge that reports queued jobs
says "Queued" while nothing has started. A pull request with `queuedOnly` says
it from the first read, on its row, on the issue pills that close it and in the
milestone dialog, before any of its jobs are read. The pill has no tooltip, so
nothing depends on hovering: its accessible name carries the same facts in
words, "Running. 12 of 44 checks done", and a screen reader still hears one
button. The same pill is on the Bots page, the issue rows and Main branches. A
tap anywhere on a pill that has checks opens the pipeline panel.

### Skipped checks

A skipped check is never said to have passed or run. Four skipped among 44 read
"40 checks passed, 4 skipped" on a pass and "4 of 40 checks failed, 4 skipped"
on a finished failure. While a run goes, "12 of 40 checks done" leaves them out
of both numbers: a skipped check never runs.

### Branch protection

Where branch protection also holds the merge, the row's status line says
"Blocked, the only run was cancelled" beside the Cancelled pill, because the
merge really is blocked and the line says how to clear it. Dependabot's
recreate-on-failure watch treats a cancelled-only head as not failed: it keeps
waiting, and recreates the pull request only if a real failure follows.

On GitHub, the pill stays pending while a check that branch protection or a
ruleset requires hasn't finished. GitHub's combined status only counts checks
that exist, and can read as passed for a moment after a push while the rest of
the pipeline is still queued, so a pull request with one of five required
checks reported would read as passed. A required check that is queued or
running counts as not finished. The same goes for the moment before GitHub has
created any check at all, which is common on a pull request that was just opened
or pushed: it reads pending and Merge says it waits for the checks. The server
looks the required checks up only when GitHub blocks the pull request and its
combined status says success or it has no check.

For classic branch protection the server reads the protection settings, which
needs admin on the repository. Without admin, it reads the branch instead, which
names the same required checks to anyone who can read the repository. Only when
neither can be read does the server fall back to what GitHub reports on the pull
request itself. A pull request whose combined status is success and whose merge
state is `BLOCKED`, that isn't a draft and has no review outstanding
(`REVIEW_REQUIRED` or `CHANGES_REQUESTED`), then reads pending: a required check
is the only thing left that can block it. The limit: GitHub also reports
`BLOCKED` for a merge queue, code owners whose review shows no decision, and
unresolved conversations. Such a pull request reads pending, not passed, until
GitHub stops blocking it. The next refresh asks again, so the pill follows
GitHub as soon as the merge state changes. A pull request with no check at all
is never guessed at, since a repository may have no CI.

### Right after a push

Just after a push, a response from GitHub can briefly show the new head beside
the finished checks of the previous commit. The server reads the id of the
commit the checks belong to, and when it isn't the head of the pull request the
pill stays pending until they agree.

## Failed check output

A check that failed or timed out, and has an excerpt or a job to read, also
has a `Copy output` button under it. A cancelled check doesn't. The button copies
the whole log of the job, or the last 256 KB of it when the log is longer, and
the excerpt alone when the log can't be read; the status line beside the button
says which of these it copied. A log the forge doesn't send within 30 seconds
counts as one that can't be read. Pressing the button again within a minute
reuses the log it read; after that it reads the log again, since a read just
after a job finished can miss lines. Where the browser refuses every way of copying,
the log is put in a text field, selected, for the
person to copy by hand. With a mouse (`(hover: hover) and (pointer: fine)`) the
status line says to press Ctrl+C (Cmd+C on a Mac), and otherwise to touch and
hold the text and choose Copy.

A failed check's excerpt is drawn by the same log view as its full output:
numbered lines, a copy button per line, formatted lines, the `Timestamps` and
`Wrap lines` switches. A failed or timed-out check with a job has `Open full
log` as its main action, which reads the log and opens it in the wide dialog
described below; any other log has `Expand` beside the switches instead. Every
view of a log opens at its first error line, with a few lines above it, and says
"First error on line N. M error lines." With no error line it opens at the end.
Opening the full output swaps the text in
that view, and the switches keep their setting. While the output is open and
loaded, the `Copy output` button under the excerpt is hidden, since the view
has one `Copy` button of its own (named "Copy output: {check}"). The `Failed
step` line stays. While the output is loading or failed to load, the excerpt
and its button stay, and a failure says so beside a link to the job. A check
with no job shows its excerpt in the same view, with no toggle.

### Opening output again

Opening the output of a job that finished more than 30 seconds ago a second time
costs no forge request: the server keeps its log in memory (up to 32 MB, the
least recently opened going first), named by the job and its finish time, and by
its attempt where the page sends one, so a rerun reads afresh. A running job's
log is never kept, and neither is a read that failed. The browser still asks
each time (`Cache-Control: no-store`). The finish time is the page's own word,
since the server has no per-job record to check it against. A made-up time for a
running job keeps its partial log under that key only, which no other open
uses.

### Output controls

A row's controls sit in one row at its right edge: the text `Show output` or
`Hide output` with a chevron, then `Copy` and `Open job` as 44-pixel icon buttons.
Their accessible names start with their words ("Copy output: {check}", "Open
job on {forge} (opens in a new tab): {check}"). In the open output each line
is read for its level and carries a cue beside colour: the `Error` or `Warning`
label with a solid or dashed left border, a rule under a step header
(`##[group]`, `---`, `+++`), and its time of day dimmed when it starts with an
ISO timestamp. Colour escape codes are removed. Copy still copies the log as
the forge sent it.

Every line is numbered, with a hairline between lines, and a wrapped line hangs
under its first character (a token longer than the row breaks instead of
touching the edge). The number is a button named "Copy line N" that puts just
that line's text on the clipboard: no number, no time, no `Error` label. The
number stays on screen, with a check beside it, and a toast and a polite live
region say "Line N copied", for about two seconds. The numbers are one tab stop;
the arrow keys, Home, End and Page Up and Down move between them. A
`Timestamps` switch shows or hides the times, off by default at 600px and
narrower. Its focus ring covers the number cell, not the row. A time shows to
the millisecond, so a longer fraction is trimmed on screen (the copied text is
the line's own, as shown, without `##[error]` or `##[group]` markers). An empty
line copies nothing and says "Line N is empty", with no check. A toast never
shows empty, and a copy that hangs still lets it go after two seconds. In
forced colours the copied row gets an outline in the system highlight.

Beside `Timestamps`, a `Wrap lines` switch (on by default) lets a long line keep
its length: off, the one log area scrolls sideways. `Expand`, or `Open full
log`, opens the log in a wide modal dialog, up to 960px, titled with the check
name. It shows the same log with both switches, `Copy log`, `Close` and `Open
run on {forge}`. Escape, `Close` and the header's close button shut it and give
focus back to the button that opened it, and so does a click in the backdrop. A
click in the margins around the log, or a text selection released there, does
not. Tab stays inside it and the page behind is inert. The panel stays 420px
wide with its scroll position, and the two switches are one setting for both, so
a change in the dialog is still there in the panel. The log is the only scroll
area in the dialog, except on a screen under 480px tall (a phone on its side,
text at 400%), where the dialog scrolls as one.

### Failed GitHub jobs

On GitHub, each failed Actions job also carries how long it ran, the step that
failed and an excerpt: up to 20 lines of its log as plain text, with
timestamps and colour codes removed, capped at 2,000 characters. The lines lead
up to the runner's last error before clean-up, or its last one anywhere if only
the clean-up failed, with the rest of a multi-line error after it. A log with no
error line ends where the clean-up starts. Only the last
64 KB of a log is read, so an error further back than that is missed. Those
cost up to three extra requests per failed job (at most five jobs), made only
when the panel opens. A check that isn't an Actions job, or a log the token
can't read or that has expired, shows without them, and keeps its link.

### Failed Forgejo jobs

On Forgejo, a failed job carries the same kind of excerpt, but no failed step.
A finished job's start and finish come from its steps, which the list reads one
job at a time, at most 20 jobs a list and for up to five seconds, so a long
pipeline fills in over the next opens; a running job, and one that never ran,
shows none. The checks list reads no log, and a failed check shows with its
link. The panel then asks
for the excerpts of the newest five failed jobs, one after another, and fills
each in as it lands, announcing it politely to a screen reader ("Log excerpt
loaded for test."). That is one request per failed job (retries come out of the
same five), each given 15 seconds, made only when the panel is open and the
person is about to look at the check, through `GET /api/v1/checks/log` with
`excerpt=true`. A log with text is read once per finished job and kept, so a
branch that stays red costs no more reads. A log that can't be read, or that is
missing, is not asked for again for a minute, and an empty log, which is
usually one the runner has not flushed yet, for ten seconds. A read that comes
back empty is asked for again by the panel after 15 seconds, at most twice
more, while it stays open, so the excerpt of a job that just failed appears
when its log lands. A read that failed is not asked for again by the panel,
since the server would answer it with nothing for the minute. A job with no log
address shows without an excerpt and costs no read; the other jobs still get
theirs. A token that is refused, or a forge that limits requests, stops the
rest of the panel's reads and every retry. The five reads are a budget for one
time the panel is open, and the retries spend from it: each job's first read
and each retry takes one of the five, so an open never makes a sixth read, and
with five failed jobs there is no room left to retry. A failed job that appears
later takes only the places left, and a rerun of a job already read takes a
place of its own. An excerpt of a job with no finish time is kept for a minute
only. Whether a log has settled is judged by comparing the forge's finish time
with this machine's clock, so the two are assumed to agree to within the settle
delay of 30 seconds. A job whose log can't be read keeps its link and shows
without an excerpt. A Forgejo too old to serve job logs answers those reads
with a bare 404 that carries none of its own error body; the request log
records that as an error rather than as a pruned log, so the gap stays visible
there. The API stats page counts requests only and doesn't show outcomes.

## Rerun failed checks

A pull request whose CI is failing also offers `Rerun failed checks` at the top
of that panel on both GitHub and Forgejo. It reruns only the failed jobs of each
workflow run on the head commit, and a job that passed isn't started again. On
Forgejo 17 and later that takes one extra read per failed run to list its jobs,
then one request per failed job. A run with both a failed and a cancelled job
reads as cancelled there, so the jobs of each cancelled run that can still count
are read too, and a failed one is restarted. So are the jobs of each run still
running or waiting, which Forgejo grades by its unfinished jobs ahead of a
failed one; a run with no failed job isn't touched, and the jobs still going
aren't asked for. A cancelled job isn't asked for. Forgejo restarts the jobs
that need a rerun job along with it, so a job that passed, was cancelled or is
still going but waits on a failed one goes again too, a going one after Forgejo
cancels it. Forgejo's job rerun also marks all the run's artifacts for deletion,
so any job of that run, including the one rerun, can fail to download one an
earlier job uploaded. On Forgejo, a failed job that a newer run of the same
workflow and event has since passed is left out of the panel and not restarted,
even when that run was partly cancelled. It stays in these cases: a commit status
still points at it; it was run again, and failed, after the newer run had
finished (a job rerun inside a run that was still going isn't always noticed);
the commit's statuses can't be read in full; or, when the newer run was partly
cancelled, two jobs of one run share its name.
It answers when the forge has queued them: the button says "Rerun queued" and
the status line says only that the new results show after the next refresh. The
button stays pending and reads "Rerun queued" in the panel and in
the pull request's detail view, until the pull request stops reading failed, is
updated, or ten minutes pass, so the same rerun can't be queued twice. A
refused rerun isn't held and leaves its failure line in the detail view. It
needs write access to Actions: the `repo` scope on a classic
token, Actions (read and write) on a fine-grained token, or Actions (Read and
write) on a GitHub App. A permission added to an App that is already installed
does nothing until the owner accepts it on the installation's page. When the
forge refuses (no permission, a run too old or already running), the panel shows
its reason and the button stays for another try.
The button carries the number of checks it reruns ("Rerun failed checks (2)")
and a line before it gives the same count: `2 failed checks will rerun on
GitHub.` The count covers the failed or timed-out checks in the panel that name
a workflow run, and the line adds "1 can't be rerun from here." for the ones
that don't. With none to rerun there is no button, only a line: "The failed
check can't be rerun from here." for one, "None of the 2 failed checks can be
rerun from here." for more. The count promises only what the panel shows; the
forge can still refuse. Where the button is locked or the forge has no rerun
route, the line isn't drawn.
A failed check that isn't an Actions job, such as an external CI, can't be
rerun and is skipped; a pull request with nothing left to rerun answers "no
failed job to rerun" (`POST /api/v1/pull-requests/rerun-checks`, listed as
`rerun_checks` in `allowedActions`).

### Forgejo versions

Forgejo added the rerun routes in version 17. Versions 7 to 16 have none,
so on those the dashboard reads the instance's version in the background on its
first refresh and draws no button: the button in the details dialog is
unavailable and the panel prints "This Forgejo is older than version 17 and has
no way
to
rerun checks. Rerun them on the forge." No rerun request is sent to the forge,
and the version is checked before the pull request or its runs are looked up,
so a missing route is the reason you see and not "no failed job to rerun". An
answer that blocks is read again after an hour, and a click reads it again at
once when it has gone stale, so an upgraded instance works without a restart.
When the version can't be read, or isn't a number, it is tried again after
half a minute, the button is drawn and the forge decides. A version below 7 is
left to the forge too, because a Gitea numbers itself that way. Where the forge
decides, a 404 can mean the route doesn't exist there or that the run is gone
or the token can't see the repository, so the panel names neither a forge nor
a version: "The forge couldn't find that run, job, or pull request. It may not
support rerunning checks from here, or the token can't see this repository." On
a default branch, where no pull request is looked up, the sentence reads "run or
job". A block that has gone stale is lifted if the read fails, not kept.

### Partial restarts

Forgejo restarts one job per request, so a refusal can come after earlier jobs
already went. The panel then says which: for example "Restarted build. Did not
restart test, lint and the failed jobs of 1 other run." Rerunning again starts
only what is still failed. When the jobs can't be read again after a restart,
the panel can't say which others went, so it says they may have restarted with
the one that did. When a request gets no answer at all, the forge may have
queued that job and the others that need it. That covers a timeout, a reset, a
handshake that timed out, a cancelled wait, a gateway error (502, 503 or 504)
and a success whose body couldn't be read: anything else with no clear answer
counts as possibly restarted. The panel then says that job may have restarted,
and so may the other failed jobs of its run, instead of listing them as not
restarted. This holds for the first job too. Only a request that provably never
reached the forge (a refused connection or proxy, a name that doesn't resolve,
a rejected certificate) did nothing and is listed as not restarted. The panel
leaves out "Try again in a moment" beside such a note, since jobs may already
be running, whether the forge went quiet or answered with a gateway or server
error. When nothing could have restarted, such as a refused connection, the
advice stays: "The forge didn't answer. Try again in a moment. Restarted build.
Did not restart test." A refusal of the first job says nothing of the kind,
because nothing restarted.

### Blocked reruns

`rerun_checks` still appears in `allowedActions` for a blocked
Forgejo, listed blocked with the code `rerun_unsupported` and the sentence as
its `message`. A click answers 409 with the same
sentence and the code `rerun_unsupported`. The block is per forge kind: with a
Forgejo 16 and a Forgejo 17 configured side by side, the button stays until
both lack the route, and the 409 answers clicking it on the older one.

The page reads that block from the row's own `rerun_checks` entry, and no longer
from forge health. A code it doesn't know, or `forge_unreachable`, is not this
block. The Main branches page has no actions on its rows, so it learns of the
block from the 409: the refusal's sentence shows and the button goes.

### Dependabot commands that are blocked

The same holds for the Dependabot commands. On a GitHub App with no saved
personal token, a Dependabot pull request's `bot_rebase` and `bot_recreate` are
listed blocked with the code `dependabot_unavailable` and the reason as
`message`. The page reads the entry's block: the row's
buttons and the bulk rebase lock from it. The repositories settings have no
pull request of their own, so they read the forge's own entry in
`GET /api/v1/dashboard`, whose `blocks` is an array of `{code, message}`
carrying the same `dependabot_unavailable` code and message. The switch locks
the same with or without a Dependabot pull request on the board. Each host
carries its own, it follows the credential and not whether the forge answers,
so an unreachable forge still carries it, and it is omitted when commands work.
The page reads an absent or empty `blocks` as no block and ignores a code it
doesn't know, so a newer server never locks a switch by surprise.
A click on a blocked host answers 409 with the same code. Like the
rerun block, the board's block holds only when every host of the kind is
blocked.

### Cancelling a run

While a pull request has a check running or waiting, even beside one that
already failed, the same panel offers `Cancel run: <workflow>` for each workflow
run that still has a queued or running job on both GitHub and Forgejo. With
more than one such run, each button names its run: the workflow, plus the
forge's run number (`Cancel run: ci #614`) when two runs share a workflow or a
run has no name. A lone run whose forge gave no name reads plain `Cancel run`.
On Forgejo a queued run (`waiting`, `blocked` or `unknown`) counts too, even
before it has any job: it appears as one check named for its workflow, so a push
that queued many runs can be stopped from the panel. A finished run is never
offered.
Neither forge can stop one job of a running workflow, so the unit is the run:
the confirm step names the whole run and the unfinished jobs that stop with it
(a Forgejo run whose jobs can't be read says it stops everything still going in
it), and nothing is sent until you press `Yes, cancel run`. `Keep running` sends
nothing. When the forge accepts, the panel says "Cancelling" and reads the
checks again every few seconds until the run has stopped, then says it was
cancelled. If the run is still going after eight reads, the panel says so, and
the button comes back; if no read came back, it says it couldn't check. When the
forge refuses (the token can't write to Actions, the run already finished, a
Forgejo too old to have the cancel route, a rate limit), the panel shows the
forge's own reason and draws no button for that run. A refused permission also
removes the button from every run of that repository for five minutes, so a
fixed token works without a reload. It needs the same write access to Actions as
the rerun. A job that isn't an Actions job, such as an external CI, belongs to
no run and has no button, though a pull request with only an external CI running
still lists `cancel_run`, since the list can't tell the two apart. A Forgejo
external CI that reports a pending commit status counts the same way. A Forgejo
too old to have the cancel route answers with a 404, which reads the same as a
run that is gone, so the panel shows that reason and doesn't lock. A cancel is
never queued for a rate-limit reset: by then the run may be a different one,
started by a newer push, and a cancel can't be undone (`POST
/api/v1/checks/cancel-run` with `{forge, fullName, runId, number}`, where
`number` is the pull request, listed as `cancel_run` in `allowedActions`).
A job of a workflow run carries that run, so a finished job says which run it
came from. On GitHub the run's id is in the job's page address and costs
nothing. Its name and number come from the runs for that commit, which the checks
list reads extra. While some check is running or queued it reads the queued workflow
runs, the running ones, and the jobs of each: three reads for a commit with one
active run, and the same three again on every re-read after a cancel. When a
finished job names a run those reads didn't list, it also reads the completed
runs for that commit, once however many jobs there are. So a finished GitHub pipeline
costs one extra read each time its list is read, and a pipeline with a running
check costs up to four. A failed lookup leaves the run's name and number empty
and the list intact, and the run id still lets the panel offer the cancel. The
panel doesn't claim a run has finished or stopped until it sees the run's own
jobs finish.

## Groups in the pipeline panel

The panel groups checks by status, in this order: `Needs attention`,
`Running`, `Queued`, `Passed`, `Cancelled`, `Skipped`. A group with no check
isn't drawn. `Needs attention` holds failed and timed out checks, any state the
dashboard doesn't know, and a required check that is waiting for approval or
hasn't reported. An advisory one in either of those two states sits under
`Queued`. Skipped checks are hidden until you turn on `Show skipped`, which the
tab remembers. While some check needs attention, is running or is queued,
`Passed` is folded behind a button. Jobs that share a name also show their
workflow. A check that changes group on a live update moves there, and keyboard
focus stays with it.

When the forge says which checks the base branch's protection requires, those
carry a `Required` tag and come first in their group, with a required check
that is holding the merge also flagged `Blocking`. GitHub's classic required
status checks and its rulesets are both read, and Forgejo's
`status_check_contexts` patterns. Reading branch protection needs more
permission than listing checks. On GitHub, a token without admin gets the
classic required checks from the branch itself, which read access is enough
for. Forgejo has no such fallback and needs admin. When the branch can't be
read either, on Forgejo with a token that isn't an admin's, or for a check the
dashboard can't match to a protection entry, the check carries no tag rather
than being guessed advisory (the pill has its own fallback, described earlier).
A Forgejo Actions job is only marked required when a pattern matches its job
name or its workflow-file context; it is never marked advisory.

Each check's state has its own glyph inside a tinted pill, so states differ
by shape and word, not colour alone. Passed is a check in a circle, Failed and
Timed out a cross, Running an amber spinning arc (a still clock under reduced
motion), Queued an hourglass in a dashed blue ring, Waiting for approval a pause
sign in a ring (the row's pill draws the same one), Skipped a slashed circle in
the quietest weight, and Cancelled a stop square in a circle.

## Where the bulk actions sit

`Update all`, `Rerun failed checks` and `Rebase all` follow one rule. Each is a
secondary button (white fill, accent border and accent text) inside the card
header's controls block, after the live control and before the count, with a
divider between the buttons and the count. There is no strip under the header.
The count is in each label, so the accessible name is the visible text. While a
run is under way the same button reads `Updating 2 of 4` (or `Rerunning`,
`Rebasing`) with a spinner, at the idle width and in full-contrast text. On a
phone or small screen (760px and narrower) the live control and the count come
first, then each button runs full width and 44px high, one per line, so a label
never has to be shortened. A button that appears there adds its line to the
header. A phone held sideways (440px high or less) is the exception: the
buttons sit side by side on the controls' line at 30px, so a list row still
shows on the first screen. The Hidden toggle comes before the buttons in the
page and on the screen, so Tab walks the header in the order you read it. On a
desktop the buttons are 30px high and the header keeps its height whether they
show or not.
Only `Rebase all` can be shown yet unavailable: bots are behind but none can be
asked. It then goes grey with a dashed border, still readable (text 4.5:1,
border 3:1), and the dialog won't open. A run in progress keeps the accent and
full contrast. The confirm dialog carries the scope in the title, such as
`Update 2 pull requests?`, and the confirm button repeats it.

## How wide a bulk action runs

A bulk action sends one request per pull request, a few at a time rather than
one after another, so a page of rows is done in seconds. Each forge's rows run
on a pool of their own, fixed at 2, so two forges never share one and a burst
of concurrent writes never forms. GitHub's secondary limits and a Forgejo
server's own limits can refuse such a burst. The page names no forge to pick a
width. Settings has no control for it yet.

The page looks at the forge before each request starts, from the latest
snapshot:

- A forge that can't be asked, or whose REST budget is spent, gets no new
  request. When the budget is spent, its unsent rows are queued for the reset
  if the action can be queued (Update branch, or the row's own bot rebase), and
  the status line says how many were queued. A rerun can't be queued, and a
  forge that is down has nothing to wait for. Those rows are only counted.
- A budget graded low runs one request at a time until it recovers, so the last
  of it isn't spent on a burst.
- A request already out when the forge says stop is allowed to finish, and no
  other starts. A row answered as rate limited stops its forge at once, without
  waiting for the next snapshot: the forge's unsent rows are held and queued
  like any other held rows, and the other forges keep going. A request that
  went out alongside it still finishes.

Each row keeps its own outcome: a failure on one doesn't stop the rest, and the
summary counts it. A row asked for by hand while the run is going is never
sent twice.

## Asking every out-of-date bot to catch up

The Bots page header has a `Rebase all` button for the whole list. It counts
the pull requests the filters leave that are behind their base and offer a
rebase, so `Rebase all (6)` means six, and a filter that narrows the list
narrows the count. A headline says how many of the listed pull requests are
out of date, for example `6 of 9 are out of date.`, and two chips count what the
button is about: `6 out of date` and `1 failing`. They are visually hidden and
the button reads them through `aria-describedby`, so a screen reader hears them
and the header stays one line. The count of pull requests it can ask is the
button's label, so no chip repeats it. The failing chip counts every listed pull
request the Failing pill counts, up to date or not, so one whose workflow
waits for approval isn't in it. A chip with a zero count is grey.

Pressing it opens a confirm dialog that lists each pull request with its forge.
`Rebase` then asks the bots one pull request after another, through the same
`Dependabot: Rebase` and `Renovate: Rebase` actions the rows use, so nothing is
pushed by the dashboard. The button reads `Rebasing 3 of 6` as it goes. A
request the forge refuses shows its reason on its own row, with that row's
retry, and the others carry on.

A row you ask by hand while the run is going, before the run reaches it, is
skipped, even if your request failed. `Dependabot: Rebase`, `Dependabot:
Recreate` and `Renovate: Rebase` all count. The message at the end counts only
what the run itself asked for.

An empty pull request isn't counted as out of date. One that is out of date but
can't be asked is counted in the headline and left out of the button: a rebase
already requested, a Dependabot pull request on a GitHub App with no saved
personal token, a rebase the server blocks, or none offered. When some can be
asked, a line under the headline says how many and why, for example `2 can be
rebased. 1 is left out: Rebase requested.`, in the words the row shows. The
confirm dialog lists the pull requests it rebases, then a `Left out` group
with each one's reason. With nothing left out the group isn't there. When no
pull request can be asked, the button is unavailable.

The button shows only while a listed pull request is out of date. When none is,
because they're all current or a filter hides the ones that aren't, all of it
goes away, chips included, and focus moves to the `All` quick filter if the
button had it. A run that's under way keeps the button until it ends, the button
shows its progress, and the chips keep counting as rows are rebased.

## Updating every out-of-date pull request

The Pull requests page header has the `Update all` button, where the Bots page
has `Rebase all`. It counts the pull requests the filters leave whose `Update
branch` action the server offers and doesn't block, so `Update all (4)` means
four, and a filter that narrows the list narrows the count. The button is the
whole control, with no chip repeating the count. How many pull requests are
listed is the result bar's job, as `6 pull requests` or, under a filter,
`4 of 6 pull requests`. On a phone the button runs full width, as every bulk
action does. Bots have their own page and aren't listed here.

A pull request that the dashboard already updates by itself isn't counted,
listed or updated: one in a repo with automatic branch updates switched on, or
one switched on for itself. A pull request whose forge is out of API budget,
can't be reached or is still starting isn't counted either, since the row draws
no `Update branch` while the forge is read-only and the banner says why. A row
whose `Update branch` a refusal locked, a conflict say, shows a locked `Retry`
and no `Update branch`, so it isn't counted or listed until the lock clears.
`Rebase all` leaves such a row out the same way, with the refusal as its
reason. One switched off for itself, or one a draft or release-please pull
request keeps out of the automatic update, still counts.

Pressing it opens a confirm dialog with a tick box for each pull request, all
ticked, grouped by repository, with `Cancel` focused. Clear a box to leave that
one out. The title and the button count what's ticked, as in `Update 3 pull
requests`, and the button is disabled with nothing ticked. It then updates the
ticked ones one after another, through the same request the row's `Update
branch` sends. The dialog closes as soon as you press it, and focus returns to
the `Update all` button. The button reads `Updating 2 of 4` as it goes. No
request waits on a board refresh. The board refreshes once, when the last one
has been sent. An update the forge refuses shows its reason on its own row and
the others carry on. A screen reader hears `Update requested for 4.` when the
run ends, or `Update requested for 3 of 4. 1 failed.`

A row you update by hand while the run is going, before the run reaches it, is
skipped, even if your update failed. The end message counts only what the run
itself sent, so four ticked rows with one updated by hand end with `Update
requested for 3.`

That line shows on the page until the next run, for `Rebase all` and `Rerun
failed checks` too. A row that worked raises no toast of its own; one that failed
does. When the button goes at the end of a run, focus moves to the line. A merge
the forge had already made leaves focus on the row's title.

Escape, or `Cancel`, before `Update` updates nothing.

The button shows only while a listed pull request can be updated. When none can,
because they're all current or a filter hides the ones that aren't, it
goes away, and focus moves to the `All` quick filter if the button had it. A
run that's under way keeps the button until it ends, and the button shows its
progress.

## Rerunning every failing pull request

Both the Pull requests and the Bots page header have a `Rerun failed checks`
button for the failing pull requests the filters leave, in the header's
controls block (see Where the bulk actions sit). On a desktop it adds no height,
so a row turning red doesn't move the list. The button counts the failing pull
requests it may still rerun, so `Rerun failed checks (3)` means three, and a
filter that narrows the list narrows the count.
The count is a ceiling: the server hasn't looked yet.

The page doesn't guess which failing pull requests have a job to restart: the
list doesn't carry each check's run. It asks the server, and only once the
button is pressed, because every answer costs the forge REST calls and fifty
failing pull requests would cost a hundred or more on each render. The dialog
opens at once and reads `Checking 2 of 5.` while the page asks, one pull
request at a time, `GET /api/v1/pull-requests/rerunnable` with `forge`,
`fullName` and `number`. The server reads what the rerun reads (the failed
check runs on the head commit, or the failed Actions runs on Forgejo) and
restarts nothing. The answer is `{ "rerunnable": true }`, or
`{ "rerunnable": false, "reason": "..." }` when the rerun would answer "no
failed job to rerun". A forge that can't be read keeps its own status, and the
page then leaves that pull request in, so the forge decides when the rerun is
sent. The page remembers an answer until the pull request's `updatedAt` moves,
so a second press asks only about rows it hasn't seen. The probe is never part
of the snapshot or the stream.

A pull request is left out, with its reason, and is never asked about, when:

- the server doesn't offer `rerun_checks` for it, or blocks it (a Forgejo older
  than 17 with no rerun route arrives as that block);
- a rerun is already queued for it;
- its forge is locked: unreachable or out of REST budget (the same reasons the
  row's button shows).

It is also left out when the server answers that it fails on an external CI, or
no job ran: "Failing on an external CI, or no job ran. It can't be rerun from
here."

The dialog then has two groups: `Will rerun (3)` and `Can't rerun (2)`, each
pull request with its forge, repository, number and title, and the left-out ones
with their reason. Cancel is focused. `Rerun` sends the first group one after
another, through the same `POST /api/v1/pull-requests/rerun-checks` the row's
button sends. The button reads `Rerunning 2 of 3` as it goes. A refused rerun
keeps its failure on its row, and the others carry on. When the run ends a
notice that stays until dismissed offers `View details`, which opens the dialog
with each one as `owner/repo #12: reason`. Nothing opens by itself. A screen
reader hears `Rerun queued for 3.` or `Rerun queued for 2 of 3. 1 refused.` when
the run ends.

A row you rerun by hand while the run is going, before the run reaches it, is
skipped. It is left out of the end message and the run's refused list, so a
refusal of your own rerun shows only where any single rerun's does.

The button is there only while a failing pull request could still be rerun:
one the server said yes to, one it couldn't answer for, or one it hasn't been
asked about yet. It is never hidden on a guess. Once every failing pull request
is left out, the button is gone instead of opening a dialog that says so: a
rerun is already queued for each, the forge is locked, `rerun_checks` isn't
offered, or the server answered that nothing ran. The reasons stay where they
were, a queued rerun on the row and the refusal on the row's own `Rerun`
button. The button comes back when a row can be rerun again, for example when
its `updatedAt` moves and the next refresh brings a new head. If the button had
focus when it goes, focus moves to the `All` quick filter. The same happens
with no failing pull request listed.

Pressing the button can still end in a dialog titled `Nothing to rerun`: when
the rows were all still waiting to be asked and every answer comes back "no".
It lists the reasons under `Can't rerun` and has no confirm button. The button
stays while that dialog or a run is open, and goes when it closes.

## Deleting the source branch on merge

`POST /api/v1/pull-requests/merge` can also delete the branch the pull request
came from. Send `deleteBranch: true` with the usual `forge`, `fullName` and
`number`. Without it, or with `false`, nothing changes: the answer is `204` and
the branch stays.

The branch is deleted after the merge succeeds, and never before. With
`deleteBranch` set, the answer is `200` and says what happened to the branch:

```json
{ "branchDeletion": { "outcome": "skipped", "reason": "protected" } }
```

`outcome` is one of:

- `deleted`: the branch is gone. A branch the forge had already removed counts.
- `skipped`: the branch was left alone on purpose. `reason` is `fork` (the
  branch lives in another repository), `default_branch`, `protected`,
  `in_use` (another open pull request in the repository has the branch as its
  head or base, such as a stacked pull request that targets it), or
  `unsupported` (the forge's client can't delete branches).
- `failed`: the forge refused or couldn't be reached.

A skipped or failed deletion never turns a merge into a failure. The pull
request is merged either way, so the caller reads `branchDeletion` to decide
what to tell the person. Auto-merge doesn't delete branches.
