# Issues: how the page works

This is the long reference for the Issues page: how it reads, links and
filters issues, and the API behind it. To use the page, start with the short
pages instead:

- [Read the Issues page](../read-the-issues-page.md)
- [Read an issue's pop-up](../read-an-issue-pop-up.md)
- [Close an issue](../close-an-issue.md)
- [Find an issue](../find-an-issue.md)
- [Hide issues you don't want](../hide-issues-you-dont-want.md)
- [Read a milestone dialog](../read-a-milestone-dialog.md)
- [Which pull requests fix an issue](../which-pull-requests-fix-an-issue.md)

Open issues have their own page, `/issues.html`, reached from the **Issues**
item in the navigation. The item carries a count badge, the number of open
issues without Renovate's Dependency Dashboard, which the page hides by
default. The badge is set from each snapshot on the dashboard and issues
pages, and loaded once on the other signed-in pages.

Every open issue of a tracked GitHub repository is listed, however many there
are. The poll reads the newest 50 of each repository, and a repository with
more open than that is read again on its own, a page of 100 at a time, which
costs one more request per page. Open pull requests work the same way: a
repository with more than 50 is read again on its own. If that read fails, the
repository shows as failed and keeps its last good list.

An issue's title opens a pop-up with its description and comments, laid out
like a pull request's. It loads when it opens, from `GET
/api/v1/issues/details`, and nothing about it is part of the snapshot. The
header shows whether the issue is open or closed, who filed it with their
avatar, and its labels, and one "Open on" button in the header links to
the issue on its forge (the footer has none). The
status follows the forge while the pop-up is open: when a refresh no longer
lists the issue, lists it again, or shows it changed, the pop-up reads the forge
again, so closing or reopening the issue there turns the badge to Closed or back
to Open without reopening the pop-up. If the forge can't be read, the pop-up
says why and offers **Try again** instead of showing an empty thread. Escape or
**Close details** returns you to the issue's row.

The board's pills only know open pull requests, and a closed issue is not on the
board. So the Related band is also drawn from the issue's own details, whether
or not the board has a row for the issue (a closed one, opened from a pull
request's pill or a `#12`, has none). A listed issue keeps the board's pills as
they are, with their checks, and the details add the merged and closed pull
requests the pills don't know. An item in both is drawn once, as the board pill,
and an item the details list under two relations is drawn once under the
strongest: closes, then refs, then mentions. The details' items stay when a
refresh changes the pills. `references` lists the items that refer to it from
the forge's timeline (`direction` is `incoming`), issues as well as pull
requests, each with its state (open, closed or merged), the newest first and at
most 50. GitHub reads them in the same query, the last 100 cross-reference
events, each with the referring item's description (needed to tell a `Refs` from
a mention), so a response can hold up to 100 descriptions. The limit stays at
100 because lowering it would drop references on a busy thread. Forgejo reads
the timeline once more, up to the first 10 pages of 50 events (the oldest;
Forgejo can return short pages), so on a longer thread the newest references are
left out. A timeline that fails part way keeps the references already read, and
one that fails at the start leaves the issue with none; the rest of the thread
still shows. A read the caller cancels is an error. The timeline can't tell a
`Refs` from a plain mention, so the server reads each referring item's own
description (not the issue's comments) the way it reads an open pull request's:
a closing keyword the forge confirms is "Closed by", `Refs`, `Related to`, `See`
or `Part of` on the issue is "Referenced by", and the rest are under "Mentioned
by". A merged or closed pull request is grouped by the same rule as an open one.
An issue nothing refers to has no band. Commits that mention the issue are not
listed.

The same list also holds what the item's own title and description refer to
(`direction` is `outgoing`), at most 20 more. The forge doesn't record that, so
the server reads the text the way it reads a pull request's (`Refs #12`, `#12`,
`owner/repo#12`, a link to an item on the forge) and looks each item up for its
title and state: one more GraphQL request on GitHub, one request per item on
Forgejo. Each carries a `relation`: `closes` (a pull request's closing keyword;
the base branch is not checked here), `refs` for `Refs`, `Related to`, `See`
or `Part of`, and `mentions` for the rest. An item that can't be read is left
out. If the
lookup itself fails, the outgoing entries are left out and the thread still
loads.

The Related band draws the outgoing entries below the rows of what refers to
the issue, whether or not the board lists the issue: "Refs" and "Mentions", each
pill named for what the issue does. Its accessible name starts with the row, as
in "Refs: Issue" and the number. The count at the top of the band
counts each item once, across all the rows. An item the dashboard tracks opens
in the pop-up as the other pills do.

A pull request pill in the pop-up, in any row, whose repository the dashboard
doesn't track is a link to the pull request on the forge instead, opened in a
new tab. A plain click leaves the pop-up open, and the pill's accessible name
ends with "opens on the forge in a new tab". It never swaps the pop-up for
another: the dashboard holds nothing to show there. An issue in such a
repository still opens in the pop-up when the forge can show it, the way a
`#12` does. The row's own pills are all pull requests the dashboard holds, so
they are not affected.

A pull request pill in a tracked repository whose pull request is not on the
board (merged or closed, so no longer listed) opens that pull request's pop-up
all the same, in any row (Closed by, Referenced by, Mentioned by, Closes, Refs,
Mentions). The pop-up is read only, with the real title, who opened it and
whether it was merged or closed, read from the forge the way a `#12` is. It has
the same Related band as an open pull request's, drawn from what the pull
request closes, references and mentions, with the pills in the same order and
opening the same pop-ups. It has no pipeline, merge status or actions, because
the board holds none of them, and the band leaves out what refers to it. Since
the issue's pop-up is gone by then, closing it returns focus to the issue's
title in the list, as for a `#12` that opens another pop-up. If the forge can't
show it, the pop-up stays open and says why. The pop-up never closes with
nothing shown.

A `#12` in a description or comment can be a pull request. The pop-up then
becomes that pull request's, read only, with its real title, who opened it, and
whether it is open, closed or merged, taken from the same answer. A merged
pull request's chip is the Merged pill (a merge glyph and the word in purple);
Open and Closed stay plain outlines. The status chip's row is held while the
details load, so nothing below it moves when they arrive. If the read fails, the
issue-style pop-up stays and says why.
The same pop-up carries the Related band described above, from what that pull
request closes, references and mentions.

## Closing an issue from its pop-up

Closing lives in the menu on the **Open** pill at the top of the pop-up, so it
takes no room in the footer. There is no merge or rebase on an issue.

An issue the board doesn't list, opened from a "Closes", "Refs" or "Mentions"
pill or a `#12` in a description, may already be closed or may be a pull
request. Its pop-up shows no status and offers no close until the forge has
answered, and none at all if the forge can't be read.

- **Close issue** closes it at once, with no confirm step. A message at the
  bottom offers **Undo** and stays until you dismiss it.
- **Close with a comment** opens a **Comment** field in the footer. **Comment
  and close** posts the comment, then closes the issue. A blank comment is not
  sent. Escape closes the field and keeps the pop-up open.

On GitHub a close also records why, so the menu offers **Close as completed**
and **Close as not planned** instead of **Close issue**. Forgejo records no
reason, so each issue's details say `closeReasonSupported` and nothing has to
check the forge. The choice is sent as `reason` to `POST /api/v1/issues/close`.

The pop-up stays open after a close and the pill turns to **Closed**, whose
menu holds **Reopen issue**. The issue leaves the list and the counts as soon as
the forge accepts the close, and a read that began earlier doesn't bring it
back. Reopening puts the pill back to Open. After a reopen or a comment the
dashboard reads that repository again, so the list follows without waiting for
a webhook. If the forge refuses a reopen, a message says why.

Because the comment and the close are two requests to the forge, one can work
while the other fails. The pop-up then says which: "Your comment was posted.
The issue is still open." offers **Retry close** and never posts the comment
again, and "Your comment was not posted." offers **Retry comment**. Your text
stays in the field until the close goes through.

When the forge refuses, the buttons lock and the reason is printed beside them,
as it is for a pull request: a connection without write access to issues, a
spent rate limit (with the time it resets), or a forge that can't be reached. A
refusal about permission does not clear by clicking again. Fix the permission
and reopen the pop-up. A forge error that passes by itself keeps the buttons
live.

Closing and commenting need write access to issues, which listing them does
not. On GitHub that is the App's Issues permission set to read and write,
accepted on the installation. On Forgejo it is the `write:issue` scope, which
linking the account asks for. For a GitHub App, the Connections page in
Settings lists the missing permissions.

Next to **Hide Dependency Dashboard**, the **`Hide titles matching (regex)`**
box hides the issues whose title matches a regular expression. The match is
case-insensitive and can fall anywhere in the title, so `^Weekly report` hides
every issue whose title starts with "Weekly report". Empty hides nothing. A
note says how many issues the pattern hides, and the repo, author, and label
choices leave out what it hides. The pattern is saved with the other filters,
and **Clear filters** empties it. A pattern the page can't use is ignored and
the list stays as it was. A syntax error shows "That pattern isn't valid." A
pattern that parses but could be slow shows "That pattern is too complex to
check safely. Try a simpler one." The page estimates how many ways the pattern
can match, multiplying every alternative and repeat, and refuses one that is
too many: more than 200 characters, two or more open-ended repeats (`*`, `+`,
`{2,}`) in one pattern (so `\d+\.\d+` and `.*foo.*bar` are refused, while
`start.*end` is fine), or repeated and chained groups such as `(a+)+`,
`(a+){5}` or `(a|b)?` written twenty times in a row. It tests only
the first 128 characters of a title. This is a safety margin tested by
fuzzing, not a proof. The rule applies to the Issues board only; Insights
charts ignore it.

## Finding an issue by its milestone

The title box also matches the title of an issue's milestone, so typing
`spring` lists every issue in a milestone called "Spring release", even when
the issue's own title doesn't hold the word. An issue in no milestone matches on
its title and number only. The box is labelled **Filter by title or milestone**
for a screen reader.

## Filtering by milestone

Issues has a milestone filter, **All milestones**, beside **All labels**, and in
the Filters sheet on a phone. Tick one or several milestones to list the issues
in any of them. **No milestone**, first in the list, is the issues in none, with
how many there are. Each open milestone follows as the same pill its rows
show, filled to the share of its issues that are closed, with the count beside
it such as 3/8, and its repository under it, or "N repos" when the same name
exists in several. A long name wraps inside the choice. A screen reader reads
the name, "3 of 8 closed" and the repository. One name in several repositories
is one choice and lists them all. Closed milestones are not offered.

The choices are the milestones of the issues the other filters leave, so every
choice lists at least one issue. The pick is saved with the other filters,
within the same cookie size limits, and applies to the Issues page only: the
Pull requests, Bots and Insights pages ignore it and keep it for when you come
back. Each ticked milestone is a chip in the active filters, and **Clear
filters** removes it.

## Finding an issue by its number

The title box (`Title, milestone or #number`) also takes a ticket number.
`1884` or `#1884` lists the issues whose number starts with it, one per repo
that has it, and `18` lists 18, 180, 1884, and so on. The `#` is optional. The
box still matches titles too, so `2024` finds an issue with 2024 in its title,
and `#1884` finds one whose title holds those characters. It is the same box as
the title search, so it is remembered with the other filters and **Clear
filters** empties it. The Pull requests and Bots pages take a number in their
title box the same way.

## Who filed it

A row shows the avatar of whoever filed the issue to the left of their name, the
same as a pull request row. It is the forge's own HTTPS image, fetched by this
server and passed on, so your browser never contacts the forge for it. When the
forge sends none, the URL isn't HTTPS, or the image can't load, the row draws
the person's initial on a neutral circle in the same 24px box, so every name
starts at the same place. A picture sits in a 1px ring on a light backing, as on
a pull request row. The initial is decorative: a screen reader hears the
name once. On Forgejo the avatar must be on the saved instance's host and
scheme, or on Gravatar's or Libravatar's avatar hosts; any other host shows
the initial. The author sits in the row's Activity cell, above one dated line
([Activity on a row](pull-request-pages.md#activity-on-a-row)). The narrow
layout drops the whole cell, avatar included.

The avatar and the name are one link to that person's page on the forge, in a new
tab, on the row and on the pop-up's "Filed by" line. A deleted account has no
link.
The "Filed by" avatar is the same 24px picture in the same ring.

## Issues your settings hide

Two settings, saved with your account and applied by the server, keep issues
out of everything you see:

- **Hide Dependency Dashboard** (`hideDependencyDashboard` in the API) leaves
  out the bot-kept Dependency Dashboard issue.
- **Ignored titles** (`ignoredTitles`) is a list of patterns. An issue whose
  title matches at least one is left out. A pattern matches anywhere in the title
  and ignores case, so `^Weekly report` leaves out every issue whose title
  starts with "Weekly report".

The server drops those issues from `issues` in `GET /api/v1/dashboard`, its
stream and the `get_dashboard` MCP tool. `openIssueCount` and
`navCounts.issues.total` count what remains, so the navigation badge, the
Issues board and Insights agree with no arithmetic in the client.
`settingsHiddenIssueCount` says how many issues the settings dropped, and is
`0` when none were. The same response carries `hideDependencyDashboard` and
`ignoredTitlesSet` (true when the list isn't empty), so a client knows whether
to draw its own fields without reading `/api/v1/settings`.

`GET /api/v1/settings` and the response to saving it also carry
`ignoredTitleCounts`: for each pattern in `ignoredTitles`, in the same order,
how many of your open issues that pattern matches on its own. An issue two
patterns match counts for both, so the entries can add up to more than
`settingsHiddenIssueCount`. Issues of a repo whose issues you ignore aren't
counted, as with that total. Every entry is `null` while the answer isn't known
yet, because your first refresh hasn't finished or no forge answered it, and
never a made-up `0`. The
response to a save counts the list just saved, against the issues you had
before the save.

Patterns use Go's RE2 syntax. It has no lookahead, lookbehind or
backreferences, and it can't run slowly, so no pattern is refused for being
complex. A pattern that matches the empty string, such as `.*` or `^`, is
refused: it would match every title and hide every issue. Saving trims each
pattern, drops blanks and repeats (ignoring case), and takes at most 20
patterns of at most 200 characters. A pattern that doesn't compile is a 400
that names `ignoredTitles` and the entry, counted from 1 in the list as sent,
and says why, as in `ignoredTitles entry 2 ("("): missing closing )`.
Nothing is saved then, not the other patterns, and not the other settings.

## Sub-issue progress

A GitHub issue with sub-issues shows an outlined chip after its labels and
milestone, such as "3 of 7 done", with a short bar filled by the closed share.
The words carry it, so the bar is hidden from screen readers. A sub-issue
closed as not planned counts as done, as on GitHub. An issue with none, and
every Forgejo issue, shows no chip. The counts come with the issue list, so
they cost no request per issue. Adding or removing a sub-issue reads the
repository again. Closing, deleting or transferring any issue does too, while
that repository has a parent with sub-issues open, since the closed one may be
among them. A sub-issue in another repository can close without the number
moving until the next full refresh. Pressing the chip opens the issue's dialog at
its "Sub-issues" section. The chip sits above the row's title button, as the
milestone chip does, so it can be pressed without opening the issue from the top.

## Blocked by

A GitHub issue with an open blocker shows an outlined chip after the sub-issue
chip that names the first blocker by its number. A blocker in another
repository is named in full, with its owner and repository, and more than one
adds "and 2 more". When GitHub names none of them, the chip says "Blocked by
2 issues".
A closed blocker blocks nothing, so an issue whose blockers are all closed shows
no chip. The count and the first three blockers come with the issue list, so
they cost no request per issue. Adding or removing a blocker reads the
repository again. So does closing, deleting or transferring any issue, while
that repository holds a blocked issue, since the closed one may have been its
blocker. A blocker in another repository can close without the chip moving until
the next full refresh. Pressing the chip opens the issue's dialog at its
"Blocked by" section (see below).

Forgejo's issue list doesn't carry dependencies, so each open issue needs a read
of its own. An issue with none is read again only once it changes. An issue
with any is read at every refresh, since closing a blocker doesn't change the
issue it blocked. One listing reads at most 50 new or changed issues per
repository, so a large one fills in over the next refreshes. Forgejo sends no
webhook for a dependency. A blocker the token may not see is left out, since
Forgejo doesn't say whether it is still open. A repository with dependencies
turned off shows no chip.

## Sub-issues and blockers in the dialog

An issue's dialog lists its blockers above the description under "Blocked by",
and a GitHub issue's sub-issues after the description under "Sub-issues". A
blocker is named by number, in full from another repository, with its title.
Sub-issues show "3 of 7 done", a bar, and the open ones as rows. A blocked
sub-issue names its blocker on a second line. Finished sub-issues sit
behind "Show 3 done", crossed out. Each row opens that issue in the same
dialog. An issue with none shows neither section, and a pull request never
does. Only open blockers are listed, as on the chip.

The lists come with the one read the dialog already makes when it opens
(`GET /api/v1/issues/details`): the first 50 of each, with the total in
`subIssueProgress`. They cost no extra request on GitHub. On Forgejo the
blockers are read from the issue's dependency list when the dialog opens. A copy
the server kept without a live read carries no lists, so they show once the live
read answers. Forgejo has no sub-issues. A row's state is drawn as open or done
only: GitHub's in-progress state has no glyph.

## Milestone

An issue in a milestone shows it as a dashed chip with a flag, after its
labels, so it reads differently from a label chip. The name is cut with an
ellipsis at about 240px, and 200px on a phone. A screen reader hears the word
"Milestone" and then the whole name. A click, a tap or Enter on the chip opens a
dialog for the milestone and does not open the issue. Like the pull request
pills, the chip gets a ring around it on hover. The dialog shows the
milestone's name with an Open or Closed pill (once the first read has arrived),
how many of its issues are closed, its due date and when the list was read. The
repository name under the title is a link to the milestone on the forge, with
the forge's mark and an arrow, and it opens in a new tab. One merged from
several repositories has one such link per repository. A milestone with a
description shows it under the
repository line as plain text, never as Markdown or HTML, cut to three lines
with a Show more button when it is longer. Where the repositories' descriptions
differ, the first shows, followed by how many more differ. Under the read time
a line says when the milestone was created and, once closed, when it was
closed, with the year when that is not this one. Both appear only once the
forge has been read. Its issues are drawn as the same rows as this page, in
sections each with its count: In progress, then Open, then Closed. Each
heading folds its section and has its own shape and colour: an amber half
circle for In progress, a green ring with a dot for Open and a purple ring with
a check for Closed, with a coloured edge on the heading. Each row starts with
the same icon. When the milestone is in one repository, rows leave out the
repository name, since the header has it. In progress and Open start open, and
Closed starts folded while the milestone has open issues. On a phone the dialog
fills the screen. A row keeps its pull request
relations: an open issue shows the pull requests that close, reference or
mention it, and a closed one says which pull request closed it when the forge
says. The first page of 30 shows at once from what the server kept, and a live
read replaces it. The live read is skipped only when the server can vouch that
nothing has changed since the kept one: the repository's webhook works and no
delivery about its issues, pull requests or milestones has arrived. While the
dialog is open, a dashboard update that adds, changes or removes an issue of
that milestone reads it again, so the list doesn't go stale. An update with
nothing new for the milestone reads nothing.
There is no footer. At the end of the list a line says how many of the total
are shown, as "4 of 7 shown", and when more wait it offers "Show 3 more" and a
link to the milestone on the forge. Show more stays in the keyboard order while
it reads. When the last page arrives,
focus moves to the first new row on show. Each page, a screen reader hears how
many more were loaded and how many are shown. Escape, the close button and a
click outside close the dialog, and focus returns to the
chip. If a filter has hidden the chip's row since, focus goes to the title
filter, or to the Filters button on a phone.

A row's title opens the issue's pop-up, as on this page, and a pull request pill
opens that pull request's pop-up here, without leaving the page. The pop-up
replaces the milestone dialog: it closes, so one dialog is open and nothing is
stacked under the pop-up. A screen reader hears the pop-up announced as a new
dialog, with focus starting inside it. Escape or the close button ends the
whole chain, not a step back to the milestone dialog, and focus goes back to the
control on the page that opened the first dialog, the row's chip.
An issue's pop-up shows the same chip, among its labels. Its click replaces the
pop-up with the milestone dialog the same way, and a title or pill there
replaces that dialog in turn. Closing the last one puts focus back on the row's
title or the chip that opened the first dialog, and never on something that is
gone. A pull request in an issue's pop-up replaces the pop-up too.
An issue in no milestone has no chip.

A milestone's open and closed counts are of issues only. Pull requests in the
milestone are left out, so the counts agree with the issues its list shows.
GitHub counts them in its own totals, so the dashboard asks for the issue-only
ones. Forgejo counts them in its own totals too, so the dashboard counts the
open issues from its listing and reads the closed ones again only when
Forgejo's own closed count moves.

### A milestone's issues, open and closed

`GET /api/v1/milestones/{forge}/{owner}/{repo}/{number}/issues` lists the
issues of one milestone in one repository, open and closed, for a dialog. It
reads the forge once per open dialog and saves the answer, so `cached=true`
returns the saved read, or a 404 when there is none. When the forge refuses
with a rate limit or is unreachable, the saved read comes back marked `stale`.
Closed issues are never part of the feed or the snapshot.

- A `cached=true` read with nothing saved is a 404, except for the first page
  of `open` or `all` issues of a milestone that has an open issue on the
  board. That answers 200 from the board's open issues with `complete: false`
  and `closedCount: null`, so the dialog has something to draw at once. The
  dialog draws it with the closed count and the Closed group loading, hides
  the progress bar and "N of M closed", then reads again without `cached` and
  replaces the list with the live read (`complete: true`). A saved read
  (`complete: true`) is the whole answer: the dialog draws it and makes no
  second read. Over several repositories the progress shows only once every
  reply is complete. If the live read fails, the open issues stay, marked as
  possibly out of date.
- `state` is `open`, `closed` or `all` (the default). A cursor only works with
  the state it came from; another is a 400.
- `limit` is 1 to 50, default 30, per repository. Items run from the
  newest issue number down. When the list is cut off, `nextCursor` and
  `moreUrl` are set, and both are null otherwise.
- A cursor that lands past the last issue, because issues moved while the
  dialog was open (one was closed, say), answers 200 with no items and a null
  `nextCursor`, so the dialog ends its list with no error. The answer isn't
  saved, so a cursor nobody was given never becomes a saved read: `cached=true`
  for it is a 404.
- Each item has the fields of an issue in the feed, plus `state`, `closedAt`,
  `closedBy` and `linked`. `linked` lists the open pull requests that close,
  reference or mention the issue, and `pullRequests` holds each one's checks
  once, under the same key the feed's rows use.
- `closedBy` is the pull request that closed the issue. GitHub gives it.
  Forgejo's issue read doesn't, so it is always null there.

## Pull requests that close an issue

An issue that an open pull request is set to close shows the words **Closed by**
after its title and labels, then a small link for each pull request: its number
with a hash sign, followed by `draft` when it is a draft. A pull request in
another repository than the issue's adds the repo name before the number. A
pull request that only references the issue goes behind **Refs** instead. Each
word is said once for its links. Screen readers hear "Closed by", the number,
"draft" when it is one, the pipeline's state and "pull request, closes this
issue". Once its checks have a state, the link ends in a glyph in the state's
colour (a check for passed, a cross for failed, an arc for running) with the
state in words for a screen reader, so colour is never the only cue. The pop-up
draws the pipeline in full, with its count (such as 12/44) and the fill that
grows with it, as the pull request's own row does. A pull request with no
checks has no glyph. A pull
request counts when its description closes the issue with a keyword such as
"closes" or "fixes" and it aims at its repo's default branch, the same rule the
pull request page uses for the issues it lists.

The issue's pop-up shows the same links among its attributes, with the
pipeline of each pull request as on the row, and nothing when no pull request
closes it. They are links to the
[pull request page](pull-request-pages.md#pull-request-details), so a middle
or modified click opens that page in a new tab. A plain click closes the
issue's pop-up and opens the pull request's in its place, on the page you are
on, so you stay where you are and the address and the browser history don't
change. On the Pull requests page a pull request the board lists opens with its
actions. One the dashboard doesn't hold (merged or closed, so no longer on
the board) opens read only, as the Related band section above says. If you
open another pop-up while that lookup is still on its way, the late answer
opens nothing.
Closing that pop-up puts keyboard focus back on the pill in the list. When
pop-ups follow one another through pills (an issue, its pull request, the issue
again), closing the last returns focus to where the first swap would have
returned it, which is the pill or title that opened the first pop-up. If a
refresh has taken that row away, focus goes to the first filter control that is
drawn. The links follow the board while the pop-up stays open, and only what
changed is written: a pill whose pull request changed (merged, closed, its
checks) stays the same element, so keyboard focus and an open "+N more" fold
stay, the label chips are drawn again only when the labels changed, and a pull
request the issue doesn't link to changes nothing in the pop-up.

The server works this out, from the pull requests it already holds, so it costs
the forge no request. It counts a draft, and a pull request you hid, but not
one in a repo whose pull requests you ignore. When it merges or closes, the
link goes with the next refresh. In `GET /api/v1/dashboard` each issue has
`linkedPullRequests`, ordered by repo and number, and always present.

A row shows the first three numbers across both words and, when there are more,
a "+N" button that opens the pop-up at its Related band. A pill's icon shows
whether it points at an issue or a pull request: the server sends `kind` on a
closing entry, ref or mention it holds on the board, and on every GitHub
closing entry, since GitHub closes issues only. A pill without one has no icon,
since the reference is written the same way for both. Each pill is a button
that opens that pull request's pop-up on the Issues page, where you are, so your
filters and place in the list stay as they were. Closing the pop-up with Escape
puts keyboard focus back on the pill. The address stays as it is. A pull request
has its own page too, and
`/pull-requests.html?pr=github/example-org/example-repo/12` (or Releases or Bots
for a release or a dependency update) still opens the same pop-up from a link or
a bookmark, then drops `?pr=` so a reload doesn't open it again. A draft while
**Show drafts** is off, or a pull request you hid, opens read only, without the
actions, since it has no row to act from; a hidden one only offers to restore
it. A pull request that isn't open any more opens from a pill in the pop-up as
described above, and from its `?pr=` address the page says so in a note over the
list. Inside the pop-up, a pill to a pull request in a repo the dashboard
doesn't track is a forge link instead, as the Related band section above says.

A pull request's pop-up that opens read only follows the board while it stays
open. When its pull request changes, or leaves the board, the details are read
again and only what differs is swapped, so scroll, focus and open folds stay. A
read that fails is tried again on the next refresh. A pop-up reached through a
`#12` that turns out to be a pull request does the same, and its **Related**
band follows the new read: focus on a pill stays with it, or moves to the close
button when the pill has gone. The status in the header stays as it was when the
pop-up opened. A pull request this page's board doesn't list when the pop-up
opens (a draft while **Show drafts** is off, one you hid, a merged or closed
one) isn't read again unless it appears on the board.

## Pull requests that mention an issue

A pull request can mention an issue without closing it, with `Refs #12` or a
link in its description. In `GET /api/v1/dashboard` each issue lists those open
pull requests as `mentionedByPullRequests`, always present, ordered by repo and
number and with the same entries as `linkedPullRequests`. A pull request is
under one relation to an issue, the strongest it has: closes, then references,
then mentions. One that closes the issue is only in `linkedPullRequests`, even
if it also says `Refs #12` or links `#12`. One that references it with `Refs`,
`Related to`, `See` or `Part of` is only in `referencedByPullRequests`, even
if it also links `#12` in plain text. One whose `Closes` doesn't close,
because it aims at a branch other than the default, is listed here, as is one
that only links the issue. Merged and closed pull requests follow the same
order: the pop-up reads
the pull request's own description when it draws the band, so the same text
lands in the same group whether the pull request is open or merged. The
server works this out from the pull requests it already holds, so it costs the
forge no request. The
issue's pop-up lists them under "Mentioned by" in its Related band, drawn like
the closing pull requests, and a plain click swaps the pop-up for that pull
request's. The row is absent when no pull request mentions the issue. The rows
don't show them. Pull requests that reference the issue are on the rows, after
the closing pills, and in the Related band under "Referenced by". A row shows
three numbers in all and a "+N" button that opens the pop-up at the band, and
the band shows six and a "+N more" toggle that folds back. A row says once, in
a bold word, how the pull requests are linked: **Closed by** closes the issue
when it merges, and **Refs** only references it. The numbers are drawn as links,
not chips. A draft has a dashed border. A long repository name is cut short.
In the pop-up's Related band every pull request pill says its state in words,
"PR #N · Open", "· Merged" or "· Closed" ("· Draft" for an open draft), so a
pill under "Closed by" doesn't read as if it closes something itself. The word
"Merged" is drawn in the Merged purple; the text is unchanged. The
accessible name says the same words. A closed issue's band reads each pull
request from the issue's own details; a listed issue's reads the board's open
ones. The pills on the row keep the shorter number after their word, and the
band's pills have no such word, because the row's label already says it.
A pill says so in its tooltip ("References this issue, does not close it") and
in its accessible name. When the pull request's title is known, the tooltip
leads with it and the sentence follows on a second line. The same text shows
under the pill when it has keyboard focus, since a tooltip needs hover; Escape
hides it and the pill keeps focus. The pop-up's rows have no line of their own
for it: the row's label and the pill's accessible name carry it. Settings
repeats it under Behaviour, in the Issues card: a `closes` pill's pull request
closes the issue when it merges, and a `refs` pill's does not close it. How a
mention is read is in [Tickets a pull request
mentions](pull-request-pages.md#tickets-a-pull-request-mentions).

## Opening an issue from its address

An issue's pop-up can open from the address. The Issues page opens it when the
address ends in `?issue=` followed by `forge/owner/name/number`, so
`/issues.html?issue=github/example-org/example-repo/12` opens the pop-up for
that issue. The "Closes" pills on [pull
requests](pull-request-pages.md#issues-a-pull-request-closes) open the same
pop-up in place instead. Closing the pop-up leaves you on the page, with
keyboard focus on that issue's title in the list. If your filters leave the row
out, focus goes to the **Filters** button on a phone, or the **Filter by title**
box elsewhere, so it never falls back to the top of the page. A phone's title
box would open its suggestion list. The address loses `?issue=` so a reload
doesn't open it again. If the issue is closed, hidden by your settings, or in a
repo the dashboard doesn't track, no pop-up opens and a note over the list says
why.

## Issues in Settings

The **Issues** section of Settings holds two standing rules, saved with the
account and applied by the server, so they follow you to another browser:

- **Hide the Dependency Dashboard issue** leaves Renovate's Dependency
  Dashboard out everywhere.
- **Ignored issue titles** is a list of up to 20 patterns of up to 200
  characters. An issue whose title matches any of them is left out. A
  pattern matches anywhere in the title and ignores case, so `^Weekly report`
  leaves out every issue whose title starts with those words. Type a pattern
  in **Pattern**, then press **Add**. **Remove** drops an entry. Blanks and
  repeats are dropped. Each change saves as you make it, with no Save button:
  the checkbox on the click, **Add** and **Remove** on the click, and a
  "Saved." note under the card says it landed. A pattern the server refuses
  goes back to the **Pattern** box with its error.
  Next to each saved pattern a small label says how many of your open
  issues it hides on its own: "hides 3 issues", "hides 1 issue" or "hides no
  issues", so a typo that matches nothing stands out. An issue that two
  patterns match counts for both. The server does the counting, so the numbers
  agree with the Issues page. A pattern you just added says "Counted once
  saved" until the save finishes, and the labels follow each save without a
  reload. When a save comes back before the server can count (your first save,
  or one before the first refresh finished), the labels say "Counting…" and the
  page asks again, up to five times two seconds apart. If no count arrives,
  nothing shows next to the pattern.

Because the server applies them, the Issues badge in the navigation, the
Issues page and the Insights issue charts all leave those issues out, and the
Issues page shows "N hidden" in its header, before Sort and Group (a link back
to Settings, plain text at 0). Insights shows no such count. They cover issues
only, not pull requests. The server checks the patterns with Go's own syntax
(RE2), which cannot look ahead or refer to an earlier match, unlike the filter
box on the Issues page. A pattern it refuses is shown beside the list with the
reason, and nothing is saved.

While a setting applies, the page's own field for it is not shown: the **Hide
Dependency Dashboard** checkbox on the Issues page and Insights while the first
setting is on, and the **`Hide titles matching (regex)`** box while the list has
an entry. What you had in those fields is kept, not used, and comes back when
you turn the setting off or empty the list. **Clear filters** changes neither
setting.

The issues page filters like the pull request page: forge, repo, title, author,
label, created and updated, plus Group by. Those filters are shared and saved
with your other filters, so a filter set on one page is still set on the other.
A **Refs PR** control adds Any, **Has PR**, **Closes**, **Refs only** and **No
PR**, all but Any with its count; the full wording is the button's tooltip. **Can
start**, **Blocked** and **Outside contributors** carry counts in the same way,
and Any and Anyone carry none. **Has PR** and **No PR** say whether any pull
request references the issue. A close is the strong form of a ref, so **Has PR**
splits in two: **Closes** keeps the issues an open pull request will close, even
if another only references them, and **Refs only** those that are referenced and
that none will close. A mention counts for neither. It finds the issues that are
nearly done, the ones being worked on and the ones nothing is. Only this page's
list is filtered by it, it is saved and restored like the others, and a choice
no issue matches is dimmed and says why, but can still be pressed. On a phone it
is in the Filters sheet. A value other than these in a saved pick is dropped on
load, and so is a closing choice saved before the two controls were merged. The
row's pills still tell a close from a ref. The pull-request-only controls (the
CI quick filters, the quick filters for failing, ready, needs-review and
conflicting pull requests, Show drafts) are not on the issues page. Which
choices a page offers, and how filters are remembered, is in [Remember your
filters](../remember-your-filters.md).

The issue list holds still only while it's in use. A refresh that would add,
remove or move rows waits while keyboard focus is on a control in the list, the
mouse rests on it, a menu or explanation on a row or another pop-up is open, or
live updates are paused, and then lands by itself: move focus or the pointer off
the list, close the pop-up or resume. A tap or a click leaves nothing held.
Being scrolled down holds nothing either: the page scrolls by what landed above,
so the rows you're reading stay where they are. Nothing needs pressing, and a
change to a filter or the sort applies it too. Only issues the list would show
count: a change to one the filters or the hidden Dependency Dashboard keep out
of sight waits for nothing, and neither does a change to pull requests. When
rows do land, one polite line tells a screen reader ("List updated: 1 added").
A row whose own content changed updates where it stands, and a refresh with no
change leaves every row alone. Sort works as it does for pull requests, and
like them the filter bar is drawn however short the list (see Short lists in
the pull request pages doc).
