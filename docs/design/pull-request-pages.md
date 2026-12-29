# Pull request pages: how they work

This is the long reference for the pull request row, its pop-up and the pages
built on them. To use them, start with the short pages instead:

- [Read a pull request row](../read-a-pull-request-row.md).
- [Open a pull request pop-up](../open-a-pull-request-pop-up.md).
- [Read the pull request details](../read-the-pull-request-details.md).
- [When the pop-up can't reach the forge](../when-the-pop-up-cant-reach-the-forge.md).
- [Labels on a row](../labels-on-a-row.md).
- [Repositories on a row](../repositories-on-a-row.md).
- [Find a pull request by number](../find-a-pull-request-by-number.md).
- [Read the result bar](../read-the-result-bar.md).
- [See which issues a pull request closes](../see-which-issues-a-pull-request-closes.md).
- [How references and mentions are read](../how-references-and-mentions-are-read.md).
- [Use the Releases and Bots pages](../use-the-releases-and-bots-pages.md).
- [Filter pull requests by status](../filter-pull-requests-by-status.md).
- [When no pull request matches](../when-no-pull-request-matches.md).
- [Hide a pull request](../hide-a-pull-request.md).

## Pull request details

Clicking a pull request row, anywhere on it, opens a pop-up. The row's title is
the button that does it, stretched over the row; the CI pill, the labels, and
the row's own buttons stay clickable on top of it. Each row also says what its
checks did, without a hover: a glyph and a number for each state that has any
checks, by urgency (failed, running, waiting, passed, skipped), in the state
colours of the pipeline dialog, so colour is never the only cue. They sit under
the CI pill, or next to it on a phone. A screen reader gets one label instead,
such as "Checks: 3 failed, 8 passed". Waiting covers queued jobs and checks
nothing has reported yet. Held, cancelled, unknown and not started checks have
no count: the pill's name and the pipeline dialog say those. The counts name no
checks, because the list doesn't fetch their names: the pipeline dialog the pill
opens has the full list. The Main branches page and the bot rows draw the same
counts. On a phone the row's buttons (Merge, and Update branch when the pull
request is behind) are the last tier of the card: after a divider, in a row that
wraps, each as wide as its label and 44 pixels tall. A locked Merge stays there
greyed, except on a confirmed conflict, which shows its warning and a Resolve
link to the forge; the status block directly on top of it says why, and the
button is described by it. The pop-up has the pull request's description, its
comments and the thumbs up and thumbs down reactions on each. The repository
name and number at the top are one link to the item on GitHub (or Forgejo). On
the Releases page the pop-up shows the release notes in place of the
description. A Dependabot or Renovate pull request opens the same pop-up, with
its long generated description folded under a **Generated description** row, set
in small uppercase with a chevron like the Related band's, until you tap it or
press Enter.

### Actions in the footer

The footer of the pop-up has every action a pull request offers, so it can be
acted on from it. The row itself draws only the main one. The footer lists the
main action first (the one the server marks primary), then the others.
**Close pull request** isn't a footer button: it's a choice in the menu of the
state pill in the header, beside **Close with a comment**. Choosing it closes the
pull request at once, with no confirm step, and the pop-up stays open on the
**Closed** state with an **Undo** in the notice. [Close a pull
request](../close-a-pull-request.md) has the steps. A Close the forge refused
has no menu item: its reason is a note at the top of the body, as it is for
any locked button. The issue pop-up's menu draws an icon before each item, so
Close as completed and Not planned differ at a glance; this menu has none. The buttons
have the same states on the row and in the footer: locked with the reason,
queued, in flight and the two-step confirm for Merge. A locked button stays
on screen, greyed, with the reason printed as text beside it or in the
status block under the header, and described to screen readers. A failure shows
as a line on top of the footer, with room for several, and leaves the buttons
usable. Beside the close button, a **More actions** menu (the three dots)
holds Hide this pull request and Hide for 7 days, and on a Renovate pull
request its rebase or the cancel of one. The footer holds **Rerun failed
checks** when CI is failing and the server offers it. Results are spoken
through a status region inside the pop-up, since the page's own is out of reach
while a modal is open. Escape first ends an armed confirm or an open comment
box, and a second press closes the pop-up. The footer follows its
pull request while the pop-up is open: when a refresh changes what it offers,
the footer changes with it, and when the pull request has left the board
(closed or hidden, or merged somewhere else) the footer says so and keeps only
the link to the forge. Merging from the pop-up closes it. On a phone the pop-up
is a full-height sheet whose footer stays at the bottom, with 44 pixel buttons
that wrap.

### Opening from the address

A pull request's pop-up can also open from the address. A page that lists
pull requests opens it when the address ends in `?pr=` followed by
`forge/owner/name/number`, as the links on the
[Issues page](../which-pull-requests-fix-an-issue.md) do, and then drops
that part of the address. A pull request that isn't on the board because it is a
draft or you hid it opens read only, without actions in the footer, except that
a hidden one offers to [restore it](#hiding-one-pull-request). One that
isn't open any more gets a note over the list instead. Closing a pop-up opened
this way leaves you on the page, with keyboard focus on that pull request's
title in the list. If your filters leave the row out, or it was opened read
only, focus goes to the Filters button on a phone, or the title filter box
elsewhere, since the box would open its suggestion list on a phone.

### Loading the details

The pop-up loads when it opens, from `GET /api/v1/pull-requests/details`, and
never as part of the dashboard snapshot, so a forge's budget isn't spent on
rows nobody opens. A title you rest the pointer or keyboard focus on for 150
milliseconds is read early; moving across the list reads nothing. Details the
page has read before (the last 40, in memory, gone on reload) show at once when
the pop-up opens, and a quiet read follows. If the answer is the same nothing
on screen changes. If it differs, only the changed parts are swapped, so the
scroll position, focus and any selected text stay, and a polite note says the
details were updated. If that read fails, the earlier details stay with a note
that they may be out of date. Your own close, reopen or comment on an issue
drops the remembered details. Issues work the same way. The first open of
something not seen yet shows the loading skeleton as before. While the pop-up
is open, a refresh that shows the pull request was updated fetches the details
again and swaps them in place, without the loading skeleton. It shows the
first 50 comments and says so when there are more. The header draws the row's
three tiers as they were when it opened: the CI
slot first (Running, Failed or Passed, the row's glyphs and words) with a
Conflict not confirmed or Blocked pill
beside it when the row has one (a confirmed conflict is the status block's
words alone), then the title, then the attributes as quiet
outlined chips (auto-merge, draft, bot, out of date, labels, and the version on
the Releases page). Each comment carries the
author's 32px avatar in the same ring (the forge's own HTTPS image, fetched by
this server, or an initial if it isn't one or can't load), a relative time, and
an "edited" mark. The avatar and the name are one link to that person's page on
the forge. A deleted author reads "ghost" and isn't a link. Hovering or
focusing a reaction lists who gave it, up to ten names and then "and N more";
Escape hides that list first and a second press closes the pop-up. Reactions
are display only. When the details can't load, it says so in plain words with
**Try again**. If the forge's request budget is spent, it also says when that
resets. A limit with no known reset time shows the forge's own message instead.

### The description text

The text is Markdown and the server doesn't sanitise it, so the page renders
it with [markdown-it](https://github.com/markdown-it/markdown-it). Only a short
list of HTML tags, such as `details`, `a` and `img`, is drawn; any other tag
shows as text. HTML comments such as Renovate's `<!-- rebase-check -->` marker
are hidden (a comment in code stays as written). An image, written in Markdown
or as raw HTML, loads only through the dashboard's own server, and one it
won't fetch shows as a link or as its alt text. Only absolute `http`, `https`
and `mailto` links are links (anything else stays plain text), and they open in
a new tab with `rel="noopener noreferrer"`. Task list items (`- [x]` and
`- [ ]`) show as read-only checkboxes; ticking one changes nothing on the
forge. Emoji codes such as `:robot:` show as the emoji, as the forges
draw them; they become plain Unicode characters, never images, and code stays
as written. Emoticons like `:)` aren't touched. The library and its emoji
table load the first time a pop-up opens.

A fenced code block whose info string names a language (` ```go `, ` ```diff `)
is coloured by that language, in the pull request, release and issue pop-ups,
the Advisories dialog and the changelog page. It draws plain first and takes its
colours in place when the grammar has loaded, so the text and the box don't
move. A block with no language or an unknown one stays plain, as does any block
over 50,000 characters. Colours are never the only carrier: forced colours
shows plain text. The grammars ([Shiki](https://shiki.style/)) load one at a
time, only when a block needs one.

### Links in the header

The header starts with a pill naming the forge, led by the forge's own logo,
and the pill has a line of its own. A forge with no logo shows its name
alone. The pill is always drawn, since the pop-up shows one item.

Below the pill, the repository name and the number are plain text,
`owner/repo #12`. The way out to the forge is one labelled button in the
header, "Open on GitHub" or "Open on Forgejo", with the forge's mark and an
external-link arrow, styled like the close button (32px tall, 8px radius). It
sits beside ⋯ and × on a desktop and under the title on a phone (760px or
less), where it is 44px tall. Its name says it opens in a new tab. It is the
only link to the forge in the dialog, so the footer has no Open on button, and
an item with no web address draws no button. The Pull requests, Issues and
Releases pop-ups share it; the milestone pop-up keeps its own header links.

In the description, release notes and
comments, `#12` and `owner/repo#12` open that item's pop-up in place when the
dashboard tracks the repository. They stay real links to the dashboard's own
address, so a middle click or copy-link still works, and closing the new pop-up
puts focus back where the first one was opened from. A reference to a
repository the dashboard doesn't track stays a forge link, opened in a new tab,
and asks the forge about the item while the pointer rests on it for a moment
(150 ms), or while focus or a press is on it. If the forge has shown it by the
time you click (a merged or closed pull request, say), a plain click opens its
read-only pop-up instead: no Close, Comment or Reopen, since the dashboard
doesn't track that repository. A click before that, or
for an item the forge can't read (missing, no access, a rate limit), just
follows the link to the forge. A middle or modified click always does. Its
accessible name says it opens on the forge. Code, a word like `abc#12`
and text already inside a link stay as written.

### The comment pill

On a row the pill sits in the title cell, after the labels, the linked issues
and the shipped pill, at their size. Its text is 12px, its icon 14px and its
dot 8px across. It is 24px tall, with a 44px tap area on a phone. Its tip
opens to the right and is moved back where it would run off the window.
With no thread open, the count is in the secondary ink, not the faintest grey.

The comment pill on a row opens the pull request's pop-up, not the forge, at
the newest comment it lists: that comment is scrolled into view without
animation, outlined and focused, and Escape puts focus back on the pill. On a
thread the pop-up cuts off, that's the last comment before the "Showing the
first" note, and the note stays pinned to the bottom of the comments. It
leaves that place while focus is on a link or another control inside any
comment, so it never covers it: it then sits after the last comment, where you
scroll to read it. It's pinned again once focus moves out. On a short window,
such as a phone held sideways, a long title and several labels can push the
comments past the bottom of the pop-up. The pill then also scrolls the whole
pop-up, far enough to show the comment area, so the top of the header can go
off-screen; scroll up to get it back. If you scroll or tab elsewhere while the
comments are still loading, the pop-up stays where you put it. When
it lists no comment, or can't load them, it opens at the top, and a successful
**Try again** then goes to the newest one. No other way into the pop-up jumps
to a comment. Only links named for the forge, such as the one in the
header, leave the dashboard.

The pill also counts review comments on lines of code. The pop-up doesn't list
those: under **Comments** it says how many there are and links to the pull
request on the forge, such as "2 review comments on lines of code aren't shown
here. Read them on GitHub". The number in the Comments heading counts only the
conversation. With no conversation comment, that sentence stands in place of
"No comments." Without line comments the pop-up says nothing about them. On
GitHub, the pop-up counts the first 100 review threads and reads "At least" past
that. The pill counts only the first 30, so it can show fewer than the pop-up
even when nothing is new. On Forgejo, a draft's pill counts no line comments,
but its pop-up does. The count is also read when the pop-up loads, so it can be
newer than the pill's. A pop-up opened from a `#12` reference to a pull request
the board doesn't list never mentions line comments.

### When the forge can't be read

The server keeps the last good read of each pull request, issue and release
pop-up, newest 500, and drops a forge's reads when you disconnect it. When a
read is rate limited (429) or the forge can't be reached (502) and a read is
kept, the answer is that read with a `stale` marker: why it failed and, where
the forge said, when the limit lifts. `readAt` is when the shown content was
read. It is the same for every forge. A refusal (403) or a missing item (404)
stays an error. Adding `cached=true` to the request answers the kept read alone
without asking the forge, so a pop-up can show something the moment it opens.
A pop-up that shows this answer says the content may be out of date.

A pull request, issue or release pop-up that this tab hasn't opened yet asks
for the kept read first (`cached=true`) and starts the live read at the same
time. When something is kept, it is drawn at once with the note "Showing the
copy kept earlier. Reading the latest." and the live answer replaces it in
place, with no scroll jump or loss of focus. When nothing is kept (404), the
pop-up shows its loading state as before. If the live read fails, the kept copy
stays with the out-of-date note.

A kept answer with `partial: true` was built from a webhook delivery and has no
conversation. The pop-up draws the description and says "Loading comments."
where the comments go, with no count and no "No comments.", and not the
kept-copy note. When the live read lands the comments replace the note. When it
fails the pop-up says the comments could not be read. Whether an answer was
made from a full read is told by `current`, not `partial`.

A kept pull request or issue read carries `current: true` when the server can
vouch that nothing it shows has changed. That holds when no comment, review,
label, edit, close or reopen delivery named the item since the read began or in
the 5 seconds before it, no event nothing declares arrived for its repository in
that time, and the read is under a minute old (a reaction sends no event, so the
minute bounds it). The repository's webhook must also have been working when the
read began and since: switched on and sending those events. A hook seen broken,
or one the dashboard had to create or repair, withdraws every earlier read of
its repository. The page may then skip the live read. It is never set on
Forgejo, which doesn't send those events as webhooks, nor after a restart, nor
on a release. The server holds at most 64 such reads, in memory.

## Back closes a dialog

In a browser with
[`CloseWatcher`](https://developer.mozilla.org/docs/Web/API/CloseWatcher), Escape
and Android's system Back close the open dialog and leave you on the page. The
desktop browser's own Back button doesn't: it still leaves the page. In a browser
without `CloseWatcher`, the page adds a history entry while a dialog is open, so
Back closes the dialog, and removes the entry when the dialog closes another way.
That covers every dialog, the phone's Filters sheet included; with one dialog
over another, each Back closes one.

## Finding a pull request by its number

The title box (`Title, #PR or #issue` on Pull requests and Bots,
`Repo, version or title` on Releases) also takes a number. `2509` or `#2509` lists
the pull requests whose number starts with it, one per repo that has it, and
`25` lists 25, 250, 2509, and so on. A number also lists the pull requests that
close or ref an issue starting with it (the "Closes" and "Refs" pills), not ones
that only mention it. The `#` is optional. The box still matches titles too, so
`2024` finds a pull request with 2024 in its title. It is the same box as the
title search, so it is remembered with the other filters and **Clear filters**
empties it.

Once the box holds text, a **Clear title filter** button appears inside it, in
place of the `/` hint (shown with a mouse). It and Escape (with focus inside the
box) empty the box and reset the title filter alone: the other filters stay as
they are, and focus stays in the box. Escape on an empty box does nothing. The
Insights title box has the same button and Escape, and so does the search box on
Main branches (button label **Clear search**, see [Read the Branches
page](../read-the-branches-page.md)).

## The result bar

The count, whether a filter is on, **Sort** and **Group** sit in the list's
header, above the rows. The last row of the filter bar holds **Clear filters**,
and on a phone the **Filters** button. With no filter the header reads "42 pull
requests" with no **Filtered** tag, and **Clear filters** is drawn but disabled,
so the bar keeps its height. With a filter on it reads "12 of 42 pull requests"
and draws the **Filtered** tag (text, so the state is never colour alone, and
over 4.5:1 in light and dark) and enables the button, which resets every
group. Grouping and sorting hide nothing, so on their own they draw no tag and
leave the button disabled. The sort select is 32px high, and 44px on a phone,
where **Sort** and **Group** take a row of their own. Its options read "Sorted
by Last activity", "Sorted by Created" and "Sorted by Repository". Pressing
**Clear filters** from
the keyboard moves focus to the filter bar, since the button turns off. A polite
live region says the same "N of M" when a filter or a refresh changes the count;
it says nothing on first load. The menu pill is not part of this: it keeps the
unfiltered totals, and its link keeps the numbers in its name. The Issues and
Bots pages draw the same header and bar with their own noun, and Releases has
its own. The
header's count is the one count on screen, and it is the count a screen reader
reads. It stays when a short list draws no filter bar.

## Choices with no results

One rule covers every filter on every page. What draws the control decides
which half applies.

- **A dropdown or list built from the board's data** (Repository, Author,
  Label, Milestone, the Created, Updated and Committed ranges) lists no entry
  that would show nothing. A picked entry always stays so it can be cleared.
  With no entry to list and nothing picked, the control is not drawn, rather
  than left holding only its placeholder.
- **A fixed set of pills** (the quick pills, Auto-merge, Refs, and the Status,
  Advisories, Release and Package pills on Branches) keeps its shape. A pill with
  nothing to show is dimmed, says why in its tooltip and to a screen reader,
  and can still be pressed. The picked one is never dimmed.

The two differ because a list can be long and its entries come and go with the
data, while a short set is found by position. A new pill passes `noMatch` to
`FilterPill`, which has no `disabled` prop, as the Audit log and Milestones
pills do. `web/src/lib/filter-design.test.ts` fails on a disabled pill, a pill
that marks itself empty by hand, or a "(none)" entry.

Sort and Group by order the list rather than filter it, so their disabled
options stay. On Branches and Insights a Forge pill with no result is dimmed
and can still be pressed, and the Forge group is left out only when one forge
is configured.

## Short lists

A page with one row, or none, draws the same filter bar as a long list, so a
live update doesn't remove a control under the reader. The bar isn't drawn
before the first snapshot has arrived, so it appears once the list is known
instead of showing and then leaving. The same holds for the Issues and Bots
pages.

**Sort** and **Group** are always drawn. **Sorted by Repository** and the
grouping options are disabled when they would change nothing over the rows in
view, and each says why in its own words, as in "Group by forge (one forge)".
A title shows only under a pointer, and a native option can't be pressed, so the
option's text is the one place a touch reader meets the reason.

**Group by repository** needs rows from two repositories, **Group by forge**
rows from two forges, **Group by milestone** (Issues only) a row in a milestone,
and **Sorted by Repository** two repositories. The other sorts stay enabled,
even over one row. A saved sort or grouping that does not apply is not used: the
list keeps the server order, or stays flat, and the select reads the default. It
applies again when it can.

The repo, author and **Labels** filters follow the rule under
[Choices with no results](#choices-with-no-results): drawn with one entry to
list, naming it when every row has it, and gone only with nothing to list and
nothing picked. **Created** and **Updated** are too. If a control held focus when
it went, focus moves to the first control still drawn, or on a phone to the
**Filters** button, so the title box's suggestions don't open over the page. In
the Filters sheet on a phone, focus stays inside the sheet.

## Issues a pull request closes

A pull request that closes issues shows a "Closes" link for each, after
its title on the row and among the attributes in the pop-up. The row shows the
first three numbers and, when there are more, a "+N" button that opens the
pop-up at its Related list. An issue in another repository than the pull
request's names its repo. On a row, each pill is a button that opens that
issue's pop-up on this page, and Escape puts focus back on the pill. An issue
the board doesn't list still opens, with a link to its forge, and the pop-up
says plainly if the forge can't show it. Inside a pull request's own pop-up
the pill is a link to the
[Issues page](../read-an-issue-pop-up.md#open-one-from-a-link), so a middle or
modified click opens that page in a new tab. A plain click closes the pull
request's pop-up and opens the issue's in its place without leaving the
page. The address and your filters stay untouched. Screen readers hear
"Closes", the number and "opens the issue".

An issue in a repository the dashboard doesn't track has no pop-up to swap in,
so inside the pull request's pop-up its "Closes" and "Refs" pills are links to
the issue on the forge instead, opened in a new tab. A plain click leaves the
pop-up open, and the accessible name ends with "opens on the forge in a new
tab". The same holds for the pills in an issue's pop-up, which
[the Issues page](../which-pull-requests-fix-an-issue.md) describes.

The server works out which issues those are, and builds the address that opens
each. In `GET /api/v1/dashboard` each pull request has `closesIssues`, always
present, and each entry carries the `pageUrl` that opens it.

## Tickets a pull request references

A pull request that works on a ticket without closing it says so with a keyword
in its title or description: `Refs #12`, `Ref #12`, `Related to #12`,
`See #12` or `Part of #12` (case does not matter, a colon after the keyword
is fine, and `owner/repo#12` names another repo). Several may follow one
keyword, as in `Refs #3, #4 and #5`. The server reads both forges the same
way and lists what
it finds in `GET /api/v1/dashboard` as `refsIssues`, always present. Code, HTML
comments, and link text are skipped, as for mentions, and a ticket the pull
request also closes appears only under closing.

Every entry in `closesIssues`, `refsIssues` and `mentionsIssues` carries a
`relation`: `closes`, `refs` or `mentions`. A ticket is listed under one
relation, closing first, then refs, then plain mentions.

A row shows a "Refs" pill for each, after the "Closes" ones. It is drawn like a
closing pill, so its word is what tells them apart. Its tooltip and accessible
name say it references the ticket and
doesn't close it. The tooltip also shows under the pill on keyboard focus, and
Escape hides it. It behaves like a closing pill: the first three numbers
show, a "+N" button opens the pop-up at its Related list, a press opens the
ticket's pop-up in place and Escape returns focus to the pill, and on a phone
the hit area is 44 pixels. The pull
request's pop-up lists them among the attributes too. The pop-up's Related band
has no line of its own under the Refs or Mentions row: the row's label and the
pill's name say it.

Each of those entries also carries a `state`: `open`, `closed` or `unknown`.
GitHub says whether a closing issue is open or closed, so those entries carry
that. Forgejo entries, and every ref or mention read from the text of a pull
request, have no state to read, so they say `unknown`. Asking the forge for one
per entry would cost a request each. `unknown` is a value of its own: it never
means open, and it never means closed, so a client that draws the state shows
nothing for it rather than guessing.

The dashboard draws a `closed` issue's pill, on a row and in the pop-up's
Related band, with its text struck through and the word "closed" after it, so
the state does not rest on the line alone. The accessible name says it too, as
in `Closes #12, closed, opens the issue`. Pills for `open` and `unknown`
look as they always did.

### What a pill points at

Every entry in `closesIssues`, `refsIssues` and `mentionsIssues` can carry a
`title`: the title of the issue or pull request it names, when the board holds
it. The server fills it from the issues and pull requests it already has, so it
costs the forge no request, and leaves it out for anything the board doesn't
hold (a closed issue, a repo it doesn't track). A client words the pill without
it then, so an unknown title never shows as an empty line. An issue's
`linkedPullRequests`, `referencedByPullRequests` and `mentionedByPullRequests`
carry the pull request's `title` the same way.

Resting the pointer on a Closes, Refs or Mentions pill, on a row or in the
pop-up's Related band, shows the title first and the line saying what the pill
does under it. That is the same native hover text a row's title has. The same
two lines show under the pill on keyboard focus, and Escape hides them with
focus kept. The title is added to the pill's description, not its accessible
name, so the name still starts with the text on the pill. A long title wraps
inside the viewport. The title is shown as text, never as markup.

## Tickets a pull request mentions

Besides the issues it closes, a pull request can mention others: `Refs #12` in
its description, or a link to a ticket in its title. The server reads the title
and description on both forges and lists what it finds, without a closing
reference, in `GET /api/v1/dashboard` as `mentionsIssues`, always present. A
mention is what GitHub and Forgejo both turn into a link: `#12`,
`owner/repo#12`, the address of an issue or pull request page on the forge, and,
where the forge links that form (GitHub),
`GH-12`. It has to stand alone, so `abc#12` and `#12abc` are not mentions,
while emphasis and table markup around one (`**#12**`, `_#12_`, `|#12|`) is
fine. Code and HTML comments are skipped, as they are for closing
references, and a quoted line still counts. The text of a link is skipped too,
whether it is written in Markdown (also the reference style) or as an HTML
anchor, since a dependency update's release notes are full of links such as
`<a href="https://redirect.github.com/org/lib/issues/1234">#1234</a>` that name
another project's tickets. A link counts only by its address, and only when that
is a page on the forge. Only the first 64 KiB of the description is read (cut at
a space, Unicode spaces included, or at the last comma or semicolon outside
brackets when there is none, so a number is never read half-written; a bracket
left open for over 1 KiB there is taken for a stray one, and a link anchor still
open within 1 KiB of the cut loses the text after its tag), and the first 100
references in it, so a pasted changelog doesn't slow the refresh down. Whether a
closing keyword closes depends on the branch the pull request aims at: on one
that doesn't target the default branch (a stacked pull request) `Closes #12`
closes nothing, so it is listed as a mention. A keyword in the title doesn't
close either, so it is a mention as well. A closing keyword takes an ordinary
space before its number, as Forgejo reads it; a no-break or other Unicode space
there closes nothing and the number is listed as a mention. A ticket the pull
request does close is never repeated, and neither is the pull request itself.
The list holds at most 20, counted after the closed ones are taken off.
Comments, reviews, and commit messages are not read.

Each entry says whether the dashboard `tracked` it as an open issue it shows.
Where it does, `pageUrl` opens that issue's pop-up; where it doesn't (a closed
issue, a repo not tracked, a pull request), `url` is its address on the forge.

The pull request's pop-up shows each one among the attributes, after the issues
it closes, as a "Mentions" link drawn like the "Closes" ones. A tracked ticket
opens on the [Issues page](../read-an-issue-pop-up.md#open-one-from-a-link) in a
new tab on a middle or modified click, and its pop-up in place of this one on a
plain click. One the dashboard doesn't hold (a closed issue, a pull request)
keeps a link to its forge, which a middle or modified click follows in a new
tab. What a plain click or tap does depends on its repository. In a tracked one
it always opens the item's pop-up in place, at once, with a loading state, and
screen readers hear "opens its details". If the forge can't show the item, the
pop-up says why and the link in its header leads to the forge. A resting
pointer, keyboard focus or a press held on the pill reads the item ahead, so
the pop-up can open already filled. A quick tap asks only when the pop-up opens.
Until the forge
answers, the pop-up shows [no status and no buttons](../close-an-issue.md). In a
repository the
dashboard doesn't track, the pill works like a `#12` in the description: screen
readers hear "opens on the forge", the forge is asked while the pointer rests
on the pill or focus or a press is on it, and a plain click opens the read-only
pop-up only once it has answered. A click before that, or on an item the forge
can't read, follows the link. Closing either pop-up puts focus back on the pull
request's title. The "Closes" and "Refs" pills are described above. The first
two show, and the rest sit behind a "more" button that opens them in place, as
with the closing ones. With nothing mentioned, the pop-up shows no label and no
empty space. The rows show no mentions. A ticket the pull request references
with a keyword is a "Refs" pill instead, not a mention.

## Labels on a row

A label is an outlined chip in the app's own text colour, with the forge's colour
as a small dot before the name and no solid fill, the same in the pull request,
bot and issue lists, in both pop-ups and in the label filter. A scoped label such
as `kind/bug` shows its scope (`kind/`) muted and the value in the normal tone;
its accessible name is the whole label. A row shows two labels. With more, a
**+N** button follows, named "N more labels", with `aria-expanded`. Press it
(click, tap, Enter or Space; hovering does nothing) to open a popover with every
label. Escape or a press outside closes it, and Escape puts focus back on the
button. Each label, in the row or the popover, is plain text: clicking it opens
the row's dialog like the rest of the row and does not change a filter. The
Labels select filters, and a label picked there leaves the chips on the rows
as they were: outlined, with the label's dot. The filter shows in the
Labels control and, on a phone, in the active-filter summary, the shared
`.filter-chip` button reading "Label bug", with no label colour. The options in
the Labels control are `.pick-chip`s, outlined with a dot, ticked or not. The
meta line stays one height whether a row has none, two or nine labels.

## Activity on a row

One narrow cell, about 138px, holds who the row is from and when: the avatar and
name on top, one dated line below. It replaces the three cells (Author, Created
and Updated) the row had, so the title gets the width. The line carries its own
word and no caption: "updated 6m ago" while the list is sorted by Last activity
or Repository, "opened 3 days ago" when it is sorted by Created. Past 30 days
it is the date instead, with the year when it isn't this year. The age is a
`<time>` element holding the exact value. Hover the line, or Tab to it, and a
tip gives both exact times, Opened and Updated. Escape hides the tip and leaves
focus where it was, and the pointer can move onto the tip without it going away.
The Issues and Bots lists use the same cell.

A forge's bot account, such as `dependabot[bot]`, shows the name and a small
"bot" tag after it, not the "[bot]" suffix.

## Author on a row

A row shows the author's avatar to the left of their name. It is the forge's own
HTTPS image, fetched by this server and passed on, so your browser never
contacts the forge for it. On Forgejo that works only when the image is on the
same host and scheme as the saved instance, or on Gravatar's or Libravatar's
avatar hosts; an avatar on any other host shows the
initial instead. When the forge sends none, the URL isn't HTTPS, or the image
can't load, the row draws the author's initial on a neutral circle in the same
24px box, so every name starts at the same place. A picture sits in a 1px ring
on a light backing, so a dark or transparent bot icon still reads in both
themes. The initial is decorative: a
screen reader hears the name once. The narrow layout (not the phone card) drops
the whole Activity cell, avatar included. Up to 1024px, pull request, Releases
and Bots rows also put the repository above the title, so the title gets the
width of both.

The avatar and the name are one link to the author's page on the forge, opening
in a new tab. The server builds the address from the forge's own web address, so
a self-hosted Forgejo works the same as GitHub. A GitHub bot such as Dependabot
links to its app page. A deleted account ("ghost"), or an address that isn't a
web address, shows the name without a link. Clicking it never opens the row's
pop-up. Issues rows link their author the same way.

## Repository logo

A row, and the Repositories page, show a repository's own logo to the left of
its name when it has one. On Forgejo, that is the avatar set on the repository.
On GitHub, it is the custom social preview image uploaded in the repository's
settings, which is a wide banner, so it is cropped to a small square. The
generated card GitHub makes for a repository with no image is never shown, and
neither is the owner's avatar. The image is the forge's own HTTPS image, which
this server fetches and passes on. On Forgejo that works only when the image is
on the same host and scheme as the saved instance, or on Gravatar's or
Libravatar's avatar hosts; any other host shows the initial instead. On the
Repositories page, a repository with no logo, an image that isn't HTTPS or one
that can't load shows the repository's initial in the same 16px box, so names
line up. On a row the name is shown alone, since the repository column has no
room to spare for the box. On a phone, the Repositories page leaves both the logo
and the initial out, so the name gets the room.

## Long repository names

The page column is at most 1400px wide, centred, on every page, so a row's
status stays near its name on a wide screen. A larger window only adds margin.

On a one-line list the repository column is 180px on pull request, Releases and
Bots rows and 280px on issue rows. On pull request, Releases and Bots rows it
grows by up to 12px once the list is wider than 1386px (a 1540px window). A
repository name of 34 characters, owner included, is cut in either column.

Rows with every column filled share one column width. A row
that's missing its comment counts, its action or both can widen its repository
column to fit the longest name in the list, up to 376px (23.5rem), where there is
room. A row in a stack group shows its step number, then the repository name, in
the column: the group's header names the repository too, but scrolls away in a
long stack.

A repository name that is too long for its column is cut with an ellipsis. Hover
it and the whole `owner/name` shows as hover text, the same as a cut pull
request title. A name that fits has no hover text, since it would only repeat
what the row already shows. Clicking the name opens the pull request, like a
click anywhere else on the row.

## Fields the filters have settled

A row leaves out a field that the filters have already made the same on every
row, so the list shows what differs, except the forge mark. This holds on the
Pull requests and Issues lists and for a group's heading. The Releases and Bots
lists draw the same pull request row, so they follow it.

- **Forge mark:** always shown, whatever the forges in the rows or the Forge
  filter. It is the row's one forge cue, as on Main branches, and the bot pull
  requests that are often all on one forge keep it too. A forge with no mark of
  its own keeps its word badge.
- **Name of the repo:** left off when the repo filter has exactly one repo ticked,
  and when the list is grouped by repo, since each heading already states it.
  Several repos, or none, in a flat list, and every row shows it. The repo's
  logo goes with the name on a list grouped by repo, whose heading says both.
  With one repo picked, a pull request row keeps its logo, so the row looks as
  it does in a mixed list. A repo with no logo has nothing to draw there.
  Issues rows leave the logo off with the name.
- **Author:** left off when the author filter has exactly one author ticked.
  Several, or none, and every row shows it.

The decision counts values and never names a forge, a repo or a person. A field
left off is not lost: the filter that settled it still shows the pick (the
ticked box in the repo or author list, the pressed Forge pill when there are
several forges), and that is where a screen reader finds it. The forge mark is
never left off, so the repo column keeps its place when the name goes and the
rows stay aligned.

## Releases

Release pull requests have their own page, `/releases.html`, reached from the
**Releases** item in the navigation. It is one panel: **Waiting to ship**, the
pull request board over the pull requests the server marks `kind: release`
(release-please's, by its `autorelease:` label, or by its
`release-please--branches--<base>` head branch when release-please failed before
it could label the pull request, as long as the pull request is from the same
repository and aimed at that base), above **Published**, the releases themselves.
The main pull request page lists none of those pull requests, and doesn't count
them.

A waiting row is the main page's row, with the same actions, on one page and in
the order served. Its forge's logo leads it (its name is hidden text for a screen
reader, and a forge with no logo keeps its name tag), and it shows the version
being released next to the title, drawn as the Main branches rows draw theirs: a
tag icon and the version, as a button named "Release v1.2.3, open details". It
opens the pull request's details, as the title does. Merge is offered when the
release can merge, or greyed out with the reason when it can't. A release that is
behind its base branch gets Update branch, and, where its repo has auto-update on
and the pull request's own switch is off, a line saying it follows its own
auto-update switch, not the repo's. A behind row offers Update branch and draws
no pill; it has no standing paragraph about release-please. With no release pull
requests open the section says so.

The page filters itself: the filter bar and the phone sheet hold Status, Forge,
Versions, repository and publish date, and the search box. It takes no filter,
grouping or sort saved on another page, and keeps its own in the address. The
published rows are filtered, sorted, paged and counted by the server, so the page
asks for the shown page alone.

## Filter pills

The pills ahead of the list are four labelled groups, **Forge** (GitHub,
Forgejo), **CI** (Failing, Running, Passing, Cancelled, No checks), **Merge**
(Conflicting, Out of date) and **Review** (Ready, Needs review, Review
requested). Each group is single choice with its own **All**, and the groups
combine: Forgejo with Failing shows the failing Forgejo pull requests. Each pill
is the same 32px outlined pill the Main branches filters use, tinted with the
accent when pressed, and carries a count: the pull requests choosing it would
list, with the other groups' picks applied and its own group's left out, so
**All** is what the other groups leave. On a phone each pill keeps its 32px
drawing inside a 44px tap area. In the phone Filters sheet the same pills sit
above the Repository, Author and Label dropdowns, each with its name written
above it, and the footer button reads **Show N results**. A chip removes one
value, and **Clear filters** resets every group. Every pill is drawn, whatever
the rows hold. One that matches nothing with the other filters is dimmed, keeps
its count and says why, in its tooltip and to a screen reader, and can still be
pressed, so a status can be picked before its first pull request arrives. The
active one is never dimmed. A Forge pill that matches nothing takes keyboard
focus but is not picked: pressing or tapping it shows the reason under the
group. The Forge group is left out only when one forge is configured. A single
pill saved before the groups existed (`pr.quick`) is ignored, and the next save
leaves it out. The pills are the only CI filter: the board header has no
separate CI status dropdown, on this page and Bots. When the filters
leave no row, on this page, Bots and Issues, the list says what is set
and never changes a pick itself. A pill that is the only filter reads as an
answer ("Nothing is failing."), and a pick whose last row has left stays picked.
With more set the message names each (`No pull requests match these filters: CI
Failing, Title "build".`), and each has its own button: **Show all CI states**
(or forges, merge states, review states) puts only that group back to **All**
and moves focus to that group's **All** pill, or to the Filters button on a
phone, where the pills are in the sheet; **Clear title search** empties the box;
any other filter's button, such as the one for a repository filter, removes that
one. On Issues the page's own rules count too: **Hide Dependency Dashboard** is
named with **Show dependency dashboards**, and a hidden-title pattern with
**Clear hidden-title pattern**. A rule your settings apply has no control on the
page, so its button is **Open Settings**. A rule that hides no issue is not
named. The other filters stay. When a refresh empties the list, a status region
says so once and focus does not move. The message goes when a row matches again.
The **Queued** pill shows the pull requests whose row reads Queued. Before the
row's job list is read that is the server's `queuedOnly`: every unfinished check
waits for a runner and none is running. Checks that have already finished don't
change that. With the job list, a check nothing has reported, or one held where
the forge doesn't say the run is waiting, can sit beside the queued one and the
row still reads Queued. **Running** leaves Queued
rows out, so a pull request with one check running and one queued is under
Running only, and a row from a server that sends no `queuedOnly` stays under
Running until its job list is read. A run held for approval counts as Running,
not Failing, unless its row reads Queued. The Insights CI
status chart draws both pills the same way and has a matching Queued bar, so its
bars still add up to the number of open pull requests. The **Cancelled** pill
shows the pull requests whose row reads Cancelled, the ones whose only
non-passing runs were cancelled. A pull request doesn't read Passing while its
row counts a cancelled job. The **No checks** pill shows the pull requests that
have no CI configured. A CI status saved from when the dropdown existed is
ignored, and the next save leaves it out. The **Out of date** pill, on this page
and on Bots, keeps the pull requests whose base branch has moved on, the same
`outOfDate` answer the server sends, though no row draws a badge for it. An
empty pull request is left out. The choice is saved like the other pills. Next
to them an **Auto-merge** control has Any, On, and Off. On shows only pull
requests that have auto-merge armed, Off only those without. On and Off each
carry the count the other filters leave, as the pills do, and a **From** control
does the same for **Outside contributors**; Any and Anyone carry none. The
longer words, such as "Auto-merge on", are each button's tooltip. It combines
with the pill groups, so Failing with Auto-merge On finds armed pull requests
whose checks have since failed. In the phone Filters sheet its choices are 44px
targets at their own width, and a pressed choice keeps its size when
high-contrast mode swaps the fill for a border.

A **Refs issue** control beside it has Any, **Has issue**, **Closes**, **Refs
only** and **No issue**, all but Any with its count. The full wording, such as
"References an issue" or "Refs an issue without closing it", is each button's
tooltip and the active-filter chip's text. The button's name is its label and
count. **Has issue** keeps the pull requests that close or reference at least
one ticket (the ones with a "Closes" or a "Refs" pill), since a close is the
strong form of a ref, and **No issue** the rest. **Closes** and **Refs only**
split **Has issue** in two: one that closes an issue is under **Closes** even if
it also refs another. There is no separate closing control. Like
Auto-merge it is saved with your other filters, comes back after a reload, is
emptied by **Clear filters**, and draws every choice, like Auto-merge and the
pill groups (see [Choices with no results](#choices-with-no-results)). On a
phone it is in the Filters sheet with 44px choices. The pick is shared with the
Bots page, which filters by it too, so a pick made here can leave that list
empty; the control shows it there, and Any or **Clear filters** brings the rows
back. A pick the control does not offer is dropped on load, and
so is a closing choice saved before the two controls were merged. The Issues
page's **Refs PR** control offers Any,
Has PR, Closes, Refs only and No PR.

## Bots

Dependabot and Renovate pull requests have their own page, `/bots.html`,
reached from the **Bots** item in the navigation. Like Releases, it is the pull
request board over the pull requests the server marks `kind: dependency`, with
the same filters, rows, and actions as the main page. Its rows leave out the
**Bot** pill, since every row there is a bot's and the author already names it;
the pop-up still shows it. The main pull request page
lists none of them, so it has no quick filter for bots. A saved quick filter
for bots, from before this page existed, is ignored. With no bot pull requests
open the page says there is nothing to review.

## Keeping a page up to date

The Pull requests page and the Bots page each have a setting, saved on the
server, that keeps every pull request on the page up to date. The browser,
`PUT /api/v1/pull-requests/auto-update/pages` and the `set_page_auto_update`
MCP tool set it, and the dashboard reports both as `pageAutoUpdate`.

In the browser, the **Update all** (Bots: **Rebase all**) dialog offers **Once,
now** or **Keep updating** (**Keep rebasing**), and says what is left alone and
that many CI runs can start. While the setting is on, an **Auto-update all**
(**Auto-rebase all**) switch replaces the button. Focus follows from one to the
other. A run in progress keeps the button, which counts it. Every covered row's
switch, and the one in its dialog, is on and `aria-disabled`: the rows are
described by one line above the list, and the dialog carries its own note. A
refused save is said on the page and the switch shows the saved state.

The button stays while the page lists any pull request. With nothing to do it is
named after the setting (**Auto-update all…**, **Auto-rebase all…**). The title
and confirm of its dialog match. **Once, now** is disabled and neither choice is
chosen, so one press can't turn on the setting. The confirm is `aria-disabled`,
described by a line saying to choose **Keep updating** (**Keep rebasing**).

While it is on, it overrides repositories whose auto-update is off and each pull
request's own choice, and the pull request says `page` in `autoUpdate.source`.
It writes to neither choice, so turning it off brings both back. Drafts,
release-please pull requests, ignored repositories and Dependabot pull requests
that only a refused command could rebase are left alone. It goes by the page a
pull request belongs to, never by the filters. Turning it on runs the pass on the
board as it stands. Who turned it on or off is kept in the server events.

## A failed automatic update

A row whose last automatic branch update failed says so on a full-width line:
"The last automatic update failed." and the reason from
`autoUpdate.failure.reason`, with **Retry**. It shows wherever
`autoUpdate.enabled` is true and a `failure` is sent, whether or not the row
draws the switch. There is no **Dismiss**: the line stands for as long as the
server records the failure.

**Retry** posts `/api/v1/pull-requests/auto-update/retry`, which ends the wait
and tries again. It reads **Retrying…** until a new `failedAt` arrives, the
failure goes, or a minute passes. A rebase asked of Dependabot or Renovate
records no failure, so it has no line.

## Hiding one pull request

A pull request you can't or won't act on yet can be hidden. The **More actions**
menu beside the pop-up's close button has **Hide this pull request** and
**Hide for 7 days**. Hiding from the
pop-up closes it, so the
status message and its **Undo** below are within reach.
A Dependabot or Renovate pull request has no Hide buttons, and the Bots view
has no **N hidden**: close those instead. A failed hide shows as a
line in the pop-up instead. It leaves the list, the quick-filter counts and
Insights at once, with no confirm step, since it is reversible. Nothing is sent
to the forge.

A status message says `Hid PR #123 ‘title’.` with an **Undo** button. It stays
until the next message, and the same restore is in the list below, so it isn't
lost to a timeout. The list header always says **N hidden**, in plain text at
0 and nothing before the first answer. Once anything is hidden it is a button
that switches the hidden ones on and off. It keeps its label and says its
state: pressed (`aria-pressed`) it is filled and carries a tick, with the
dashed outline of the off state gone. Switched on, the hidden pull requests
appear as one group above the main list, under a **Hidden (N)** heading that
labels the region. The group follows the page's sort and active filters, and
its N counts the ones they let through, while the button's N counts every
hidden one. When the filters let none through, the group says so. Each hidden
pull request is drawn as the pull request rows below are: repository, title
with its labels and comment pill, author and times, the CI and merge-state
pills, at the same widths and in the same layout. An outlined "Hidden"
chip, in text and not colour alone, comes first among the title's labels. A
timed hide adds when it comes back ("Hidden · back in 6 days"). **Restore** is
an outlined button in the row's action column, and an "Open (N)" heading
follows the group. Switched off, the page is the main list alone. The row
count, **Update all** and the other bulk actions never count or touch the
group. With none hidden, neither the button nor the group shows.

The row shows what the server holds for the pull request, so its CI and merge
state can be old, and opening the list asks no forge
for anything. It leaves out what needs live state: the linked-issue pills,
the attribute chips, the status block, a waiting chip, a stack's header and every
action but Restore.

Press a pull request in the list to read it in the pop-up; it stays hidden. The
pop-up says it is hidden and has **Restore this pull request** in place of the
other actions. Restoring from there closes it and moves focus to the restored
row.

A hide for days ends by itself. A hide is forgotten once the pull request is no
longer open, while its forge answers. A forge that is rate limited or
unreachable draws no controls on its rows, so Hide is absent there too until it
answers again.
