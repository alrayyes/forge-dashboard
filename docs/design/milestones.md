# Milestones: how the page works

This is the long reference for the Milestones page. To use it, start with
[Read the Milestones page](../read-the-milestones-page.md) and [Read a
milestone dialog](../read-a-milestone-dialog.md).

The page lives at `/milestones.html`, behind sign-in like the other pages. The
header shows it as a flag icon, with no count, on every window wider than a
phone. A phone lists it in the More sheet, above Insights.

## Where the data comes from

`GET /api/v1/milestones` answers one page of 25 at a time. The request names the
state, due, forge, search and sort picked and the reader's date, and the server
filters, sorts, pages and counts. The reply carries the counts on the buttons,
the forges it could and couldn't read, and `filling` while the server is still
reading. The server emits facts: a state, a due date and the open and closed
counts. The page decides what a row says, such as overdue or done.

A pick asks at once, and typing asks once it pauses for a quarter of a second.
An older answer never replaces a newer one. A pick that can't be read says why
above the list, which stays as it was.

The page reads the shown page again when the stream sends `milestones`, after
the first snapshot of each connection, when the tab comes back to the front,
and when the date turns over. It reads on a minute's timer only while a forge
in the answer isn't marked `pushed`, or the last read failed.

Asking for the list reads a Forgejo repository's milestones again first when
its last read is 90 seconds old or more, since Forgejo sends no webhook for a
milestone being closed, edited or deleted. A closed one therefore leaves the
open list within about two minutes of the page's own minute poll. GitHub's list
is never read for a request. See [Webhooks](webhooks.md).

A forge that can't be read is named above the list. The filters, counts and
list stay as they were for the forges that answered.

## Closing and reopening

The Milestones page, the API and the `close_milestone` and `reopen_milestone`
AI tools can close or reopen a milestone. Only the state changes, and
open issues stay open in the milestone. The new state is stored once the forge
accepts it, so neither forge needs a read to show it. A refusal says why, such as
a missing write permission.

On the page, the control is in the row's ⋯ menu. An open milestone with no open
issues has a **Close milestone** button instead. Closing asks first and reopening
doesn't. Escape drops the question, and a held Enter can't answer it.

The row that was acted on keeps its place until the filters, sort or page change,
even when the filter no longer picks it, so it doesn't vanish under the reader.
A refusal for a row the filters have since left out moves above the list. The
list is read again at once for the counts.

## What a row and the filters mean

- **Overdue** is an open milestone whose due date is before today. **Done** is
  a milestone with issues and none of them open. **Next 14 days** is today through
  14 days on, inclusive. A closed milestone is never overdue.
- The left edge is one of five, first match wins: no issues (grey), done
  (green), closed (grey), overdue (amber) and open (teal). The words carry the
  same meaning.
- A row leads with the name as a button that opens the dialog, described by the
  progress text. Progress has a 220px column of its own. At 760px and narrower
  it sits under the text. Its bar is decoration: the text carries the numbers.
- The default view is Open, any due date, any forge, by due date: dated
  milestones soonest first, then the undated. A page holds 25.
- Each filter button counts what it would leave with the other filters kept.
  The Forge group shows only when more than one forge is tracked.

## Where it differs from the ticket’s drawings

- The drawings' "Showing all 5. Pages of 25" footer was an annotation, so the
  page uses the shared pager, which draws nothing for a single page.
- A milestone dialog opened from this page sends an issue or pull request to
  its own page (`/issues.html?issue=…` or the forge), as this page has no
  pop-ups of its own.
