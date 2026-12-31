# Main branches: how the page works

This is the long reference for the Branches page: how it reads, caches and
streams its data. To use the page, start with the short pages instead:

- [Read the Branches page](../read-the-branches-page.md)
- [Filter the Branches page](../filter-the-branches-page.md)
- [Read the advisory dialog](../read-the-advisory-dialog.md)
- [Check advisories on Forgejo](../check-advisories-on-forgejo.md)
- [Fix advisories that can't be read](../fix-advisories-that-cant-be-read.md)
- [Rerun or cancel a branch pipeline](../rerun-or-cancel-a-branch-pipeline.md)

The CI status of every tracked repository's default branch is the first thing
you see: it's the index page, `/`, reached from the **Branches** item, the first
one in the navigation. The item always shows. The page reads
`GET /api/v1/main-branches`, so a broken main shows up without opening each
repo. A repo you ignore for pull requests is left out here and in the badge.
The pull request list is at `/pull-requests.html`.

## What a row shows

Wider than 1103 pixels each row has four columns, lined up as on Pull requests:
repository (with its pills, and its star and fork counts, under the name),
commit, author and date, and CI. At 1103 pixels and below they stack as
repository, commit, then author and date on one line, with CI on the right; at
420 pixels and below CI sits on top. CI is in the same slot the pull request
rows use: a running branch is a state (Running, an amber spinner, a still clock
under reduced motion) and a finished one an outcome (Failed, Passed or
Cancelled), with the same glyphs and colours, so a run turns into its result
without the row moving. A branch with no pipeline is neither, so it gets a quiet
outlined "No pipeline" note instead. The row also shows the repo, led by its
forge's logo (its name is hidden text for a screen reader, and a forge with no
logo keeps a name tag), the branch (a chip, below), the short SHA, subject of
the newest commit, and its author (avatar, bot tag, initial when there is no
avatar, profile link) with how long ago the run finished and how long it ran. A
finished run reads "finished …", an unfinished one, or a commit with no run,
"committed …" ("Running" when an unfinished run has no date). A row with no
commit shows no author. The short SHA links to the commit on its forge, in a new
tab. The button beside it, named "Copy full commit hash" and the short SHA,
copies the whole SHA and says "Copied" once the clipboard has taken it, or
"Couldn't copy" when it can't, on screen and to a screen reader. Both are at
least 24 pixels, and on a phone they are drawn 32 pixels tall with a 44 pixel
tap area. A `#123` in the subject links to that issue or pull request in the
branch's repository, at the same sizes. A click, tap or Enter opens the same
read-only details dialog as elsewhere, which reads the item then, not with the
page, and says so if it can't be loaded; closing it puts focus back on the
number. A modified or middle click opens the forge in a new tab. A number whose
item is closed or merged is struck through, with its underline kept, and a
screen reader says the number, then "merged" or "closed", then the repository
and "open details". The page asks the dashboard once for the numbers on the page
shown, and once more for any a later page or a new commit adds, never one
request for each. The dashboard answers only from what it already holds, so an
item it knows nothing about, an open one, and every number when the request
fails are drawn plain, never as closed. Most numbers in a squash-merge subject
are the pull request that merged, so many read as struck. Another repository's
`owner/repo#123` stays text. While any check is running or waiting, also after
one has failed, the line says "committed" with the commit's age instead. That
line is worded like the other lists' dates ("finished 12 min ago", then the run
time): the age is a `<time>` element holding the exact value, and hovering it or
tabbing to it shows a tip with the exact commit and finish times, which Escape
hides. A GitHub repo with a published release also shows its tag (for example
`v1.2.3`) as a button beside the repo name. It opens the same details dialog as
the Releases page, showing the release's title and notes, with the repository
and tag in its header as one link to the release itself. The notes are read when
the dialog opens, not with the page. Escape or Close puts focus back on the tag.
A screen reader hears it as "Latest release v1.2.3, open details", and on a
phone it is 44 pixels tall. It is a boxed chip, so it isn't underlined; a
pointer over it rings it. A tag too long for the row is cut to one line, with
the whole tag on hover. A repo with no release, or only drafts and
pre-releases, shows no tag.

A branch name, the latest release tag, the tag in "N commits since" and a
deployed version are one **ref chip** (`RefChip`), in the package pill's shape:
a round outline with a faint fill, fixed-width type, 20px tall so a line of text
doesn't grow, with a small icon. The branch gets a branch icon and a screen
reader hears "Branch main"; a tag gets the tag icon; a deployed commit, where no
tag was deployed, has no icon. The latest release tag is the one chip that is a
button: 24px tall, 44px as a tap target on a phone. A long name is cut to one
line inside its chip. The Releases page draws a row's version with the same
chip. The CI checks dialog and the release dialog header show no branch, tag or
version of their own, so they have no chip.
A GitHub
repo with open Dependabot alerts on its default branch also shows a pill with
the count and the highest severity in words, for example "3 advisories,
critical". The pill is a button that opens a [dialog of the
advisories](#advisories-dialog). The severity is the word, so the tint (red for
high and critical, amber for medium, grey for low) is never the only signal. A
repo with none open shows nothing. A repo whose alerts could not be read,
because they are switched off or the credential lacks the permission, is never
shown as zero: unknown is no answer. When every GitHub repo is unknown, one
notice ahead of the list says so and links to [When advisories can't be
read](#when-advisories-cant-be-read), and no row repeats it. When only some are
unknown, those rows carry a small grey dash (read aloud as "Advisories unknown")
and no pill. A repo no source reads shows no pill. A branch whose only trouble
is a cancelled run (a newer push or a person stopped it) reads Cancelled, not
Failed, with a stop glyph; a real failure beside a cancelled run is Failed and
names only the failed job, and a cancelled run beside one still going is
Running. A GitHub branch whose newest commit has workflow runs held until
someone approves them reads "Waiting for approval" with a pause glyph, the same
one the pull request row uses: nothing has run and nothing has failed, and the
pipeline panel lists the held workflows with a link to GitHub's approve button.
A branch with a job the dashboard cannot grade, because the forge reported a
state it has no word for, and nothing failed or still going, reads "Unknown"
with a question-mark glyph in a neutral grey, not Running: nothing says it is
going, and it is not a pass. The pill still counts the passed jobs beside the
unknown one, and a job still going or failed outranks it. A held run beside
check runs that all passed still reads as Passed on a branch, unlike a pull
request row: a branch reads as waiting only when its newest commit has no check
run at all. A held run nobody approves keeps the branch on Waiting for approval
until the next push. A deployment waiting for review is different: the branch
reads "Waiting for approval" even when every listed check passed, because GitHub
can leave the waiting job out of its summary. The page keeps that through the
job list, unless a job failed. A failed row names its first failing jobs. The
status pill is a button, as on the pull request pages: it opens the pipeline
panel, a side panel that lists every job of the branch's newest pipeline with
its state and how long it took, a link to each job, and for a failed job the
step that broke and an excerpt of its log around the failure. On Forgejo the
list reads no log: a failed job's excerpt appears a moment after the panel
opens, for the newest five failed jobs. The panel also links to the run on the
forge, in a new tab; when the jobs belong to several runs, [the same rule as a
pull request's panel](../read-the-pipeline-panel.md) picks one (the newest
failed run, else the newest running, else the newest waiting, else the newest),
except that a failed branch with no failed run among them keeps the link to its
failure. Escape, the close button or a click outside closes it and focus goes
back to the pill, and a screen reader hears the pill as, for example, "Failed.
Open pipeline". The jobs are read from the forge when the panel opens, not from
the page's snapshot, so they are never older than the click, and a read that
fails offers Retry. The pill has the pull request board's colours but is taller
and larger, 32 pixels high on a desktop and 44 on a phone, because this page has
room and the pill is the main control on the row. The "No pipeline" note is
plain, not a button, since there is no pipeline to open.

## Needs you

The header's bell takes its number from `countsByKind.needsYou`: `total`,
`urgent` and `unread`, the lists the server couldn't read. The page shows the
same `unread` list. It is absent until every list has been read once, and
`POST /api/v1/needs-you/refresh` reads them again.

The lines are on their own page, `/needs-you.html`. The secret lines are drawn
from `GET /api/v1/secret-alerts`, which is not
part of the main branches document. It needs a session cookie (an API token
gets `403`), answers `Cache-Control: no-store`, and has no MCP tool or SDK
method. The page reads it when it loads, again on a `needsYou` event on the
dashboard stream, and again after the stream was down or the tab was hidden. The
event carries no data, so no alert is ever on the stream.

Each item carries `hideId`, `hidden` and `hiddenUntil`, and the card hides and
restores it with `POST /api/v1/needs-you/hide` and `/unhide`. The page reads the
lists again after a write. Hiding is the card's alone: the counts on the rows
and the navigation still include hidden items.

The server asks GitHub for open alerts with `hide_secret=true`, keeps only the
number, type, validity, time and link, and holds them in memory for fifteen
minutes. The replies are kept out of the cache of GitHub responses that the
database stores. A `secret_scanning_alert` delivery drops that repository's
answer and sends `needsYou`. It fetches nothing else, since no row holds an
alert. A repository whose read is refused or not found has no alerts. Any other
failed read keeps the last answer and is tried again after five minutes.

The key on the Branches link in the navigation does not read that
endpoint. The snapshot's `countsByKind.leakedSecrets` carries the number of open
alerts as a fact, and the web draws the key from it on every page. Rendering a
snapshot never waits on GitHub: the server holds the last count, reads the
followed repositories in the background when a `secret_scanning_alert`
delivery moves the revision (or after the fifteen minutes above), and
republishes the board when the number changes. A resolved secret clears the key
on the next snapshot, with no timer in the page. A forge without secret
scanning counts 0. MCP never sees the count.

Vulnerability reports follow the same shape through
`GET /api/v1/vulnerability-reports`: session only, `no-store`, no MCP tool or SDK
method, and the same `needsYou` event. The server lists each repository's
advisories in the `triage` state and keeps the id, title, severity, time and
link. It never reads the description. A `repository_advisory` delivery drops
that repository's answer. GitHub sends that event only when a report is
reported or published, so a report that is accepted or closed leaves the list
when the answer expires, within 15 minutes, or on a refresh. It is no longer in
`triage`, so its new state is never shown.

Code scanning alerts follow the same shape through
`GET /api/v1/code-scanning-alerts`: session only, `no-store`, no MCP tool or SDK
method, and the same `needsYou` event. The server lists each repository's open
alerts and keeps the number, rule, severity, time and link. It never reads the
code, the path or the message of a finding. A rule with no security severity
counts as high for an error, medium for a warning and low for a note. A
`code_scanning_alert` delivery drops that repository's answer. A repository
where code scanning isn't set up, or where the `security_events` permission
isn't accepted, has no alerts. Nothing draws these yet: the Security alerts
dialog reads them in a later change.

Push mirrors follow the same shape for Forgejo through `GET /api/v1/push-mirrors`:
session only, `no-store`, no MCP tool or SDK method. Forgejo sends no
webhook for a failing mirror, so no `needsYou` event is sent for it: the page
reads it when it loads and again after the stream was down or the tab was
hidden. The server keeps a good listing for three minutes and a refusal for an
hour, shares overlapping reads of one repository, and lets a requested sync
read past both. The server keeps the mirror's host and a cleaned reason,
never the address or the raw error. A table holds only the repository, the
mirror's name and when it was first seen failing, so the page can say how long.
A recovered mirror's row is deleted at the next read. A refused or missing read
draws nothing for that repository and leaves its row alone.
`POST /api/v1/push-mirrors/sync` syncs every mirror of one repository, then
polls each mirror's last update for ten seconds to say `worksAgain`,
`stillFailing`, `pending` or `notAllowed`. It is session only too, and a
read that failed or a ledger that couldn't be written says `pending`.

## Order and paging

The page orders the rows itself, whatever order the server sends them in, and
the sort select in the list's header picks how. **Latest commit** is the
default. **Status** puts failed first, then running, queued, waiting for
approval, cancelled, unknown, passed and no pipeline, latest commit first within
each. **Repository** goes by
name, then forge. The pick is kept for the next visit, as the filters are, and
**Clear filters** leaves it alone.

The list is drawn in pages of 25 rows, or 10, 50 or 100 from **Per page**, with
the pager under it. A short list has no pager. A count in the list's header reads
"30 repositories", or "3 of 30 repositories" while a filter is on, and the
chips and the navigation count the whole list, not one page. A filter, a
search, a sort or a new page size starts over at page 1. The page size is not
kept. Live job updates go to the rows of the page on screen.

## Filters

The filter bar is laid out like the pull request page's: each group (Status,
Forge and Advisories) on a row of its own, then a row with **Author** and
**Committed**, then a last row with the search box and a **Clear filters**
button at its end. The button is always there. It is disabled, and a screen
reader says so, while every group is at its default, neither Author nor
Committed is set and the search is empty. Once anything is set it turns on, and
pressing it returns every filter and the search to their defaults and puts focus
on the first pill of the bar, since the button turns itself off again. On a
phone the button is a 44px target, and on a narrow screen or at large text it
wraps under the search box instead of squeezing it, so the bar never scrolls
sideways at 320px. The page header does the same: at 400% text on a 320px screen
the title and the live control wrap rather than push the page sideways. So do
the other boards' headers.

### Filters on a phone

On a phone (760px and narrower, or a short window held sideways) the three
groups, Author and Committed are not in the page. A **Filters** button, a 44px
target, sits above the search box and opens the same Filters sheet the pull
request pages use: the filters move into it while it is open, a pick applies at
once, **Show N results** closes it and focus goes back to the button, which
reads "Filters (2)" while two of them are set. The sheet has the same
**Clear filters** button as the page. The search box and the Polling only note
stay in the page. Wider screens keep them inline and draw no button.

### Author and committed

**Author** is the pull request page's control, filtering on who wrote the newest
commit: tick one or more, and a row matching any of them stays. Each author
shows how many rows ticking it would give, and a bot account carries a **bot**
tag in place of `[bot]`. The control is there while the other filters leave a
row with an author to list, or an author is picked. A picked author with no row
left stays at 0, so it can be cleared.

**Committed** keeps rows whose newest commit is under 1 hour, 24 hours, 7 days
or 30 days old. A row with no commit time is in none of them. A range is offered
only when a row would show under it, and the picked one always stays. With no
range to offer and none picked, the select is not drawn.

### Pills and counts

The filter groups (Status, Forge and Advisories) are drawn with the shared
filter pill: 32 pixels high, outlined, the accent tint when pressed, a visible
group label and a count in every pill. In the phone's sheet the drawn pill stays
32 pixels and the 12 pixels around it count toward the tap, 44 in all. In forced-colours
mode a pressed pill gets a thick border. The status pills (All, Failing,
Passing, Running, Queued, Cancelled, Waiting for approval, Unknown, No
pipeline) keep their filter names, like the quick pills on the pull request
board, and carry a count the page works out from its rows. Queued keeps the rows
whose `queuedOnly` is true, and Running leaves them out, so a branch is under
one of the two. The menu pill for Branches still counts both as running.

A pill's count is the number of rows choosing it would show. So the status
pills count what the forge, the advisories choice, the search and **Polling
only** keep, "All" included, and the forge and advisories pills do the same
with the others. A group's own choice never narrows its own counts, so you can
still see what switching would show.

The Branches item in the navigation draws the status counts over every branch,
whatever the filter, the unknown ones with the question-mark glyph and an
"unknown" in its spoken name. A status pill that no row would show under, given
the search and the other pills, is dimmed, says why and can still be pressed;
the one that is active is never dimmed. A forge pill that no row would show
under is dimmed the same way and can still be pressed, and the Forge group is
left out only when one forge is configured. See [Choices with no
results](pull-request-pages.md#choices-with-no-results). The forge group and a
search box narrow the list further; search (**Search repos, commit messages,
authors, jobs**) matches the repo, branch, commit, author, and failing job
names. Once the box holds text, a **Clear search** button appears inside it,
and Escape with focus inside the box does the same: both empty the search
alone, leave the other filters as they are, and keep focus inside the box. On a
phone the button is a 44px target. The filter is saved with the other pages'
filters, in the shared filter cookie and in the copy on the server, so it is
still set after a reload and in another browser.

### Unreleased work

`unreleased` on a branch holds the number of commits on the default branch since
the latest release, and the commit time of the oldest. It's left out when
nothing is ahead, when there is no release, and on Forgejo. The tag is the
row's latest release, and the release pull request comes from the pull requests
the page already has.

GitHub is asked to compare the two only when the tag's commit differs from the
branch head, and the answer is kept until either one moves, so opening the page
costs no forge request. The cache is in memory: after a restart each such repo
is compared once again. A push or a release delivery refreshes the repo and so
the count. The oldest commit's age is shown up to 250 commits.

The comparison starts from the commit the tag names, not the tag, so a moved
tag can't change what is asked. When it can't be made (a server error, a rate
limit) the row keeps the last count read for that release, or carries
`unknown: true` with no count when there is none. The page then says the
commits couldn't be counted, and the filter leaves the row out. A rate limit
also stops the rest of the comparisons in that refresh. A refusal (a 403 that isn't
a rate limit, or a 404) is remembered for an hour and the row shows nothing
meanwhile, since a lifted scope or a restored tag should show without a
restart.

The **Release** group (**Any**, **Unreleased work** and **Failed deployment**)
works like the Alerts group. It's always drawn, and a pick is dimmed while
no row would show under it. **Failed deployment** keeps the rows with a failed
entry in `deployments`.

### Deployed

`deployments` on a branch holds the newest finished deployment of each
environment: its state (`success` or `failed`), the tag when a tag was
deployed, the short commit, when it finished and a link to the log. A failed one
also carries `live`, the earlier successful deployment, so the row can say what
is still running. Environments are ordered failed first, then by name, and
capped at ten. Unfinished and abandoned deployments are skipped, so a retry
leaves a failure where it is. A torn-down environment is left out: its newest
deployment is destroyed, or inactive with none left active. Inactive doesn't
tear one down when a newer deployment was abandoned. A success names what is
live: the newest deployment still active, or failing that the newest replaced
one that had succeeded. GitHub calls a deployment inactive whether or not it
ever succeeded, so one with no success status is passed over.

GitHub only. It is read with one batched GraphQL query per refresh, kept for
five minutes per repo, so a refresh with nothing stale makes no request. It is
a query of its own, not part of the repos query, because a repo without the
permission to read deployments would otherwise fail the whole read. A refusal is
remembered for an hour and the row shows nothing meanwhile. The cache is in
memory. A log link that isn't a web address is dropped.

A `deployment_status` delivery, in any state, marks the repo's kept answer out of
date, and the repo is read again, so the row moves with the deploy and not after
the five minutes. The last answer stays until that read succeeds, and a refusal
is dropped. A burst of deliveries is one read, by the same debounce as any other
delivery. It is the `deployment` fact kind. The webhook the dashboard makes on
each repo subscribes to it; the App's own webhook stays off, so the App needs no
event.

A failed deployment is also a line on the **Needs you** page. The page builds it
from the main branches document, every row of it, so it
costs no request and needs no `needsYou` event. The next success replaces the
failure in `deployments`, and the line goes with it.

An entry also carries `behind` when the default branch holds commits beyond what
the environment runs: the deployed commit, or for a failed deployment the one
still live. It is one compare request per environment, asked only when the
live commit or the branch head moved, so a refresh with neither moved asks
nothing. A refused compare (403 or 404) is remembered for an hour and a failed
one leaves the count out; a missing count is never read as zero. It needs no
permission beyond reading the repository's contents.

The page shows two environments and "and N more"; a failed one is always shown.

### Environments

`environments` on a branch is the same read, kept as separate facts for each
environment: `finished`, `live`, `attempt` and `behind`
([`api/openapi.yaml`](../../api/openapi.yaml)). The server states them and the
client picks the words. `deployments` is built from the same histories, so the
Deployed line and the Needs you page follow the rules above.

- A `waiting` attempt is `approval` only when the run's pending deployments
  name a required reviewer for that environment. GitHub calls a wait timer
  `waiting` too.
- A link counts as the run only when it points at the same host and repository,
  since anyone who can write a deployment status can put any address there. The
  environment's address is passed on only as `http` or `https` without credentials,
  and the server never fetches it.
- A deployment a newer one replaced has `inactive` as its latest status, so
  whether it succeeded, and when, comes from its success status, read for those
  alone. When that can't be read it counts as a success with no time.
- Twenty busy repos in one query have been too much for GitHub, so a query
  reads ten, and halves, down to one repo, while GitHub refuses or times out on
  it.
- A delivery that lands during a read leaves the repo to be read again.
- An environment's history (`GET /api/v1/environments/deployments`) is its own
  read, made when asked for: the 50 deployments above are shared between all of
  a repository's environments. It reuses these rules for what counts and what
  is live.

### Alerts filter

An alerts group (**Any**, **Leaked secret**, **Has alerts**, **No alerts** and
**Unknown**) has its own row under the forge group. **Has alerts** keeps rows
with an open alert of any kind, leaked secrets included, and **No alerts** keeps
rows with none whose advisories are known. **Unknown**, with the question-mark
glyph, keeps the other rows whose advisory answer is unknown or that no source
reads, so unknown is never counted as none. While the leaked secrets, reports or
code scanning list is unread, or its read failed, a row with no advisory is
**Unknown** too. All four are drawn, and one with no
such row is dimmed, says why and can still be pressed. Until the leaked secrets
are read, **Leaked secret** doesn't narrow the list, so an empty result can't
pass for "none leaked". The saved filter keeps the key `advisories`. Pressing
**Clear filters** sets the group back to Any, along with the other groups.

## Stale rows

Rows from a forge that can't be read, or whose rate limit is spent, keep their
last known status, are marked **stale**, and sit under one banner. The page
offers no write at all: there is no Re-run, because the only re-run endpoint
works on a pull request's checks, not on a default-branch run, so the pipeline
panel here only reads. With every default branch passing the page says so. When
the filters leave no branch the page says what is set and never changes a pick
by itself: a lone status pick reads as an answer ("Nothing is failing."), and
with several set the message names each (`No branches match these filters:
Status Failing, Search "build".`), with one button for each filter that undoes
only that one (**Show all statuses**, **Show all forges**, **Show any
alerts**, **Show all authors**, **Show any commit date**, **Clear search**,
**Show all repos**). The other filters stay. Pressing a pill group's button puts
focus on that group's first pill, **All** or **Any**. A message written into a
status region tells a screen reader once when the list empties, and focus never
moves by itself. The message goes as soon as a branch matches again, under the
same pick. Both empty states (no repository tracked, no match for the filters)
wrap their words at any text size, so at 400% text on a phone they stay inside
the screen and the page doesn't scroll sideways. A repo with no pipeline says no
run was found.

## Advisories dialog

The advisories pill on a GitHub row opens a dialog, titled **Security alerts**,
with that repository's open Dependabot alerts. A repository with an open leaked
secret gets one pill for the row, for example "1 leaked secret, 3 advisories,
critical". The dialog holds every kind of alert in one list, the most urgent
first: leaked secrets, then critical, high, medium, low, and unrated. Inside one
severity, reports come before code scanning alerts and those before advisories.
Each secret has a solid **Leaked secret** badge with a key, so the urgency is
never only a colour, then its type, whether it still works, what to do (revoke
it where it was issued, then close the alert) and an **Open** link to the alert.
The secret is never shown. A vulnerability report sent privately to the
repository has a **Reported to you** chip and a shield, its severity when the
reporter gave one, "Waiting for you" and its age. An open code scanning alert
has its severity, its rule, "Code scanning" and its age: the server keeps no
code, path or message. The pill says "1
vulnerability report" after any secrets, then "2 code scanning alerts", then the
advisories. Secrets, reports and code scanning alerts come from the page's own
lists, which the dialog follows
while it is open, so a repository with only those makes no advisory read and
shows no loading or failure text. These rows stay listed while the advisories
load or if they can't be read. Advisories of one severity are the newest first.
Each advisory row shows the severity word, the title, the
package and its ecosystem, whether it is a runtime or development dependency
and a direct or transitive one, the file that pulled it in, and how long ago it
opened. A labelled Show group of filter pills ahead of the list (All open, then
Leaked secret, Reported to you, Critical, High, Medium and Low, each with its
count) narrows it. They are the same pills the page's own filters use, and a
choice with nothing open has no pill. If the last alert of the picked choice
goes, the list shows all of them again.

Picking a row shows its detail: the GHSA and CVE ids, the package, the file,
when it opened, the vulnerable and patched versions, the severity score with its
CVSS vector, the weaknesses, the exploit probability (EPSS) when GitHub states
one, the description rendered as Markdown, and the references. Only references
with a web address are links. **Back to alerts** is the first control in the
detail, and it returns to the same list: the same filter, the same scroll
position, and focus on the row that was opened. Escape and the close button
close the whole dialog and give focus back to the pill. The title, the
repository line and **Open on GitHub** scroll with the detail, so a long title
leaves most of a small phone to the description, and the detail has no footer,
since Back and the close button stay in the header. **Open on GitHub** goes to
the alert, or to the alerts page from the list. A heading written in that
description starts at the fourth level (`#`), under the sections the page draws,
and keeps its size. Pull request and issue text does the same.

The dashboard keeps the list for 15 minutes, as long as it keeps the row's
count, and the read that fills the count keeps the list too. So the dialog opens
on the kept list with no read of the forge, and the server says when the forge
was read (`readAt`). Only a list that has aged out, or a refresh the person asks
for, reads the forge (the `advisories` kind of the forge request stats).
A read of an aged-out list, or a refresh, that fails or is rate limited keeps
the last good list and says it could not refresh (`refreshFailed`); it never
swaps the list for an empty one.

The dialog opens at once. Its header already says the row's count and worst
severity, and a repo whose list is kept shows that list with no loading line;
only a repo with nothing kept shows "Loading advisories". **Refresh** reads the
forge again, only when pressed, and the list stays on show meanwhile. If nothing
changed, the page is left exactly as it was. If something did, the list is
swapped and the advisory you were reading stays where it was. If the read fails,
on a refresh or because the kept list had aged out, the last good list stays and
a line above it says it could not refresh and when that list was read. The room
for that line is always there, so nothing moves when it appears. Once the list
arrives, the header's count and severity follow it.

Resting a pointer on the advisories pill, or tabbing to it, starts that read
early for a repo with nothing kept, so a first open is usually ready; the dialog
waits on a read still out rather than make a second. A pointer that only passes
over, a tap, focus the page gives back after a dialog closes, and a repo whose
list is already kept read nothing, and nothing is read while live updates are
paused.

The same hover or keyboard focus on a row's pipeline pill watches that row's
jobs and reads the log excerpts of its newest failed jobs on a forge that serves
them, so the panel opens with them. One row is held at a time: moving to another
pill lets go of the first, and the hold ends a few seconds after the pointer
leaves or once the panel opens. A row the page already watches adds nothing to
the stream, which takes eight rows at most.

The kept GitHub list is keyed by the repository and the credential that read it
(a linked account, or an App installation), as the Forgejo list is by the
instance. A list one credential read is never served to another, so changing
the account or the installation starts from a fresh read.

A repo with no open alerts says so. An answer GitHub would not give (the
permission is missing, alerts are switched off, a rate limit or an error) says
so in the dialog with the same causes as
[When advisories can't be read](#when-advisories-cant-be-read), and a failed
request offers **Try again**. The pill on a Forgejo row opens the same dialog,
described under [OSV advisories](#osv-advisories).
`GET /api/v1/main-branches/advisories?forge=github&fullName=owner/repo` (or
`forge=forgejo`) answers the list for the dialog. An MCP client reads the same
list with the `get_repository_advisories` tool. An alerts list that cannot be
read comes back as unknown with the reason, never as an empty list, so an
assistant does not report a clean repo.

## OSV advisories

Forgejo has no alerts of its own, so the advisories on a Forgejo row come from
the repo's lock files. The dashboard lists the file tree of the default branch,
reads the lock files below wherever they sit, and asks
[OSV](https://google.github.io/osv.dev/post-v1-querybatch/) which of the
pinned packages have known advisories. The count is the number of
distinct advisories, with one flaw listed under two ids counted once, and the
severity is the highest the advisory database states. An advisory with no
stated severity but a CVSS v3.x or v4 vector gets one from the vector's base
score: under 4.0 is low, 4.0 to 6.9 medium, 7.0 to 8.9 high and 9.0 or more
critical. An advisory with neither still counts, and the pill then shows the
count alone. The pill opens a dialog that lists the advisories behind the count,
since OSV has no page for a whole repo to link to.

The dialog is the same as the GitHub one, with the facts OSV states. The read
that fills the count asks OSV once for both the count and the list, so opening
the dialog within 15 minutes of it costs no read of the forge or of OSV. A list
that has aged out reads the file tree and the lock files again, then asks OSV,
so it costs the same as one refresh of that repo (see
[Why a forge limits your requests](../why-the-forge-limits-your-requests.md)),
and a double click shares one read. It works
only while `OSV_ADVISORIES=on`. Each row
shows the severity, the title, the package with its installed version and
ecosystem, the lock files it was found in and when the advisory was published.
The detail adds the advisory ids, the versions that fix it (OSV lists one per
release branch, so this can include branches the repo is not on), the CVSS score
and vector when the record states one, the weaknesses, the description, and the
references, and **Open on OSV** goes to the OSV page for that advisory. What OSV
does not state is left out rather than shown empty: the exploit probability
(EPSS), whether a dependency is direct or transitive, whether it is for runtime
or development, and the affected version range. An advisory that hits several
packages lists them all. A list over a partly checked repo says that packages
were left out. When the read fails, the dialog gives the Forgejo cause (OSV
unreachable, the forge not answering, a lock file that can't be read, too much
to read, advisories not switched on, or no lock file found) and never sends
anyone to a GitHub permission.

- `package-lock.json`, any lock file version (npm). Packages not resolved from
  the public npm registry are kept out.
- `bun.lock` (npm). Packages from another registry, git or a tarball, and
  workspace members, are kept out.
- `composer.lock` (Packagist). Branch checkouts such as `dev-main` and path
  repositories are kept out. Composer doesn't record the repository, so
  private packages are still sent by name.
- `poetry.lock` and `uv.lock` (PyPI). Packages from git, a path, a URL or
  another index are kept out, and so is the project itself.
- `Cargo.lock` (crates.io). Crates from git or another registry, and the
  crates built from the workspace itself, are kept out.
- `go.mod` (Go). Modules on the Forgejo host itself and local replacements are
  kept out.

Lock files in subdirectories are read too, and their packages are counted
together: a package that appears in two lock files is asked about once, and an
advisory that hits both is counted once. Each file costs one raw read per
refresh, on top of the file tree read, and the refresh interval and cache are
the same as before. Lock files under `node_modules`, `vendor` and `testdata`
directories belong to other projects and are not read. The binary `bun.lockb` is
not read. A repo with none of these files stays `unknown`.

This is off by default, because **the package names and versions in those files
are sent to `api.osv.dev`**, for private repos too. Only what the preceding list
keeps out stays home. A private Go module on another host, a private scoped
package on the public npm registry, or any Composer package, is still sent by
name, which is why this is off by default. Nothing else is sent: no repo name,
URL, or token. Set `OSV_ADVISORIES=on` to turn it on; a line in the log at
startup says so, and a value that is neither `on` nor `off` logs a warning and
leaves it off. While it is off, every Forgejo row is `unknown` with the reason
`not_enabled`: not checked, never zero.

With it on, a repo with no lock file the dashboard reads is `unknown`, never
zero. So is a repo where any lock file is over 8 megabytes, doesn't parse or,
for `go.mod`, has no `module` line (it is asked again after an hour), and one
that matches more than 300 distinct advisories. So is a repo with more than 20
lock files, or whose file tree needs more than five pages of the forge's tree
listing (1000 entries each by default, files and directories together), so a
huge repo of many projects is `unknown`; a count over part of the repo would
read as the whole. A `replace` directive in `go.mod` is applied, and an aliased
npm install is matched by its real name. A lock file lists many packages: past
3000 distinct name and version pairs the repo is `unknown`. So is a repo where
every package was left out for being private, since nothing was checked.

When only some packages were left out, the answer is `known` and marked
`partial`: it counts the advisories among what was checked, so read it as "at
least this many". A module on the Forgejo host itself or a local `replace`
directive counts as left out too. The pill then says "At least 3 advisories,
high", and a count of zero says "None found, partly checked" instead of
passing for a clean repo. In the filter a partly checked zero is under
**Unknown**, since it proves neither **Has alerts** nor **No alerts**.
The MCP `get_main_branches` tool says the same in its description, so an
agent doesn't read a partial zero as a clean repo.

The page does not flag an unknown Forgejo row that has no reason, since most
repos have no lock file, and nothing is said while advisories are off. It does
say when a read failed: a row that is `unknown` with the reason `failed` (OSV
unreachable, or a lock file that can't be read or is too big) or `too_many` gets
a grey dash when other Forgejo rows have an answer, and when none has, one
notice ahead of the list names the cause. That notice is about Forgejo only and
sends nobody to a GitHub permission.

Answers are cached for fifteen minutes, and Refresh now reads them again. A
failed read keeps the last answer for up to a day, or shows `unknown` if there is
none or it is older, and is retried after five minutes, then ten, up to thirty
while OSV stays down, without reading the lock files from the forge again. The
read runs in the background, off the CI
row. A row whose advisories are not cached comes back at once with the last
answer, or `unknown` with no reason on a cold start, and the next refresh
carries what the read found. One repo's read gives up after ten seconds of its
own work; time spent queued behind the shared limit on OSV record fetches does
not count, so a cold start across many repos doesn't time repos out. A read
costs one read of the file tree (one call per 1000 files, at most five) plus one
read per lock file, counted under the `advisories` kind of the forge request stats.

## When advisories can't be read

GitHub answers 403 or 404 when the credential can't read a repo's Dependabot
alerts, or alerts are off for it. The API and MCP tools still report that as
`unknown`, never zero. To read them, the credential needs:

- a GitHub App with **`Dependabot alerts: Read-only`**. On an App that is already
  installed, GitHub holds a new permission until the owner accepts it: open the
  installation's page and accept the request, or the App keeps its old
  permissions. A permission accepted later only counts once the dashboard
  holds a new installation token, which GitHub issues for up to an hour (see
  [Generating an installation access token for a GitHub App](https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/generating-an-installation-access-token-for-a-github-app)),
  and a refusal read with the old token is remembered too. Allow up to an hour
  and a quarter. To skip the wait, save on the Settings page or restart the
  dashboard; either starts with a new token and no remembered answers. There
  is no separate refresh button.

Dependabot alerts must also be enabled on the repo. Answers are cached for
fifteen minutes. Refresh now reads them again, and so does the refresh a
`dependabot_alert`
[webhook](../which-events-the-webhook-listens-for.md) delivery starts for its repo.
A failed
read, or the first refusal, is retried after five minutes; the same refusal again
waits the full fifteen. A rate limit or a
GitHub error shows as unknown too, so an unknown row does not always mean a
missing permission. The API says which in `reason` on the unknown answer
(`refused`, `switched_off`, `throttled`, `failed` or `too_many`; a Forgejo
repo can also say `not_enabled`, which only the API reports), and the notice on
the page names the cause when every unknown GitHub row shares one (a Forgejo
notice does the same for its own rows). GitHub's reference is [List Dependabot
alerts for a
repository](https://docs.github.com/en/rest/dependabot/alerts#list-dependabot-alerts-for-a-repository).

## Main branches API

The page draws from one read of `GET /api/v1/main-branches`, then takes every
update from the dashboard stream. Each stream message carries the same document
under `mainBranches`, so a branch row and its
open pipeline dialog change on one message and the page never polls. If the
stream closes, or hasn't opened after 30 seconds, the page reads the endpoint
once and opens the stream again after a wait that doubles from two seconds. It
reads once more when the stream is back, since the server sends nothing on
connect and a change in the gap would otherwise go unseen. After five streams
in a row fail to open, the page stops retrying and shows what it last read
until you reload. The stream's copy leaves out the repos ignored for pull
requests, as the endpoint does.

### The endpoint

`GET /api/v1/main-branches` answers the CI status of every tracked repo's
default branch, so a broken main shows up without opening each repo. One row
per repo: its default branch, the status of the pipeline on the newest commit
(`failed`, `passed`, `running`, `cancelled`, `awaiting_approval`, `unknown` or
`none`), the commit (short and full SHA, its address on the forge, subject,
author), the names of the failed jobs, when the pipeline finished and how long
it ran, a link to the run, and the repository's latest published release
(`latestRelease`, its tag and the page of its notes, or null) and its open
dependency advisories (`advisories`: `state`, `count`, the `highest` severity
and a `url` to the alerts). A Forgejo repo's `advisories` is `unknown` with the
reason `not_enabled` until `OSV_ADVISORIES=on`. `state` is `unknown` when the
forge could not say, for example alerts switched off, or a connection without
the permission, and is never a count of zero; `reason` then says why when the
dashboard can tell. The release's title and notes are a separate read, `GET
/api/v1/releases/details`, made when the dialog opens. The response carries no
tally: the page counts the rows it holds, and the navigation badge counts the
same rows from the dashboard snapshot. Every row is returned whatever its
status, ordered by commit time, latest first (rows with no commit time last,
then by repo name), so a client filters it and its counts always match what it
lists. Status is a filter, not the order.

It reads the snapshot the background refresh already holds and never calls a
forge, so reading it costs no rate-limit budget. The refresh gets the data
cheaply:

- **GitHub**: the default branch's newest commit and its checks ride the
  repository query the refresh already makes for pull requests and issues, so
  they add no request, and neither does the latest release, which rides the same
  query. GitHub leaves drafts and pre-releases out of it, so a repository with
  only drafts or pre-releases has none. A `release` [webhook](../which-events-the-webhook-listens-for.md)
  delivery refreshes the row. All of this covers a linked account
  and a GitHub App. The query reads the first 50 checks of the commit.
  Each says which workflow run and attempt it belongs to, so the row's `runs`
  group them the way Forgejo's do. A check of another app, or a legacy commit
  status, belongs to no run. GitHub reports no start or end for a run, so a
  GitHub run has none. A commit with more than 50 checks marks every run
  `jobsTruncated`.
  When the newest commit has no checks (a release bot's `[skip ci]` commit), the
  refresh walks back to the newest commit that has some. It first asks, for up to
  25 repositories at a time, which of each one's last 10 commits have a check
  rollup, then reads the checks of just the commit it picked, up to 10
  repositories at a time. No request can return more than about 10,000 nodes, so
  a long list of repositories no longer ends in a gateway timeout.
- **Forgejo**: the refresh lists the Actions runs of each repo's default branch
  (one call per repo, plus one for the commit, plus one for the jobs of each
  run). The pill counts those jobs, not the runs, so three runs holding eleven
  jobs read as eleven checks. The pipeline dialog lists the same jobs from the
  same reading, so the pill and the dialog can't count different ones; a run
  whose jobs can't be read is one check in both, named after its workflow.
  Commit statuses are not read: a default branch with only those shows no
  checks, as its pill does. Forgejo sends no ETag, so a finished run's jobs are
  kept in memory instead and read once; only runs still going, or whose list
  still had a job going, are read again on each poll (a failed or cancelled
  run's list is final five minutes after it ends). A run listed as running
  whose jobs have all finished reads as finished, and costs one read of that
  run for when it stopped, at most five a row, since Forgejo's jobs name no
  time. Forgejo has no rate limit by default. Reading its latest release with
  the row would be one more read per repo on every refresh, so the row takes it
  from the releases the server already keeps for the Releases page: the newest
  by publish date that isn't a pre-release. A `release` delivery updates that
  store and the row with no forge read. Each repo's releases are read once,
  then again after each full catch-up, which makes up for a lost delivery.
  The jobs it counted also ride on the row as `runs`, one entry for each run
  attempt with its status and its jobs, so a client can work out the pill from
  the same facts. That costs no request, and a GitHub row carries them too.
  The snapshot, `GET /api/v1/dashboard` and `GET /api/v1/main-branches` send
  them. The MCP tools `get_main_branches` and `get_dashboard` leave them out, since
  `get_main_branch_checks` lists the same jobs. The MCP `get_dashboard` sends
  the rows as `mainBranches` only. The snapshot grows by those job
  lists, up to 50 checks for each GitHub repo.

  The page folds a row's `runs` into its pill, its counts and its failed-job
  chips, so a row reads the same as the dialog without watching anything. A
  row with no `runs`, or an empty list, keeps the status the refresh sent.
  So does a row with a run marked `jobsTruncated`: the forge has more jobs
  for that run than the list holds, so the server's own status stands
  instead of a fold of part of them. A row the stream is watching reads its
  live jobs instead.

### Forges that can't be reached

A forge that can't be reached keeps its last known rows, each marked `stale`
with the time it was last fetched (hover the chip for the reason, worded as on
a pull request row; see
[When a forge can't be reached](../when-a-forge-cant-be-reached.md)), and so
does a forge whose
rate-limit budget is spent (the refresh skips it until the reset; see
[Read the rate limit gauges](../read-the-rate-limit-gauges.md)).
A repo whose read failed while
its forge answered keeps its own earlier row the same way. A repo with no
pipeline on its newest commit, an empty repo, or a Forgejo instance without
Actions shows `none`. The snapshot updates on each full refresh, and a webhook
delivery for a repo (a finished check, say) re-reads that repo's default branch
at once, so a rerun that passed turns its row green without the next poll. If
that read fails, the row keeps its earlier state. A row the webhook did read
stays when a slower full refresh that began before it finishes.

### Scheduled runs

A row's status can miss a failed scheduled run: Forgejo posts no commit status
for one, and on GitHub it only counts while its commit is the newest. So the
server keeps each workflow's newest finished scheduled run itself. A row lists the
failed ones under `scheduledFailures`: the workflow's file name and its `name`
(the file name while that isn't known), the run's page, its commit and when it
finished. The Needs you page draws each entry as a line.

Each entry can be hidden like the other Needs you items, under the kind
`scheduledFailure`. The hide names the streak of failures, dated from the first
one since a run passed, so a nightly that keeps failing stays hidden. A cancelled
or skipped run doesn't restart the streak. A passing run ends it, the hide is
forgotten, and the next failure shows.

A run alone moves nothing else on the board, so its delivery republishes, and a
stream says `needsYou` when the listed runs change.

A later successful run of the same workflow removes the entry, and so does a
rerun of the failed run that passes. A cancelled or skipped run changes
nothing. An entry has no age limit: a workflow that's deleted or disabled after
failing keeps it.

Only the newest finished run of each workflow is kept. So a pass that GitHub
delivers after a later failure doesn't restart that failure's streak.

The server learns of these runs without a request of its own. Both forges send
a delivery when a run finishes, and on Forgejo the runs list a row's read
already fetches holds them too. GitHub's only source is the webhook, so a
GitHub repository without one reports none.

A schedule can also stop starting runs. A row lists those workflows under
`missedSchedules`: the file name, name, page and state, when a schedule last
started it and that run's page, the first due time since, how many due times
there have been, whether it can be run by hand, and the newest run by hand since
the miss, which a button on either page tells a new start from. A run is missed
once it is a day late on GitHub, two hours on Forgejo. The server counts due
times up to the last read of the workflow's runs, and a workflow that is turned
off, or whose runs couldn't be read, lists none. A finished scheduled run that a
delivery brings before the next read ends the line. So does a passing newest run
by hand on the default branch since the miss: the workflow is left off the list,
and so off the mark, Needs you and the counts, while GET
`/api/v1/scheduled-workflows` still says `missed`.

These come from the scheduled workflows the server already collects in the
background, so they cost no request of their own. A pass of that collection
republishes when it changed something a row lists, and a stream says
`needsYou`.

A missed line is hidden under the kind `missedSchedule`. The hide names the
newest run seen of the workflow, so later due times in the same gap stay hidden,
and so does a forge dropping that run from its history. It ends when the next
scheduled run starts. A miss after that run shows again.

GitHub turns a schedule off after 60 days without activity in the repository.
A row lists those workflows under `inactiveSchedules`: the file name, name and
page, where someone turns it on again. One turned off by hand or in a fork isn't
listed. The state comes from the same collection, so it costs no request either.

An inactive line is hidden under the kind `inactiveSchedule`. The hide names
when the workflow was last turned on, or first seen on, so it holds over changed
schedule lines and restarts. It ends when the workflow is turned on. A workflow
removed and added again counts as new.

### Forgejo polling

Forgejo sends no webhook when a finished run is rerun or when its jobs move.
So the CI poll reads a Forgejo row again while a job on it is running or
queued, and for ten minutes after its run finished. A row with no job running
or queued that reads the same waits longer before the next read, and once the
ten minutes pass the row is left to the next full refresh. Rows with
unfinished jobs are read by turns while the dashboard is in use, see
[the forge request budget](forge-request-budget.md). GitHub rows are left
to its check events.

### Watching jobs

The jobs behind one row arrive on the dashboard stream. The pipeline panel
watches the row and the stream sends `run` events with its jobs. They
sit outside the snapshot. Each watch calls the forge, so they spend
rate-limit budget. An MCP client reads them with
`get_main_branch_checks`.
The commit is
the one the row describes, the newest on the default branch that a check ran
on, so a bot's commit that skips CI does not hide the run. A branch with no
job answers an empty list. `required` is never set, since only a pull request
has a base branch whose protection could require a job.

The page also watches the first seven rows it shows, in the order it shows
them, so their pills fold from the live jobs without opening a dialog. The
stream takes eight watched rows at once, and the pipeline panel keeps the
eighth. The rows are chosen from the pills of the last refresh, so a row
whose live pill leaves the status filter stays watched instead of flapping.
A filter change, **Polling only** included, watches the rows that came in and
stops watching the ones that left. A row past the seventh keeps the pill its
`runs` fold to (or the pill from the refresh, for a row with none) until a
filter brings it into the first seven.

### Re-running and cancelling

`POST /api/v1/main-branches/rerun-checks` with `{forge, fullName}` reruns only
the failed jobs of the workflow runs on that same commit. On Forgejo the jobs
that need a failed job restart with it, one still going after Forgejo cancels
it. Forgejo's job rerun also marks all the run's artifacts for deletion, so any
job of that run can fail to download one an earlier job uploaded. Forgejo reads
a run
with a failed job beside a running or waiting one as running or waiting, and
one with a failed and a cancelled job as cancelled, so the jobs of those runs
are read and the failed ones restart too. A blocked or unknown run is handled
like a waiting one. A run with no failed job isn't touched, nor is one that a
newer run of its workflow replaced on the row. When one of those job lists
can't be read, nothing restarts. Forgejo's job route lists no page or limit
parameter, so an instance may send every job of a run at once and answer the
same list for any page. A list that repeats with more jobs than a page holds is
that, and is read whole. One that repeats a page or less, or that runs past 20
pages of 50, can't be proven whole. A failed run then goes again as a whole,
passed jobs included, through Forgejo's run rerun route, which takes only a
finished run. A cancelled or still-going run, or one a newer run partly
replaced, can't be told job by job: the call answers 409 with the code
`run_too_large` and says in plain words that the run has more jobs than the
dashboard can read, and nothing restarts. The call answers 204 when the
forge has queued the jobs, and the page then reads that branch's checks again
after a few seconds, and once more later, since no event arrives for the new
attempt, so the pill follows it. The pipeline panel offers it as
`Rerun failed checks` when a job it lists has failed. That includes a job in a
Forgejo run still going. The row's pill reads Failed there, from its `runs`,
while the `status` the API sends reads `running` until the run ends, unless
another run on the commit has already failed. A row holding a run marked
`jobsTruncated` draws that `status` instead, so its pill can read Running while
the panel offers the button. The click answers with an error when the cut list
belongs to a run whose jobs the rerun has to read. It has the same permission
needs and the same reasons on a refusal as the pull request button (see
[Fix a missing token permission](../fix-a-missing-token-permission.md)). The
button reads "Rerun queued" until the row's CI changes or ten minutes
pass. The row draws a neutral "Rerun queued" chip beside the repository name
for the same hold, read from the row's commit, run and status, so it shows with
the panel shut.
When the row's forge
can't be reached, or its REST rate limit is spent, the panel draws no button
and says why in the pull request board's words. The button returns when the
rate limit lifts, or on the first refresh that shows the forge healthy again. A
queued note stays, with the reason after it on the same line. A failure line
from an outage or a spent rate limit is dropped when the lock comes, since it
is stale once the forge is back; a refusal (a missing permission, say) is kept,
and still shows after the button returns. A Forgejo older than version 17 has
no rerun route either. A branch row carries no allowed actions to say so, so the
button shows until it is clicked: the 409 answers with the code
`rerun_unsupported` and a plain sentence, and the panel then shows the sentence
and draws no button. With several hosts of one forge kind, the up-front lock
holds only when every one of them would refuse it, because a row names its
forge kind and not its host. The response carries each forge's health in
`forges`, the same entries the dashboard serves. A branch with nothing left to
rerun answers "no failed job to rerun on this branch" with a 409.

The pipeline panel of a running row offers one **Cancel run…** button, or
**Cancel runs (n)…**, over the workflow runs with a queued or running job, or a
queued Forgejo run that has no job yet. It lists them to pick from, behind the
same confirm step. It has the same permission needs and the
same reasons on a refusal as the pull request button (see
[Fix a missing token permission](../fix-a-missing-token-permission.md)). It sends
`POST /api/v1/checks/cancel-run` with `{forge, fullName, runId}` and no
`number`, the run id coming from the checks the panel lists.
