# Design

## Context

See `proposal.md` for why. Current state, read on 2026-11-29:

- A verified delivery starts a debounced refetch of the repository it names, no
  sooner than 30 seconds after the last and held back by the budget reserve. A
  delivery naming no repository starts a full refresh at once.
- A `closed` pull request delivery also takes the row off the board before the
  refetch, and `reopened` lifts that hold (`docs/webhooks.md`). This event fact
  is already trusted and stays, and follows the ordering rules once it goes
  through apply.
- The delivery ID is logged, not used to skip duplicates.
- The scheduled refresh stretches to four times `REFRESH_INTERVAL` (up to two
  hours) while every forge is reachable, every repository was fully read and
  each has a webhook the live check calls healthy. It rests while nobody uses
  the dashboard and no auto-merge or auto-update is pending
  (`docs/rate-limits.md`).
- The first refresh after a start, a manual refresh, a sign-in, the catch-up
  after a rest and every sixth real refresh are full passes. In the other
  scheduled passes, GitHub repositories whose probe stamp is unchanged and whose
  webhook covers checks are skipped. The stamp does not move when a check run
  finishes.
- The GitHub hook did not subscribe to `push`; the Forgejo hook did. #5249
  has since added it, with the other events the board needs.
- Forgejo has
  [no commit status event](https://codeberg.org/forgejo/forgejo/src/branch/v16.0/forgejo/modules/webhook/type.go),
  and reports an Actions run only when it finishes. The Forgejo hook list and
  docs no longer name a `status` event (#5258).

What the forges document:

- GitHub
  [does not redeliver failed deliveries automatically](https://docs.github.com/en/webhooks/using-webhooks/handling-failed-webhook-deliveries),
  and a delivery fails after 10 seconds.
  [Manual redelivery covers three days](https://docs.github.com/en/webhooks/testing-and-troubleshooting-webhooks/redelivering-webhooks).
- A redelivery
  [keeps its delivery ID](https://docs.github.com/en/webhooks/using-webhooks/best-practices-for-using-webhooks).
- GitHub
  [says deliveries may arrive out of order](https://docs.github.com/en/webhooks/testing-and-troubleshooting-webhooks/troubleshooting-webhooks)
  and to order them by the timestamps in the payload. No sequence number was
  found.
- [Forgejo's webhook page](https://forgejo.org/docs/latest/user/webhooks/) shows
  a delivery ID and says nothing about retries or ordering.

## Goals / Non-Goals

**Goals:**

- Never show a guess as a fact.
- One place that decides what wins.
- Any delivery may be late, duplicated or lost without leaving data wrong past
  the next reconciliation that reads it.

**Non-Goals:**

- Guaranteeing that every delivery arrives.
- Fewer refreshes before the disagreement counts justify it.

## Decisions

### One apply path

```
 webhook ----> adapter --> facts ------+
 refresh ----> adapter --> snapshot ---+--> apply --> store --> API --> UI
 poll -------> adapter --> facts ------+      |
 action ok --> adapter --> facts ------+      +--> doubtful --> targeted fetch
```

Rejected: separate update code for webhooks and refreshes, which gives two
versions of the truth.

Today the stream sends the whole snapshot, plus a `run` event per watched run.
It will send one message per changed subject, and the page decides what to
redraw (#5255).

### Ports and adapters

- `apply` does no I/O. It takes stored state and a fact or a read, and returns
  what changed and what needs fetching.
- Reading a forge's payload or event name happens in that forge's adapter, not
  in the HTTP layer.
- Dependencies point inwards: the core imports no adapter and no HTTP code. CI
  checks its direct imports. The API call counters it already uses import
  `net/http` themselves, and stay.
- Facts are plain data that can be serialised, and enter through one port. That
  keeps open running webhook receipt as its own service later.

These are targets. Today some parsing sits in `internal/api` and event names are
matched in the core; each moves as its kind is translated.

No message broker now. The port is served in process, and a restart loses what
is queued, which reconciliation already covers. A durable queue becomes worth
its cost if receipt is split out, or if lost deliveries show up in what
reconciliation finds after restarts. It would not replace reconciliation or the
ordering rules: a delivery that never arrives is never queued, and the forge may
still send them out of order.

### Translate on the way in

An
[anti-corruption layer](https://learn.microsoft.com/en-us/azure/architecture/patterns/anti-corruption-layer)
at each adapter. A fact is partial: a field it does not mention stays as it was.
Identifiers needed for actions stay opaque to the core. Rejected: translating
only at the API, which lets forge shapes into the store and the rules.

Starting set: item changed, comment activity, review changed, check reported,
branch moved.

An adapter decides a fact's kind from the signed body, never from a header
alone. Replaying a signed body changes nothing.

### One event can change several rows

An adapter names what the payload names: a repository, a number, a branch or a
commit. Apply finds every stored row those keys reach. It writes what the event
states and marks the rest doubtful. A bot's pull request is the same row as any
other, shown on another page, so it needs no second update.

| Event                | Rows reached                                                                                                      |
| -------------------- | ----------------------------------------------------------------------------------------------------------------- |
| Check or status      | Every pull request with that head commit, and the main branch if it is its tip                                    |
| Push to a branch     | Its main branch row if it is the default branch; pull requests with it as base, or as head in the same repository |
| Pull request changed | That row, its stack neighbours, and issue links                                                                   |
| Pull request merged  | Also the base's main branch row, other pull requests on that base, retargeted children and the issues it closes   |
| Review or thread     | That pull request's review state, counts and mergeable                                                            |
| Comment              | The issue or the pull request, whichever the payload says                                                         |
| Issue changed        | The issue row, and every pull request that closes, mentions or references it                                      |
| Release              | The main branch row                                                                                               |
| Advisory alert       | The main branch row                                                                                               |
| Branch rule          | Pull requests on a matching base                                                                                  |
| Repository           | Every row of that repository                                                                                      |

Match checks by commit, not by the pull request list in the payload, which
GitHub
[leaves empty for a fork's branch](https://docs.github.com/en/webhooks/webhook-events-and-payloads#check_run).
Each subject that changed gets its own stream message (#5255). Auto-merge and
auto-update react to what apply changed, not to the raw event.

Today's whole repository refetch covers all of this by accident. Targeted
fetches lose that, so the table comes before step 4. It is a starting list to
confirm against real payloads.

### Ordering

These rules apply to facts from events.

| Case                          | Rule                                                                  |
| ----------------------------- | --------------------------------------------------------------------- |
| Pull request or issue         | Apply only if the forge's `updatedAt` is newer                        |
| Same time, different content  | Mark doubtful and fetch                                               |
| Older fact, field not yet set | Mark doubtful and fetch                                               |
| Check                         | Key by commit, source (app or workflow), name, starting event and run |
| Same run and attempt          | State only moves forward                                              |
| Later attempt of a run        | Replaces the earlier attempt                                          |
| Another run                   | Replaces only what today's reads replace (below), else both are kept  |
| Commit status                 | Order by ID or timestamp                                              |
| Check for an unknown head     | Hold it, or fetch                                                     |
| New head commit               | Old checks no longer describe the row                                 |
| Closed or deleted             | Stays removed until a newer reopen, or until the removal is forgotten |
| Unknown item                  | After a restart or once removal is forgotten, fetch, no create        |
| Mergeable, behind, overall CI | Fetched, or computed from complete data only                          |

Replacement follows `WithoutReplacedCancelled` on a pull request, which only
drops a cancelled check that ran again, and `SupersededRuns` on a main branch.
Where a payload can't tell, fetch.

Delivery IDs may be used to drop duplicates early. Correctness does not depend
on it.

### A refresh is a snapshot of a scope

It states what it read completely, and may remove only inside that scope. A
failed, partial or skipped read removes nothing. A complete read replaces what
is stored for its scope and removes what it no longer lists. It loses only to an
event that is strictly newer by the forge's own ordering (`updatedAt`, a later
run or attempt, or a state further along in the same attempt), and it does not
bring back an item inside its removal bound. Where the two can't be compared, a
read that started after the event arrived wins. One that started earlier causes
one more fetch, whose answer stands. Polls and targeted fetches follow the same
rule, and respect the debounce and the budget reserve like any other fetch.

### What is kept, and for how long

The snapshot holds what is open now, not a history. A merged or closed pull
request or issue is removed, together with what is stored about it. Finished
action outcomes keep their own age limit. What outlives the row has a bound:

- A removal is remembered until a read that began after it and listed its
  repository's items of that kind stops listing it, or the settle window passes
  (`defaultSettleWindow`). A read left behind that began before the removal
  doesn't bring the item back, and keeps the removal remembered until it lands
  or is given up on.
- Checks held for an unknown head are dropped once a complete read of the
  repository that started after they arrived does not name that commit, and
  after a day at the latest.
- At most 512 facts are held at once, so a busy repository whose pull requests
  aren't stored can't grow the list until the next full read. The oldest is
  dropped first; that loses only a shortcut, as a full read names the row
  itself. Holding a fact is amortised constant time: those already held are copied
  only when one is removed or the list outgrows its array.
- The log of recent facts and the disagreement records are capped by age and
  count.
- A repository that is no longer tracked takes its rows and held facts with it.

A removal missed by webhook is caught by the next complete read that no longer
lists the item.

### Reconciliation is the guarantee

Keep today's schedule. An action's result is applied only after the forge
accepts it. GitHub's redelivery API is not used: it covers three days and one
forge, and a refresh recovers the same state.

Each disagreement is recorded: which field, and which kind of fact last wrote
it. Only items a refresh actually read are compared, so a skipped repository
proves nothing. It counts as a disagreement only when the read describes the
same version (same `updatedAt`, or same run and attempt); other differences are
counted separately. A state that only moved forward is not a disagreement.

Known gap to close or accept, on GitHub: a lost check delivery can survive every
incremental pass, because the probe stamp does not move. With healthy webhooks
at default settings the next scheduled full pass can be hours away (about eight
by this arithmetic: six passes of 80 minutes). A manual refresh, a sign-in or
the catch-up after a rest ends it sooner. The CI poll narrows this for checks it
still watches, which on GitHub leaves out reruns of finished checks. A lost pull
request or issue change should move the stamp and be read at the next refresh.

### Compare before showing

1. Send refreshes through apply, with no change in behaviour.
2. Translate check events and compare with later fetches, without showing them.
3. Show the facts that prove reliable.
4. Replace repository refetches with targeted ones.
5. Only then consider refreshing less often.

Steps 2 and 3 start with check facts, then take the other kinds one at a time.
Every subscribed event ends up with a declared handling (#5250): translated into
facts, refetched, or ignored with a reason. A test fails when one has none.

Anything unproven, and any unknown event, falls back to today's refetch.

### Not event sourcing

Current state is stored. A short log of recent facts may help debugging.
Rejected:
[event sourcing](https://martinfowler.com/articles/201701-event-driven.html),
where state is derived from the events. Ours can lose events.

### Subscribe to what the board needs

Both webhooks gain the events the board's data needs (#5249), and the GitHub App
gains the permissions for them.

## Risks / Trade-offs

- A wrong translation shows wrong data with confidence → compare before showing.
- More logic than today → one apply path, introduced with behaviour unchanged.
- A forge's `updatedAt` has coarse precision → ties are fetched.
- Doubtful values add a visible "rechecking" state → only where a value can't be
  derived and has to be fetched.

## Migration Plan

Each step above ships on its own and can be reverted on its own. Bump
`cacheSchemaVersion` when the saved shape changes, payload included, so an older
shape is discarded and refetched rather than misread.

## Open Questions

- How stale may a check be after a lost delivery? Needed before step 5.
- What the payloads of each forge really contain has to be confirmed from real
  deliveries in step 2.
