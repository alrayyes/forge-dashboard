# Read the rate limit gauges

For GitHub, the dashboard grades each budget by how much is left. Each gauge on
the **API limits** tab of Insights reads "N of M left" ("points left" for
GraphQL), with the time the budget resets.

A forge that has no request limit, such as Forgejo, says "No limit." with no
bar. A forge that has one but sent no figures says "Not reported."

| Level      | Meaning                    | What you see                                                           |
| ---------- | -------------------------- | ---------------------------------------------------------------------- |
| `ok`       | At least 20% left.         | Nothing on the overview, and a green gauge on Insights.                |
| `warning`  | Under 20% left.            | The count and reset under the forge pill, and an amber gauge.          |
| `low`      | Under 5% left.             | A red gauge, and an amber note in the live status with the count left. |
| `exceeded` | Nothing left, reset ahead. | A red gauge that says "Rate limit exceeded", and the live status too.  |

A spent budget stops counting as exceeded once its reset time has passed, even
before the next refresh confirms it. A `low` note goes away at its reset too.

## What the dashboard does meanwhile

The data stays visible. The dashboard keeps the last pull requests, issues and
repositories it fetched, marked stale, and the live control's updated time says
how old they are. On GitHub, it also asks for less:

- Under 5% left, the next scheduled refresh waits for the reset plus 30 seconds,
  and never longer than an hour.
- With the budget spent, it skips that forge's refresh and its CI polling until
  the reset, because the request would fail and still count.
- Background work stops at a [reserve](the-reserve-for-your-own-actions.md), so
  your own actions keep working longer.

**Refresh now** runs at most once every five seconds. It also reads again what a
scheduled refresh takes from memory, such as each repository's advisories and a
branch's rules, so it costs more than a scheduled refresh.

## After the reset

At the reset the page reads the dashboard again, and the controls that were
locked come back with a toast. Other forges are unaffected the whole time.
