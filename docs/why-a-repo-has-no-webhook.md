# Why a repo has no webhook

A repo with no confirmed webhook still updates, but on a schedule
(`REFRESH_INTERVAL`) instead of the moment something happens. You don't have to
fix it, but a webhook turns a wait of minutes into seconds.

## Where you see it

- **Branches** shows a "Polling only" chip on the repo. **See why in Settings**
  opens Repositories.
- **Settings, Repositories** shows an amber notice: "N repos refresh on a
  schedule instead of instantly". **Show only these** narrows the list to them.
  The notice stays away when every tracked repo has a hook.
- Each repo's row says why in one line. Hover or focus the line for more. Escape
  hides it.

## The reasons

- **Your connection can't manage webhooks on that repo.** The row calls it your
  token. **Fix in Connections** opens Settings, Connections. See [Let the
dashboard manage webhooks](let-the-dashboard-manage-webhooks.md).
- **The forge was rate limited or unreachable.** The dashboard tries again on
  its own. There's nothing to press.
- **The forge refused the request.** The row shows when the next attempt is,
  one hour later. When the forge gave a plain sentence, the longer text repeats
  it in the forge's words.
- **The forge can't reach this dashboard.** A public address on localhost, a
  private network address or plain HTTP is the same problem for every repo. Fix
  `RP_ORIGIN`, and the next refresh creates the hooks.

A reason goes away as soon as the hook exists or the repo leaves the list.

## A repo the dashboard can't fetch

A repo whose fetch failed shows a "Failing since" badge under its name in
Settings, Repositories, with the time the failure began. Its pull requests and
issues are the last ones the dashboard could read. Past the cutoff described in
[Why a forge limits your requests](why-the-forge-limits-your-requests.md), the
badge reads "Still failing since". It goes when a fetch succeeds.

## Don't add a hook yourself

The dashboard creates and repairs its own hooks. A hook made by hand carries a
secret the dashboard didn't write, so it would be rewritten or duplicated. For
how the dashboard looks after them, see
[How the dashboard looks after its webhooks](how-the-dashboard-looks-after-its-webhooks.md).
