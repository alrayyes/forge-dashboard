# Design

## Context

See `proposal.md` for why. Current state, read on 2026-11-29:

- A verified delivery starts a debounced refetch of the repository it names.
- The delivery ID is logged, not used to skip duplicates.
- The scheduled refresh stretches to four times `REFRESH_INTERVAL` (up to two
  hours) while every repository has a healthy webhook, and rests while nobody
  uses the dashboard (`docs/rate-limits.md`). The first refresh after a start is
  full, and coming back from a rest refreshes once.
- Every sixth real refresh is a full pass. In between, GitHub repositories whose
  probe stamp is unchanged and whose webhook covers checks are skipped. The
  stamp does not move when a check run finishes.
- The GitHub hook does not subscribe to `push`; the Forgejo hook does.

What the forges document:

- GitHub [does not redeliver failed deliveries
  automatically](https://docs.github.com/en/webhooks/using-webhooks/handling-failed-webhook-deliveries),
  and a delivery fails after 10 seconds. [Manual redelivery covers three
  days](https://docs.github.com/en/webhooks/testing-and-troubleshooting-webhooks/redelivering-webhooks).
- A redelivery [keeps its delivery
  ID](https://docs.github.com/en/webhooks/using-webhooks/best-practices-for-using-webhooks).
- No ordering guarantee or sequence number was found in the GitHub pages read.
  The long [events
  page](https://docs.github.com/en/webhooks/webhook-events-and-payloads) was
  only partly read word for word.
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

The stream keeps one message per subject, and the page decides what to redraw.

### Translate on the way in

An [anti-corruption
layer](https://learn.microsoft.com/en-us/azure/architecture/patterns/anti-corruption-layer)
at each adapter. A fact is partial: a field it does not mention stays as it was.
Identifiers needed for actions stay opaque to the core. Rejected: translating
only at the API, which lets forge shapes into the store and the rules.

Starting set: item changed, comment activity, review changed, check reported,
branch moved.

### Ordering

| Case                          | Rule                                                              |
| ----------------------------- | ----------------------------------------------------------------- |
| Pull request or issue         | Apply only if the forge's `updatedAt` is newer                    |
| Same time, different content  | Mark doubtful and fetch                                           |
| Check                         | Key by commit and name, compare run and attempt, fetch if unclear |
| New head commit               | Old checks no longer describe the row                             |
| Closed or deleted             | Remembered for a while, so a late "opened" cannot revive it       |
| Mergeable, behind, overall CI | Fetched, or computed from complete data only                      |

Delivery IDs may be used to drop duplicates early. Correctness does not depend
on it.

### A refresh is a snapshot of a scope

It states what it read completely, and may remove only inside that scope. A
failed, partial or skipped read removes nothing. It must not overwrite or remove
anything applied from events received after it started. That compares our own
receive order, not our clock with the forge's.

### Reconciliation is the guarantee

Keep today's schedule. A user action reads the forge first. GitHub's redelivery
API is not used: it covers three days and one forge, and a refresh recovers the
same state.

Each disagreement is recorded: which field, and which kind of fact last wrote
it. Only items a refresh actually read are compared, so a skipped repository
proves nothing.

Known gap to close or accept: a lost check delivery can survive every
incremental pass, because the probe stamp does not move. With healthy webhooks
at default settings the next full pass can be hours away (about eight by this
arithmetic: six passes of 80 minutes), plus any rest. The CI poll narrows this
for checks it still watches. A lost pull request or issue change should move the
stamp and be read at the next refresh.

### Compare before showing

1. Send refreshes through apply, with no change in behaviour.
2. Translate check events and compare with later fetches, without showing them.
3. Show the facts that prove reliable.
4. Replace repository refetches with targeted ones.
5. Only then consider refreshing less often.

Anything unproven, and any unknown event, falls back to today's refetch.

### Not event sourcing

Current state is stored. A short log of recent facts may help debugging.
Rejected: [event
sourcing](https://martinfowler.com/articles/201701-event-driven.html), which
needs a complete event stream, and ours can lose events.

## Risks / Trade-offs

- A wrong translation shows wrong data with confidence → compare before showing.
- More logic than today → one apply path, introduced with behaviour unchanged.
- A forge's `updatedAt` has coarse precision → ties are fetched.
- Doubtful values add a visible "rechecking" state → only where a value cannot
  be derived.

## Migration Plan

Each step above ships on its own and can be reverted on its own. Saved snapshot
data needs a version, so an older shape is discarded and refetched rather than
misread.

## Open Questions

- Add `push` to the GitHub hook? Recommended, not yet decided. Without it a
  direct push to a base branch is not known to make mergeable and behind stale.
  It means more deliveries and updating existing hooks or app settings. Needed
  by step 3 for those two values.
- How stale may a check be after a lost delivery? Needed before step 5.
- What the payloads of each forge really contain has to be confirmed from real
  deliveries in step 2.
