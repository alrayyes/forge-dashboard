# Read the live control

The word in each list card's header tells you whether the board is current.
Press it to open the status details: a 520px panel on a desktop and a sheet
from the bottom on a phone.

## The words

- **Live**: no forge is starting up, being read again or slow. It doesn't
  promise that every row is fresh. A held server error, an unreachable forge's
  last rows or a spent rate limit can leave older rows under **Live**.
- **Paused**: you turned the **Live updates** switch off. It wins over all the
  others.
- **Slow to answer**: a forge is taking longer than the server waits.
- **Starting up**: a forge is still being read after a restart. It wins over
  **Slow to answer** when both apply.
- **Reading again**: likewise, after a settings change.
- **Not updating**: the server hasn't answered for twice the poll interval, or
  the live stream has been down for longer than one interval (never under 30
  seconds). It goes back by itself when updates arrive. Time in a hidden tab
  doesn't count.

The Main branches page has no poll, so only the stream rule applies. Nor has it
forge chips, so one polite line tells a screen reader which forge is slow,
starting up or reading again.

## The status details

The panel lists every forge, with the ones that have a fault first. Each shows
its name and a state pill: **Answering**, **Budget spent**, **Not reachable**,
**Degraded**, **Token rejected**, **Wrong URL** or **Sign-in expired**.

Under the pill sit the forge's API budgets, one gauge for REST and one for
GraphQL where the forge reports them, with what's left, when it resets and the
cost of the last poll. Point at a gauge, tap it or Tab to it, and a label says
how much is left, as on [Insights](read-the-age-charts.md). Forgejo has no
limit and says "No limit."; a forge that sent no budget says "Not reported".
An unreachable one draws no gauge. While the server holds background refreshes
back to keep some budget for you, the details say until when.

A forge with a fault also shows what to do about it, the forge's own
incident report, and where they apply, **Why?**, **What still works** and
**Last failed refresh**.

- **Retry** reads the forge again.
- **Sign in** replaces Retry when the linked account's token was revoked or
  expired, because reading again would fail the same way. It brings you back
  to the page you were on.
- **Copy error details** puts that forge's facts on the clipboard as plain text.
  Addresses, host names, tokens and email addresses are replaced first. If the
  browser refuses the clipboard, the text is shown to select and copy.

## How old the rows are

The details say how old the rows on screen are: "Showing data from 14:32, 3
hours ago". After a failed full refresh, it's the age of the last complete
read. It keeps counting once a second.

For more, see [When a forge is slow or can't be
reached](when-a-forge-is-slow-or-cant-be-reached.md).
