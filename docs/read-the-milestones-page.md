# Read the Milestones page

**Milestones** lists every milestone of the repositories you track, on GitHub
and Forgejo, in one place. Press the flag icon in the header, or find it under
More on a phone.

The page shows the open milestones, the soonest due first, 25 to a page. The count
under the title follows your filters.

## What a row shows

- The milestone's name, as the row's title. Press it, or anywhere else on the
  row, to [read the milestone](read-a-milestone-dialog.md). The repository link
  keeps its own click.
- The forge's mark and the repository, as a link to the milestone on the forge.
- The due date. A milestone past its date says "Overdue since" on an amber
  chip. One with no date says "No due date".
- Its description, cut to one line, or two on a phone.
- How far along it is, in a column of its own with a bar: "4 of 7 closed" and
  "3 open". On a phone it sits under the text. A milestone with nothing left
  open says "All 7 closed" in bold, and one with no issues says "No issues yet"
  over an empty bar.

The row's left edge says what to look at first. Amber is an open milestone past
its due date, green is one with nothing left open, teal is any other open one,
and grey is a closed one or one with no issues. The words say the same, so
colour is never the only signal.

A closed milestone says "Closed" where the due date would be.

You can [close or reopen a milestone](close-or-reopen-a-milestone.md) from
its row.

## Find the milestone you want

- **State** picks Open, Closed, or All. Open is the default.
- The **Due** group offers Any, Overdue, Next 14 days, or No due date.
  Overdue and Next 14 days only look at open milestones.
- **Forge** appears when you track more than one forge.
- The **Search** box matches a milestone's name, repository, and description,
  and marks what matched.
- **Sorted by** orders by due date, progress, last update, or repository.

The filters sit in one bar, as on the other pages. A button that narrows the list
shows how many milestones it would leave. One that would leave none is dimmed
with a dashed edge, and says so if you've picked it. The **Clear filters**
button restores the default view, and is off while no filter is on.

On a phone the bar folds into a **Filters** button, as in
[Filter on a phone](filter-on-a-phone.md).

## When a list is short

A forge that can't be read is named above the list, and its milestones are
left out until it answers. Right after the server starts it may still be
reading your repositories: the page says so and fills in as they arrive.

If a filter, a sort, a search or a page turn can't be read, the reason shows
above the list and the rows you had stay. The message goes once a later read
succeeds. A routine refresh that fails says nothing.
