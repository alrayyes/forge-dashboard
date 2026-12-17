# Read a milestone dialog

Press the dashed milestone chip on an issue's row to open a dialog for it. It
doesn't open the issue. A click, a tap or Enter all work. The chip's name is
cut with an ellipsis, and a screen reader hears the whole name.

## What the dialog shows

- The milestone's name with an **Open** or **Closed** pill.
- How many of its issues are closed, its due date and when the list was read.
- The repository name, as a link to the milestone on the forge. A milestone
  merged from several repos has one link per repo.
- A description, as plain text and never as Markdown, cut to three lines with
  **Show more**. Where repos' descriptions differ, the first shows, followed by
  how many more differ.
- When it was created and, once closed, when it was closed.

The counts are of issues only. Pull requests in the milestone are left out, so
the counts agree with the list.

## The issues in it

Its issues are the same rows as the Issues page, in sections with a count: **In
progress**, then **Open**, then **Closed**. Each heading folds its section. **In
progress** and **Open** start open. **Closed** starts folded while the
milestone has open issues. When the milestone is in one repo, rows leave out
the repo name.

A row keeps its pull request pills. An open issue shows the pull requests that
close, reference or mention it. A closed one says which pull request closed it,
when the forge says.

The first 30 issues show at once from what the server kept, and a live read
replaces them. While the dialog is open, a dashboard update that adds, changes
or removes one of its issues reads it again. An update with nothing new for
the milestone reads nothing.

At the end, a line says how many are shown, as "4 of 7 shown". When more wait,
**Show 3 more** loads them and a link opens the milestone on the forge.

## Opening an issue from here

A row's title opens the issue's pop-up, and a pull request pill opens that
pull request's pop-up. Each replaces the dialog, so only one is ever open. A
screen reader hears it announced as a new dialog.

Escape or the close button ends the whole chain. Focus goes back to the chip
that opened the first dialog. If a filter has hidden that row since, focus
goes to the title filter, or to the Filters button on a phone.

On a phone the dialog fills the screen. An issue in no milestone has no chip.
