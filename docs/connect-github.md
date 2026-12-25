# Connect GitHub

Your GitHub account is linked, and managed, on the **Account** page.
**Settings**, then **Connections**, says what the board reads through the App
and links there. Pick the way that fits what you want the board to read.

| Way              | What it reads                      | Needs                                                        |
| ---------------- | ---------------------------------- | ------------------------------------------------------------ |
| Linked account   | Your repositories, through the App | Sign-in through the App, set by operator                     |
| App installation | The installation's repositories    | A GitHub App ([setup](create-a-github-app-from-settings.md)) |

Neither page has a token field. See [Dependabot commands](#dependabot-commands)
for how **Rebase** and **Recreate** post.

## Link your account

On **Account**, under linked accounts, **Link GitHub** takes you to GitHub and
back. If the deployment has no App sign-in, the page says so.

## Install the app

On the GitHub card in **Settings, Connections**, a linked account without an
installation gets two steps, with **Install the app** marked **Next** and a
warning that the board has nothing to read until then. Press **Install the app
on GitHub**. While an organization owner still has to approve the install, the
step reads **Waiting for an owner**. Once it is installed, the link reads **Add
or change repositories on GitHub**. Both open in the same tab.

Signing in saves the installations your account already has. **Check again**
retries if they couldn't be read, and also saves one GitHub lists for the first
time. A suspended installation reads **Suspended**, under a warning note. When
every installation is suspended, **Manage the app on GitHub** is the main
button. With one suspended beside a working installation, the note names it and
**Manage the app on GitHub** is a link beside **Add or change repositories on
GitHub**. Lift the suspension on GitHub, then press **Check again**. No new
sign-in is needed.

## Dependabot commands

With a GitHub App, a comment goes out as the App, and Dependabot ignores
commands from an App. **Rebase** and **Recreate** on a Dependabot pull request
post as your linked account instead. Without a linked account they stay locked,
and the reason says to connect your GitHub account on the Account page.

## Sign in again

The linked account on **Account** offers **Sign in again**, with no need to
disconnect first. The old link stays until the new one is saved. When GitHub
refuses the saved sign-in (revoked, expired or access removed), the Settings
card says so and links to **Account**. A forge that is only unreachable or busy
doesn't trigger that. A failed sign-in is named on the page you started from.

## Before you press a button

Signing in and installing leave the page and don't save the rest of the form.
With unsaved changes on Settings, the card says they will be discarded and waits
for **Continue**.

To remove the connection, see [Disconnect a forge](disconnect-a-forge.md).
