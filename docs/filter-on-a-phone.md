# Filter on a phone

Below 760px wide the filter bar folds down, so the first screen shows pull
requests. Closed, it's the title filter, **Sort** and **Group**, then
**Filters** and **Clear filters**, with the active filters as chips below. Tap
a chip to remove that filter without opening anything.

The button's count, as in "Filters (2)", is how many filters are on: each pill
group, repo, author, each label, created, updated and Show drafts.

## The sheet

**Filters** opens a bottom sheet with everything else: the pill groups
(Show, Forge, CI, Merge, Review), **Show drafts**, and the repo, author, label,
created and updated controls. **Sort** and **Group** stay out of the sheet, on
their own line under the search field.

- Filters apply as you change them.
- **Show N results** closes the sheet and says what you'd see, so a refresh
  can't change something you're editing. A screen reader hears the count as it
  changes.
- **Clear filters** resets everything and leaves the sheet open on the full list.
  It's off while no filter is on.
- Escape, the close button or a tap outside closes the sheet and returns focus
  to the **Filters** button.

On wider screens **Filters** opens the filters in place instead of in a sheet.
See [Read the result bar](read-the-result-bar.md).
