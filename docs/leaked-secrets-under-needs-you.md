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

A self-hosted Actions runner that is offline adds a line too. See
[Offline runners under Needs you](offline-runners-under-needs-you.md).

A new deploy key, a new collaborator or a repository made public adds a line
after the reports. See [Review new access](review-new-access.md).

A [failed scheduled run](failed-scheduled-runs-under-needs-you.md) adds one
too.

A [mention, assignment, or review request](mentions-and-review-requests-under-needs-you.md)
on Forgejo follows.

An organization's [access token about to
expire](expiring-access-tokens-under-needs-you.md) comes last.

The card keeps three lines, or two on a phone, and **Show more** draws the
rest. Search and filters don't change it, and it isn't drawn when nothing is
open or hidden.

## Hide lines

The **…** menu on a line has **Hide this**, **Hide for 7 days** and, when the
card holds more of that kind, **Hide all** of them. The menu in the card's
heading hides every open line, for good or for 7 days. **Undo** takes back the
last hide. **N hidden** shows the hidden lines, each with **Restore**.

A hidden line stays hidden on any device, until you restore it or its 7 days
are up. It covers that one occurrence: if the same thing happens again, the new
line is open. A
[failed scheduled run](failed-scheduled-runs-under-needs-you.md) is the
exception. Hiding changes this card only. It doesn't resolve anything on the
forge, the repository's row keeps its security pill, and the Branches page still
doesn't say every default branch is passing.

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
