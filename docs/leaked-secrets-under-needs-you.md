# Leaked secrets under Needs you

A GitHub secret scanning alert that is open in a repository you track puts a
card headed **Needs you** above the list on the
[Branches page](read-the-branches-page.md). Each line names the repository and
the kind of secret, says whether GitHub found it still works, no longer works or
couldn't be checked, and how old the alert is. **Show** opens the alert on
GitHub. Revoke the secret where it was issued, then close the alert.

A vulnerability someone reported to you privately, and that is still waiting for
your answer, adds a line after the secrets. It names the repository, the
severity if the reporter set one, and how old the report is. With no severity it
reads "Reported to you". **Show** opens the report on GitHub. The title and
description stay on GitHub: this line never draws them. A report you accept,
publish or close leaves the card within 15 minutes, because GitHub only tells
the dashboard when a report arrives or is published.

A self-hosted Actions runner that is registered on one of your repositories and
has been offline on two checks in a row adds a line after the reports, on GitHub
and on Forgejo. It names the runner and the repository and says how long the
dashboard has seen it offline, which is not when it stopped. **Open** goes to
the repository's runners page on the forge. A runner that comes back leaves the
card on the next check. Runner status has no webhook, so the page asks again
about once a minute while it is open and visible, and not at all while it is
hidden. A repository where the forge refuses the read is not asked again for
about an hour. A Forgejo runner that an administrator disabled counts as
offline. Runners that remove themselves after one job never
appear, nor do runners of an organization or the whole instance. On
Forgejo only the repository's owner may list runners, so for other repositories
nothing is drawn. The dashboard never asks for a runner registration token.

A new deploy key, a new collaborator or a repository made public adds a line
after the reports. See [Review new access](review-new-access.md).

The card keeps three lines, or two on a phone, and **Show more** draws the
rest. Search and filters don't change it, and it isn't drawn when nothing is
open.

## What it needs

The GitHub App needs the **Secret scanning alerts** permission for secrets and
**Repository security advisories** for reports, or your token must be able to
read them. See
[Set the GitHub App's permissions](set-the-github-app-permissions.md). Without
a permission, or where a feature is off, that kind of line isn't drawn and
nothing else changes.

The dashboard only reads alerts and never asks GitHub for the secret itself.
All three lists are for a signed-in browser only: API tokens and AI clients can't
read them.

A failing Forgejo push mirror adds a line too. See
[Failing push mirrors under Needs you](failing-push-mirrors-under-needs-you.md).
