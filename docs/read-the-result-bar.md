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

The navigation pill keeps the unfiltered totals. Issues and Bots draw the same
header and bar with their own noun. Releases has its own, described in
[find and open a release](find-and-open-a-release.md).

On a phone **Filters** opens the Filters sheet instead, and shares a line with
**Clear filters** under **Sort** and **Group**. Clearing from the keyboard moves
focus to the filter bar, since the button turns off.

## Short lists

A page with one row, or none, draws the same filter bar as a long list, so a
live update doesn't remove a control under you. The bar isn't drawn before the
first snapshot arrives.

- **Sort** and **Group** are always drawn. **Group by repository** needs two
  repositories, **forge** two forges and **milestone** (Issues only) a row in a
  milestone. A grouping that would change nothing is disabled and says why in
  its own words, as in **Group by forge (one forge)**. The same goes for the
  **Sorted by Repository** choice over one repository. The other sorts stay
  enabled.
- A saved sort or grouping that doesn't apply isn't used. It comes back when it
  applies again.
- The repo, author and **Labels** filters are drawn while they have a value to
  list, even only one. A value every row has shows in place of **All**.
- **Created** and **Updated** are drawn while some row is in one of their
  ranges, or one is picked.

If a control held focus when it went, focus moves to the first control still
drawn, or on a phone to the **Filters** button. All of this holds for Issues
and Bots too.
