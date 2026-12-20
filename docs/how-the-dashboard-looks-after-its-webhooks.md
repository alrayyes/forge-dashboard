# How the dashboard looks after its webhooks

Each refresh asks the forge whether every repo's webhook points at the
dashboard. You never copy a URL or secret into a forge.

## What it fixes on its own

- **A repo with no hook** that the dashboard can administer gets one after the
  next refresh, with the current event list. An existing hook of the
  dashboard's is edited, never duplicated.
- **A hook that's switched off or lacks an event** is edited in place. The
  dashboard lists each hooked repo's hooks at most once an hour, so a hook
  switched off later is back on within the hour, with no restart.
- **A changed secret** is rewritten on each hook the dashboard made, never on a
  second hook. The dashboard keeps a fingerprint of the secret it last wrote and
  compares it. It can't read a secret back from the forge.
- **A repo the dashboard can't administer**, an unreachable or rate-limited
  forge and a repo the forge refuses are skipped without failing the refresh. A
  refused repo is tried again after an hour.
- **A public address a forge can't reach** gets no hook, because it would never
  fire. See [Why a repo has no webhook](why-a-repo-has-no-webhook.md).

Requests run at most four at a time, each after a short random pause.

## Forgejo and the Action Run events

Forgejo's hook edit leaves the Action Run events as they were. For a hook
missing them, the dashboard reads it back, and if they're still absent, makes a
new hook and deletes the old one. The new hook has a new id and none of the old
history. Anything you set by hand on the old hook, such as a branch filter, is
lost. The dashboard knows a hook as its own by the path of its URL, so a hand
made hook that reuses the path is replaced too. If the forge still won't keep
the events, the log says which are missing and the dashboard stops replacing
the hook until it restarts. Tick them in the hook's settings by hand.

## GitHub App without the webhooks permission

An App without the repository webhooks permission gets "Resource not accessible
by integration" for every repo. The dashboard remembers that for an hour and
skips the checks, with one warning in the log. Grant the permission and accept
it on the installation. The next check after the hour sees it, and a restart
clears it at once. See
[Let the dashboard manage webhooks](let-the-dashboard-manage-webhooks.md).

## Rotating the secret

There's no button. The secret is generated once, the first time you open Settings.
If it's replaced in the database, the next refresh rewrites it on every hook the
dashboard made. A secret replaced before this check existed isn't detected until
it changes again.
