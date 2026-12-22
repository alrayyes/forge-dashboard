# Review new access

Three changes to who can reach a repository put a line under **Needs you** on the
[Branches page](read-the-branches-page.md), after the secrets and reports:

- **A repository went public.** The line names it and says anyone can read its
  code and history.
- **A deploy key was added.** It names the repository and the key's title, and
  says whether the key can write or only read.
- **A collaborator was added.** It names the account and the repository.

A repository made public comes first, then deploy keys, then collaborators,
the newest first within each. Changes you made yourself are listed too,
because the dashboard can't tell them from anyone else's.

**Open** goes to the matching settings page on the forge. **Dismiss** removes the
line and offers **Undo**. A dismissed line stays gone when the board is read
again, on any device. A key or collaborator that is removed, or a repository made
private again, leaves the card by itself.

A line also leaves when its repository does: one that is deleted, archived or no
longer reachable by the dashboard's access takes its lines, dismissed ones
included, within the hour. Any line, dismissed or not, is deleted 90 days after
the change it reports.

## What it needs

On GitHub these lines come from the webhook, so a change made while the webhook
wasn't delivering isn't shown. Deploy key events need the **Deployments** repository
permission and collaborator events the **Members** organization permission, both
Read-only. Without one, that kind of line isn't drawn and nothing else changes.
See [Set the GitHub App's permissions](set-the-github-app-permissions.md).

Forgejo sends no webhook for these, so the dashboard reads each repository's
deploy keys and collaborators once an hour, and notes when it went public. The
first read of a repository only sets the starting point, so what was already
there raises nothing. A repository the dashboard's account doesn't own or
administer is refused those reads and shows no lines. Everything else works.

The dashboard keeps a deploy key's title and whether it can write, and nothing of
the key. The list is for a signed-in browser only: API tokens and AI clients
can't read it.
