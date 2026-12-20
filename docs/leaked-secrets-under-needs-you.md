# Leaked secrets under Needs you

A GitHub secret scanning alert that is open in a repository you track puts a
card headed **Needs you** above the list on the
[Branches page](read-the-branches-page.md). Each line names the repository and
the kind of secret, says whether GitHub found it still works, no longer works or
couldn't be checked, and how old the alert is. **Show** opens the alert on
GitHub. Revoke the secret where it was issued, then close the alert.

The card keeps three lines, or two on a phone, and **Show more** draws the
rest. Search and filters don't change it, and it isn't drawn when nothing is
open.

## What it needs

The GitHub App needs the **Secret scanning alerts** permission, or your token
must be able to read them. See
[Set the GitHub App's permissions](set-the-github-app-permissions.md). Without
it, or with secret scanning off, there is no card and nothing else changes.

The dashboard only reads alerts and never asks GitHub for the secret itself. The
list is for a signed-in browser only: API tokens and AI clients can't read it.
