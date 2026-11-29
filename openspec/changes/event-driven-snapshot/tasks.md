# Tasks

Group 1 and 2 are #5243, with no change in behaviour. Write each test before its
code. The later groups are one ticket each; their specs are written when the
ticket starts.

## 1. Apply path (#5243)

- [ ] 1.1 Pin today's results for full, partial, failed, skipped, late and
      repository-scoped reads, including reads that overtake each other; verify
      the tests pass before any code moves.
- [ ] 1.2 Add apply as a pure function of stored state, a read or fact, and a
      given time, returning what changed and what needs fetching; verify its
      tests use plain values only.
- [ ] 1.3 Move every refresh write of the snapshot (full, repository-scoped,
      late) onto apply; verify 1.1 stays green and no refresh path assigns the
      snapshot itself.
- [ ] 1.4 Move the settled and reopened holds onto apply's removal rule; verify
      with tests for each way a held removal is dropped.

## 2. Facts and boundaries (#5243)

- [ ] 2.1 Define facts as plain data behind one port; verify with a serialise
      and read-back test. No adapter produces new facts yet.
- [ ] 2.2 Resolve the rows a fact reaches by repository, number, branch and
      commit, following the design's table; verify one test per table row.
- [ ] 2.3 Hold facts that reach no row, with the bounds in the spec; verify each
      bound, and that an untracked repository drops them.
- [ ] 2.4 Fail CI when the core imports a forge adapter or an HTTP package
      directly; verify by adding a forbidden import locally and seeing it fail.
- [ ] 2.5 Bump `cacheSchemaVersion` if the saved shape changes; verify an older
      saved snapshot is discarded.
- [ ] 2.6 Update the docs that describe how the snapshot is written.

## 3. Check events, compared only (#5244)

- [ ] 3.1 Translate check events and compare them with later reads without
      showing them.

## 4. Show proven check facts (#5245)

- [ ] 4.1 Show the check facts that prove reliable.

## 5. Every event has a declared handling (#5250, after #5243)

- [ ] 5.1 Translate, refetch or ignore with a reason; parsing only in adapters.

## 6. Subscribe to what the board needs (#5249)

- [ ] 6.1 Subscribe both forges' webhooks and add the app permissions.

## 7. The other event kinds

- [ ] 7.1 Pull request and issue changes (#5251, after #5250).
- [ ] 7.2 Reviews and comments (#5252, after #5250).
- [ ] 7.3 Pushes (#5253, after #5250 and #5249).
- [ ] 7.4 Releases, advisories, rules and repositories (#5254, after #5250 and
      #5249).

## 8. Fetch and refresh less

- [ ] 8.1 Replace repository refetches with targeted fetches (#5246, after
      #5250).
- [ ] 8.2 Only then consider refreshing less often (#5247).

## 9. One stream message per changed subject (#5255, after #5243)

- [ ] 9.1 Send them without losing a change for a slow subscriber, with old
      clients and filters still working. Includes web app work, so it waits for
      `split-frontend-by-feature`.
