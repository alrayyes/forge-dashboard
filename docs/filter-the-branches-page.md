# Filter the Branches page

The filter bar sits above the list and reads like the one on the other pages:
search, a labelled row per group, the pickers under **Narrow to**, then **Clear
filters**. Each pill shows how many rows choosing it would give. A group's own
pick never narrows its own counts.

## The groups

- **Status**: All, Failing, Passing, Running, Queued, Cancelled, Waiting for
  approval, Unknown and No pipeline. Queued and Running are separate, so a
  branch sits under one of the two.
- **Forge**: one pill for each forge you've connected.
- **Advisories**: Any, Has advisories, No advisories and Unknown. **Unknown**
  keeps the rows whose answer is unknown, so unknown is never counted as none.
  A partly checked Forgejo repo with a count of zero is also under **Unknown**.
- **Release**: Any, Unreleased work and Failed deployment. **Unreleased work**
  keeps the rows with an **Unreleased** line. **Failed deployment** keeps the
  rows whose newest deployment to an environment failed.
- **Package**: Any, each package type the latest releases published, and None
  for rows with no package.
- **Author**: tick one or more people. It filters on who wrote the newest
  commit. A bot shows a **bot** tag. The control appears once the rows have at
  least two authors.
- **Committed**: newest commit under 1 hour, 24 hours, 7 days or 30 days old.

Every **Status**, **Advisories**, **Release** and **Package** pill shows.
One with no rows is dimmed, and its tooltip and a screen reader say why. You can
still press it, and your pick is never dimmed. A **Forge** pill is offered only
when a row would show under it, or while picked.

## Search

**Search repos, commit messages, authors, jobs** matches the repo, branch,
commit, author and failing job names, and marks each match, even one behind
**+N more**. Press **/** to jump to it. Once the box has text, **Clear search**
appears inside it. Escape does the same, and the cursor stays in the box. Other
filters stay set.

Your filters are kept in the browser and on the server, so they survive
a reload and follow you to another browser. **Clear filters** puts everything back,
sort excluded. It's disabled while nothing is set.

## On a phone

On a screen 760 pixels wide or narrower, the groups move behind a **Filters**
button, which reads **Filters (2)** while two are set. It opens the same sheet
as the pull request pages. A pick applies at once, **Show N results** closes the
sheet and its own **Clear filters** does the same. The person picker there is
named **Author**. The search box stays on the page.

## When nothing matches

The page says what is set and never changes a pick for you. One status pick
reads as an answer, such as "Nothing is failing." With several filters set,
the message names each one, and one button undoes just that one, for example
**Show all statuses** or **Clear search**. With every default branch passing,
the page says so.

## Next

See [Read the Branches page](read-the-branches-page.md) for what a row shows.
