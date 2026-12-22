# Offline runners under Needs you

A self-hosted Actions runner that is registered on one of your repositories and
has been offline on two checks in a row adds a line to **Needs you**, after the
leaked secrets and reports. It works on GitHub and on Forgejo. The line names the
runner and says how long the dashboard has seen it offline, which is not when it
stopped. **Open** goes to the repository's runners page on the forge. A runner
that comes back leaves the card on the next check.

## Runs that wait for it

When no runner of that repository is online, the line says how many runs wait
for it, such as "1 run is waiting for it". A row on the
[Branches page](read-the-branches-page.md) whose run only waits reads "Waiting"
and says "No runner is online to take this run" with how long it has waited. The
pipeline dialog says the same under its pill.

The dashboard can't tell which runner a run needs. A repository with any runner
online says nothing of the kind, even if the run needs the one that is offline.

## What it needs

Runner status has no webhook, so the page asks again about once a minute while it
is open and visible. A repository where the forge refuses the read is not asked
again for about an hour. GitHub needs the **Administration: Read-only**
permission, which the App already asks for. On Forgejo only the repository's
owner may list runners.

A disabled Forgejo runner counts as offline. Runners that remove themselves
after one job never appear, nor do runners of an organization or the whole
instance. The dashboard never asks for a runner registration token.
