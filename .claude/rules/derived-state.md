---
paths:
  - "web/src/**"
  - "scripts/check-effective-ci*.ts"
---

# Derived state has one home

Each fact has one home. UI state derived from the snapshot and a live source is
resolved once, in one module. Components, filters and counts call it; they
never combine the two.

- The snapshot (what the server last sent) and a live source (the fold of the
  jobs a page watches, the open dialog) can say different things about the
  same pull request for a moment. A reader that applies the live source by
  itself will disagree with one that doesn't (#8087).
- For a pull request's CI that module is `web/src/lib/effective-ci.ts`:
  `effectiveCi` gives the status, counts, awaiting, queuedOnly and failing, and
  `standingFold` decides which fold stands over a snapshot. Don't read `ci`,
  `checks`, `failingCi` or `queuedOnly` off a pull request item anywhere else.
- A reader that holds only an item (a filter, a count) calls `effectiveCiOf`
  in `web/src/lib/live-folds.ts`, which finds the item's fold in the one
  registry the watching page fills (`setLiveFolds`). A dropped stream empties
  it, and every reader falls back to the snapshot together.
- `bun run lint:effective-ci` fails on such a read. The files not yet moved
  are in `scripts/effective-ci-allowlist.ts`. The list only shrinks: a change
  that moves a reader onto the resolver deletes its line.
- A new fact that mixes a snapshot with a live source gets its own resolver
  the same way, with its own lint, not a copy of the rule in each reader.
