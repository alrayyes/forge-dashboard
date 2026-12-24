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

A queued pull request says it too, on the Pull requests, Releases, and Bots
pages and in its pipeline dialog. A pull request row has no commit date, so its
wait is counted from when the pull request last changed, or from when the runner
was first seen offline if that is later. A comment starts the count again.

The dashboard can't tell which runner a run needs. A repository with any runner
online says nothing of the kind, even if the run needs the one that is offline.
An online runner of the organization that owns the repository counts too. Where
the organization's runners can't be listed, the line says nothing about runners
being offline for the whole repository rather than guess. Only the repository's
own runners and those of its organization are read, never a person's or the
whole instance's.

**The dashboard estimates this.** The forge says whether a
runner is online, not since when or which run needs it. The age starts at the
first time the dashboard saw it offline.

## What it needs

Runner status has no webhook, so the page asks again about once a minute while it
is open and visible. A repository where the forge refuses the read is not asked
again for about an hour. GitHub needs the **Administration: Read-only**
permission, which the App already asks for. An organization's runners also need
the optional **Self-hosted runners: Read-only** organization permission (see
[Set the GitHub App's
permissions](set-the-github-app-permissions.md)). On Forgejo only the repository's
owner may list runners.

A disabled Forgejo runner counts as offline. Runners that remove themselves
after one job never appear. An organization's offline runners aren't named,
since they may belong to another repository, and runners of the whole instance
aren't read at all. The dashboard never asks for a runner registration token.
