# Milestones: how the page works

This is the long reference for the Milestones page. To use it, start with
[Read the Milestones page](../read-the-milestones-page.md) and [Read a
milestone dialog](../read-a-milestone-dialog.md).

The page lives at `/milestones.html`, behind sign-in like the other pages. The
header shows it as a flag icon, with no count, on every window wider than a
phone. A phone lists it in the More sheet, above Insights.

## Where the data comes from

One read, `GET /api/v1/milestones`, sent with no state (the API returns open
and closed when state is empty), answers with every milestone of
every tracked repository, the forges it could and couldn't read, and `filling`
while the server is still reading. The server emits facts: a state, a due date
and the open and closed counts. The page decides what is overdue or done, and
filters, sorts and pages them itself. It reads again every minute and when the
tab comes back to the front.

Asking for the list reads a Forgejo repository's milestones again first when
its last read is 90 seconds old or more, since Forgejo sends no webhook for a
milestone being closed, edited or deleted. A closed one therefore leaves the
open list within about two minutes of the page's own minute poll. GitHub's list
is never read for a request. See [Webhooks](webhooks.md).

A forge that can't be read is named above the list. The filters, counts and
list stay as they were for the forges that answered.

## What the page decides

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
