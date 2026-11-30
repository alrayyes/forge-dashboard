# Proposal

## Why

The board is only as current as its last fetch. A webhook says what changed, but
today it mostly triggers a refetch of the whole repository, and refreshes and
webhooks change the snapshot by separate paths. We want data that is reliable
first and current second, with one set of rules for what wins. Spending less
forge budget is a likely benefit, not the goal.

## What Changes

- One apply path changes the snapshot. Refreshes, webhook deliveries, polls and
  confirmed user actions all go through it.
- Adapters translate forge payloads and answers into forge-neutral facts. The
  core and the API never see a forge's payload shape or event name.
- Facts are applied by what the data says (timestamps, run and attempt), not by
  arrival order. Applying one twice changes nothing.
- A value an event makes doubtful is marked and fetched, not guessed. Unknown is
  shown differently from no.
- Reconciliation stays the guarantee, because a lost delivery cannot be
  detected. Every disagreement it finds is counted.
- Facts are compared with later fetches before they are ever shown. A kind of
  event is trusted one at a time; the rest keeps today's behaviour.
- An action's result is applied only after the forge accepts it.
- Both webhooks subscribe to the events the board's data needs.
- One fault is fixed on the way: only a read that covered a removed item may end
  its hold (#5260).

## Capabilities

### New Capabilities

- `snapshot-fact-application`: how facts from any source change the snapshot,
  including ordering, duplicates, removal and doubtful values.
- `forge-neutral-facts`: what adapters translate and what may reach the core and
  the API.
- `webhook-event-handling`: what a delivery of each event does, and what happens
  to one nothing declares.

### Modified Capabilities

- `background-refresh-scheduling`: its scenario promising an immediate refresh
  on a webhook no longer matches the debounced behaviour, and a trusted event
  may later need no refresh at all.

## Impact

- `internal/dashboard` (snapshot, aggregator, debounce, CI poll),
  `internal/api/webhooks.go`, `internal/github`, `internal/forgejo`,
  `internal/settings` (saved snapshot data), `api/openapi.yaml` where doubtful
  or unknown values appear, and for per-row stream messages.
- Existing webhooks and GitHub App settings need the new events and permissions.
- Builds on `cut-forge-api-budget` (debounce, incremental refresh, refresh
  scheduling). Reconcile the two before writing specs, including the catch-up
  after a rest, which that change now says is full, as the code runs it.
- The backend steps do not wait for `split-frontend-by-feature`. Page work,
  including the web app side of #5255, does. That change already owns the
  forge-agnostic frontend (its section 4); this one does not plan a second
  version. It also has the API send answers per row instead of capability flags
  (#5235, #5236, #5248), which showing event facts relies on.

## Out of scope

- Support for another forge.
- Making connection settings and setup forge-neutral.
- Event sourcing. Current state is stored, not an event history.
