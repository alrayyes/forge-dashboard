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

**Open** goes to the matching settings page on the forge that holds the
repository. You can hide a line, as you can
[any line on the card](leaked-secrets-under-needs-you.md#hide-lines). A key or
collaborator that is removed, or a repository made private again, leaves the
card by itself.

A line also leaves when its repository does: one that is deleted, archived or no
longer reachable by the dashboard's access takes its lines, hidden ones
included, within the hour. Any line, hidden or not, is deleted 90 days after
the change it reports. [Disconnecting Forgejo](disconnect-a-forge.md) or
[moving to another instance](move-to-another-forgejo-instance.md) deletes the
Forgejo lines at once. GitHub's stay.

## What it needs

On GitHub these lines come from the webhook, so a change made while the
webhook wasn't delivering isn't shown. Deploy key events need the
**Deployments** repository permission and collaborator events the **Members**
organization permission, both Read-only. Without one, that kind of line isn't
drawn and nothing else changes.
See [Set the GitHub App's permissions](set-the-github-app-permissions.md).

The dashboard keeps a deploy key's title and whether it can write, and nothing of
the key.

Forgejo sends no event for any of this, so the dashboard reads each repository's
deploy keys, collaborators and visibility about once an hour and raises the same
lines for what is new. The first read of a repository only records what is
already there, so it raises nothing. The token's account must be the
repository's owner or an admin: where Forgejo refuses the read, nothing is
drawn for that repository. A change is seen within the hour, not at once.

**The dashboard estimates this.** On Forgejo it compares one
read with the next, so something added and removed between two reads is never
seen.

With [notifications on](turn-on-notifications.md), a line that first appears
also reaches your devices once. The notice names the repository and what
happened, never the key or the account, and tapping it shows the line. Switch it
off under **Tell me when**.

What piled up on Forgejo while the switch was off or no device had notifications
on isn't sent: the next read only lists it, within the hour. After you
[disconnect Forgejo](disconnect-a-forge.md) and link again, or move to another
instance, the first read is silent too.

The list is for a signed-in browser only: API tokens and AI clients can't read it.
