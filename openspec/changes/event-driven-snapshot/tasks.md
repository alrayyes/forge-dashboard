# Tasks

Groups 1 and 2 are #5243, with no change in behaviour but one: a read that did
not cover a removed item no longer ends its hold (#5260, fixed first in its own
pull request). Write each test before its code. The later groups are one ticket
each; their specs are written when the ticket starts.

## 1. Apply path (#5243)

- [x] 1.1 Pin today's results for full, partial, failed, skipped, late,
      repository-scoped and CI poll reads, including reads that overtake each
      other and a poll during an older full read (today's result, a fault
      tracked as #5261); verify the tests pass before any code moves.
- [x] 1.2 Add apply as a pure function of stored state, a read or fact, and a
      given time, returning what changed and what needs fetching; verify its
      tests use plain values only.
- [x] 1.3 Move every refresh write of the snapshot (full, repository-scoped,
      late, CI poll) onto apply; verify 1.1 stays green and no refresh path
      assigns the snapshot itself.
- [x] 1.4 Move the settled and reopened holds onto apply's removal rule; keeping
      the behaviour of #5260; verify with tests for each way a held removal is
      dropped. Issues have no removal event yet: their hold goes live with
      #5251.

## 2. Facts and boundaries (#5243)

- [x] 2.1 Define facts as plain data behind one port; verify with a serialise
      and read-back test. No adapter produces new facts yet.
- [x] 2.2 Resolve the rows a fact reaches by repository, number, branch and
      commit, following the design's table; verify one test per table row, and
      that nothing is created or derived from a fact that can't carry it.
- [x] 2.3 Hold facts that reach no row, with the bounds in the spec; verify each
      bound, and that an untracked repository drops them.
- [x] 2.4 Fail CI when `internal/dashboard` or a package holding apply directly
      imports a forge adapter or an HTTP package; verify by adding a forbidden
      import locally and seeing it fail.
- [x] 2.5 Bump `cacheSchemaVersion` if the saved shape changes; verify an older
      saved snapshot is discarded. No change to the saved shape: held facts live
      only in memory.
- [x] 2.6 Update the docs that describe how the snapshot is written.

## 3. Check events, compared only (#5244)

- [x] 3.1a Translate GitHub `check_run` deliveries and compare them with later
      reads without showing them. The starting event stays empty: a
      `check_run` does not carry it.
- [x] 3.1b Fill in the starting event for GitHub from `workflow_run`
      deliveries. Real ones carry the run's id and starting event.
- [x] 3.1c Translate GitHub `status` deliveries and compare them with later
      reads. Their comparisons don't count towards trusting check facts.
- [x] 3.1d Translate Forgejo deliveries, once real ones confirm what they carry.
      First half done (#8233): `action_run_success` and `action_run_failure` become run
      facts, compared with later reads of the run and counted as `check` comparisons.
      A run run again keeps its id and sends nothing as it starts, so a read
      showing a later job attempt still unfinished is not counted as a
      difference. Second half done: once `check` is proven, a run delivery marks
      the rows of its commit as being rechecked. A recorded real run that failed
      and passed on its rerun is the test fixture.

## 4. Show proven check facts (#5245, after #5249, #5235, #5236 and #5248)

- [x] 4.1a Mark what a proven check fact makes doubtful. GitHub check facts are
      trusted at twenty agreeing comparisons (one per fact) and no
      same-attempt difference; a trusted one marks the pull requests of its
      commit as rechecking and fetches them. Counts, CI and merge state are
      never set from a fact, as a row holds counts, not the checks behind them.
- [x] 4.1b Show the mark in the web client (#5772). The CI pill shows it.
      Forgejo marks from its run deliveries, once proven (3.1d).
- [x] 4.1c Mark main branch rows the same way. The server sends the flag; the
      web client does not draw it yet.

## 5. Every event has a declared handling (#5250, after #5243)

- [x] 5.1 Translate, refetch or ignore with a reason; parsing only in adapters.

## 6. Subscribe to what the board needs (#5249)

- [x] 6.1 Subscribe both forges' webhooks and add the app permissions.

## 7. The other event kinds

- [x] 7.1 Pull request and issue changes (#5251, after #5250). States, labels
      and titles are compared with later reads, and a proven title is shown from
      its delivery. A proven label set is shown the same way, with the colour
      of each label from GitHub's delivery; Forgejo's wait for a recorded Forgejo
      label delivery. A closed,
      merged or reopened state needs no proof to show: the settle path takes
      the row off, or lets it back, as the delivery arrives.
- [x] 7.2 Reviews and comments (#5252, after #5250). Both adapters read them
      into facts and apply reaches the rows. A submitted review's verdict and a
      new comment's time are compared with later reads and recorded, and so is
      a thread opened again. A proven pull request comment dates its row from the
      delivery. Each comment fact also names the comment: its id, author, body,
      time, and kind. The conversation comments of a thread are held from them,
      and a full read of the thread is compared with them by ids, count, author and
      text, and recorded as `commentList` (#7908, #7941). Once `commentList` has
      twenty agreeing comparisons and none that differed (the gap and webhook
      checks guard the rest), a kept-only read of an item opened
      after the server started is answered with the held comments, and without
      `partial` (#7908). An edit of a comment never held keeps it partial.
      A request for changes sets its pull request's review decision from the
      delivery once requests for changes, counted on their own, are proven, and
      the row is still fetched (#8234). A proven approval shows nothing, as it
      doesn't state the decision. Done (#8234): once reopened threads are proven,
      one marks its pull request as rechecking, and a row that counts no open
      thread counts one from the delivery. Only a person reopening a thread sends
      one, so on 2027-01-01 none had been compared and the gate is shut.
- [x] 7.3 Pushes (#5253, after #5250 and #5249). Done: both forges translate a
      push into a fact with the branch's new tip, and each tip is compared with
      the next complete read and counted, against pull requests' base commits
      too. Once proven, on a count each, a push marks the pull requests with the
      branch as head or as base doubtful. Earlier records had differences,
      classified in `docs/design/webhooks.md` (#8310). Forgejo's counts started
      over (#8234), as theirs were made by older rules, and the record read on
      2027-01-01 has no push difference on either forge. Showing a pushed tip
      was dropped by the owner's decision of 2026-12-29 (#8234). A repeated push, or one that follows the push just before the one
      compared, is not compared again, so a delivery counts once. A push two
      or more back is taken as new, and so is a branch made again at an
      earlier commit.
- [x] 7.4 Releases, advisories, rules and repositories (#5254, after #5250 and
      #5249). Done: every event reaches its rows, and a GitHub release's tag is
      compared with the next complete read and counted, and so is a Dependabot
      alert's severity, and so is a branch protection rule's up-to-date
      requirement. A proven kind of these marks the rows it reaches as
      rechecking and has them read, and sets nothing else. Done (#8234): the
      GitHub release kind is proven by the record, so a published release is
      shown on the main branch row from its delivery and not read. Done
      (#8234): recorded deliveries of alerts, rules, rulesets and repository
      changes are read by test, and a ruleset's up-to-date requirement is
      counted as its own kind. What proof does, per kind and forge: a published
      release is shown on the main branch row; an alert, a branch protection
      rule or a ruleset only marks rows as being rechecked and has them read; a
      change to private changes the repository's row, and a change to public
      never does, by design; an archive takes the repository off the board
      (#8234). On 2027-01-01 GitHub's alerts had one severity difference, and no
      repository, archive or ruleset delivery had been compared, so those keep
      the refresh path.

## 8. Fetch and refresh less

- [x] 8.1 Replace repository refetches with targeted fetches (#5246, after
      #5250).
- [ ] 8.2 Only then consider refreshing less often (#5247).

## 9. One stream message per changed subject (#5255, after #5243)

- [x] 9.1 Send them without losing a change for a slow subscriber, with old
      clients and filters still working: the server side. The page still redraws
      from the whole snapshot.
- [x] 9.2 Make the page update only what a message names: the feed applies
      `subject` and `board` events to its snapshot (`data/subject-events.ts`).

## 10. Report the comparisons

- [x] 10.1 Serve the agreed and differed counts per forge and kind, with the
      differing fields, over HTTP and MCP, from memory.
- [x] 10.2 Keep the counts, which trust rests on, in the database under the
      forge connection and the comparison rule they were made with.
