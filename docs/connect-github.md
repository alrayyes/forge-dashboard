# Connect GitHub

Open **Settings**, then **Connections**. The GitHub card shows whether you're
signed in. Pick the way that fits what you want the board to read.

| Way              | What it reads                      | Needs                                                        |
| ---------------- | ---------------------------------- | ------------------------------------------------------------ |
| Linked account   | Your repositories, through the App | Sign-in through the App, set by operator                     |
| App installation | The installation's repositories    | A GitHub App ([setup](create-a-github-app-from-settings.md)) |
| Username only    | That account's public repositories | Nothing                                                      |

The card also has a field headed **Token for Dependabot commands**. It reads
nothing. See [its section](#token-for-dependabot-commands).

## Link your account

**Connect GitHub** takes you to GitHub and back. If the deployment has no App
sign-in, the card says so. Signed in but not installed, the card lists the steps,
with **Install the app** marked **Next**, and warns that the board sees public
repositories only until then. Press **Install the app on GitHub**. While an
organization owner still has to approve the install, the step reads **Waiting for
an owner**. Once it is installed, the link reads **Add or change repositories on
GitHub**. Both open in the same tab.

Signing in saves the installations your account already has. **Check again**
retries if they couldn't be read, and also saves one GitHub lists for the first
time. A suspended installation reads **Suspended**, under a warning note. When every
installation is suspended, **Manage the app on GitHub** is the main button. With
one suspended beside a working installation, the note names it and **Manage the
app on GitHub** is a link beside **Add or change repositories on GitHub**. Lift
the suspension on GitHub, then press **Check again**. No new sign-in is needed.

## Token for Dependabot commands

With a GitHub App, a comment goes out as the App, and Dependabot ignores
commands from an App. Save a personal access token here and **Rebase** and
**Recreate** post as you instead. The field's own "What does this token need?"
help lists the scopes. Leave it blank on save to keep the one already saved.

## Username only

You see that account's public repositories, the same
data anyone gets on GitHub. GitHub allows far fewer unauthenticated requests
(see [Why a forge limits your requests](why-the-forge-limits-your-requests.md)),
so this works only for an account small enough to fit that budget.

## Sign in again

A connected card offers **Sign in again**, with no need to disconnect first. The
old link stays until the new one is saved. When GitHub refuses the saved sign-in
(revoked, expired or access removed), the card says so. A forge that is only
unreachable or busy doesn't trigger that. A failed sign-in is named on the card.

## Before you press a button

These buttons leave the page and don't save the rest of the form. With unsaved
changes, the card says they will be discarded and waits for **Continue**.

To remove the connection, see [Disconnect a forge](disconnect-a-forge.md).
