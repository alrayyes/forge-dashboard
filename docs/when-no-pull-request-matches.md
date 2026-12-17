# When no pull request matches

When the filters leave no row, the list says what's set and never changes a pick
itself. A pill that's the only filter reads as an answer ("Nothing is failing.").
With more set, the message names each, as in `No pull requests match these
filters: CI Failing, Title "build".`, and each has its own button.

- **Show all CI states** (or forges, merge states, review states) puts only that
  group back to **All**, and moves focus to that group's **All** pill.
- **Clear title search** empties the box.
- Any other filter's button removes that one.
- On Issues, **Hide Dependency Dashboard** is named with **Show dependency
  dashboards**, and a hidden-title pattern with **Clear hidden-title pattern**.
- A rule your settings apply has no control on the page, so its button is **Open
  Settings**.

When a refresh empties the list, a status region says so once and focus doesn't
move.
