# Read the result bar

The count and whether a filter is on sit in the list's header, above the rows.
Under the header is the search row: the search box, **Sort**, **Group**,
**Filters** and **Clear filters**.

## Open the filters

Above 760 pixels wide, **Filters** opens and shuts the filters under the search
row. They start shut. This browser remembers your choice for all five overview
pages. The button counts the filters that are on, as in "Filters (2)".

- With no filter it reads "42 pull requests", with no **Filtered** tag, and
  **Clear filters** is disabled, so nothing moves when a filter goes on.
- **Group** and **Sort** aren't filters.
- With a filter on it reads "12 of 42 pull requests", draws the **Filtered** tag
  and enables the button, which resets every group. The state is never
  colour alone.
- On Issues the count also reads "12 of 42 issues" when a hide rule leaves some
  out, with no filter of your own on.
- The sort select reads "Sorted by Last activity", "Sorted by Created" or
  "Sorted by Repository".
- A polite live region says "N of M" when a filter or a refresh changes the
  count. It says nothing on first load.

The navigation pill keeps the unfiltered totals. Issues, Releases and Bots draw
the same header and bar with their own noun.

On a phone **Filters** opens the Filters sheet instead, and shares a line with
**Clear filters** under **Sort** and **Group**. Clearing from the keyboard moves
focus to the filter bar, since the button turns off.

## Short lists

A page with one row, or none, has nothing to search or sort, so it draws no
filter bar, no **Filters** button and no sort control. Nor is the bar drawn
before the first snapshot arrives.

- The count is the list before any filter, so a filter that narrows a longer list
  to one row keeps the bar and **Clear filters**.
- A single row also keeps the bar while a filter is picked, and while **Show
  drafts** has drafts to reveal. **Show drafts** itself is always drawn, and
  dimmed when there's no draft to show.
- With one row or none after filtering, **Sort**, **Group**, **Created** and
  **Updated** go too. A **Created** or **Updated** value that's set stays drawn
  so you can undo it.
- **Group by repository** needs two repositories, **forge** two forges and
  **milestone** (Issues only) a row in a milestone. As with **Sorted by
  Repository**, every option is drawn while its select is, and one that
  would change nothing is disabled and marked "(none)". When no grouping
  qualifies, the **Group** select goes.
- A saved sort or grouping that doesn't apply isn't used. It comes back when it
  applies again.
- The repo, author and **Labels** filters hide over one row unless something is
  picked in them.

If a control held focus when it went, focus moves to the first control still
drawn, or on a phone to the **Filters** button. All of this holds for Issues,
Releases and Bots too.
