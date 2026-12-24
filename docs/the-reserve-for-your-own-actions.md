# The reserve for your own actions

On GitHub the dashboard keeps part of each budget for you. Background work stops
once a call would leave the REST or the GraphQL budget at or under the reserve.

The reserve is 10% of the budget, never less than 50 points and never more than
half of it. A 5000 point budget keeps 500. The reserve is fixed, not a setting.

## What waits

Background work waits for the reset, and the board keeps its last data, marked
stale, meanwhile:

- the scheduled full refresh
- the CI and auto-merge polls
- webhook refreshes
- webhook upkeep

A full refresh waits when one costing as much as the dearest of the last three
would take the budget under the reserve. A low budget of either kind holds all
of that work, even work that only uses the other.

**The dashboard estimates this.** The cost of a refresh
is only known afterwards, so the hold goes by the last three. A dearer one can
still dip into the reserve.

A refresh that a webhook delivery asks for waits too. It isn't dropped: it runs
30 seconds after the budget resets, once per repository however many deliveries
arrived. Each repository also has a share of its own, a tenth of the GraphQL
budget an hour, so a busy repository can't spend it all.

## What never waits

Your own actions are never held back by it: Merge, Update branch, the bot
rebases, Close, Enable auto-merge, queued actions, Refresh now, and the refresh
that opening the board after an idle spell starts. They stop only when the
budget is spent.

Forgejo reports no budget, so it has no reserve and is never held back.

## If background work uses too much

Raise `REFRESH_INTERVAL` or set up
[webhooks](how-fast-the-board-reacts-to-a-webhook.md). See
[When the rate limit is reached](when-the-rate-limit-is-reached.md).
