# Failing push mirrors under Needs you

A Forgejo repository you track can push to another host. When one of those push
mirrors fails, a line after the reports names the repository, the mirror's host,
why it failed and how long it has been failing. The time counts from when the
dashboard first saw it fail, since Forgejo only says when a mirror last tried.
The reason is one of a few fixed phrases such as "Authentication failed.", or
"The last sync failed." when the text can't be cleaned safely. The line never
shows the mirror's address, a name or a password.

**The dashboard estimates this.** The failing time can be
longer than it says, since it starts when the dashboard first saw the failure.

**Sync now** asks Forgejo to sync the mirror and waits up to ten seconds for the
result. A repository with several push mirrors gets **Sync all 3 now**, which
syncs every one of them. If it fails again, the line adds "Tried just now,
failed again" and the reason. If it works, a green note above the board says so,
and the line goes. A mirror that recovers on its own leaves the card the next
time the page reads. Forgejo doesn't announce a failing mirror, so the card
finds out when the page loads or you come back to the tab. The dashboard reuses
what it read for a few minutes. GitHub has no push mirrors, so nothing is drawn
for it.

Reading a repository's push mirrors needs your Forgejo account to own or
administer it, and a token that can read it (`read:repository`). Syncing needs
`write:repository`, which the dashboard asks for when you sign in. If Forgejo
refuses the read, nothing is drawn for that repository and no notice appears.
A token that may not sync gets the note that syncing wasn't allowed.
