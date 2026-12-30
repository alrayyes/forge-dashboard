# Fix a webhook that isn't updating

Start with the symptom.

## On GitHub, a pull request updates except its CI colour

The hook works but lacks a CI event. The dashboard adds a missing event on its
next hook check, so wait for a refresh instead of editing the hook on the forge.
See [Which events the webhook listens for](which-events-the-webhook-listens-for.md).

## On Forgejo, outside CI shows up late

Forgejo has no commit status event, so there's nothing to add to the hook.
While the pull request's CI is pending, failed or cancelled, the dashboard looks
for the status itself, every `CI_POLL_INTERVAL` to start with.

A pending pull request or a default branch with a job still waiting or running
doesn't back off while someone's using the dashboard. With up to ten
repositories like that, a change shows within about one interval (a minute by
default). With more, they take turns: 20 repositories are read every second
interval, 100 every tenth, and none less often than every 15 minutes.

Otherwise it backs off while nothing changes: up to 15 minutes for pending CI,
such as a status from outside with no job behind it, and up to 5 for failed or
cancelled CI, which it only checks while someone's using the dashboard. A new
status on a pull request that's already green waits for the next refresh.

## The forge shows the delivery failing

The hook's secret doesn't match the dashboard's. The dashboard can't tell a
mismatched secret from a forged request, so it refuses both the same way. Look
for `webhook signature invalid` in the log. The dashboard rewrites the secret on
its own hooks when its secret changes. It can't repair a hook it didn't make, so
delete that one on the forge and let the dashboard create its own.

## A delivery arrives but the board doesn't change

Every delivery is logged with the forge, the event type and the delivery ID:

- `webhook accepted`, `webhook signature invalid` or `webhook token unknown`;
- then `webhook refresh dispatched` once the refresh is queued, which is before
  it runs. A refresh can wait up to 30 seconds. See
  [How fast the board reacts to a webhook](how-fast-the-board-reacts-to-a-webhook.md).

You don't need to change `LOG_LEVEL`. A normal delivery logs at `INFO` and a
rejected one at `WARN`. A refresh that fails logs `scoped refresh failed` with
the repo, the delivery ID and, for a pull request event, its number.

## A repo has no hook at all

See [Why a repo has no webhook](why-a-repo-has-no-webhook.md).

## You moved to another Forgejo instance

A hook still set up on the old instance keeps passing the secret check. The
dashboard ignores its deliveries once the board lists the repo on the new
instance. To cut the old hooks off for good, delete them on the old instance.
See [Move to another Forgejo instance](move-to-another-forgejo-instance.md).
