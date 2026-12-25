# Set up your board

A new board starts at **Set up Forge Board**, where you
[create a passkey](sign-in-with-a-passkey.md),
[set up with GitHub](set-up-with-github.md) or
[set up with Forgejo](set-up-with-forgejo.md). "Set up your board" opens once,
once you have an account, with one block per forge. Connect one, both or
neither. Setting up with a forge shows its block alone.
**Continue** shows once a forge has repositories, or is still counting them.
Until then, **Skip for now** takes you to the board. Link GitHub later on
**Account**, Forgejo in **Settings, Connections**. **Sign out** is always there.

## GitHub

GitHub needs a GitHub App, so the block starts there. Step 1 shows the App card
from Settings: [create the App](create-a-github-app-from-settings.md) or
[enter one you already have](use-a-github-app-you-already-have.md). Both need
the dashboard on HTTPS. You come back here with step 1 done and the App saved.
If the server already has an App, step 1 is done and offers **Use a different
app**.

1. Set up the GitHub App.
2. Link your GitHub account.
3. Install the App on your account, or on an organization you belong to.
4. See the repositories it can reach.

The later steps wait for step 1. Forgejo isn't affected. If creating the App
fails, step 1 says why, in the same words as Settings.

Linking saves installations you already have.
[Signing in with it](sign-in-with-a-forge-account.md) is off until allowed.

If an organization owner has to approve the installation, the page says one is
waiting. Press **Check again** once they approve, or after any step you did on
GitHub, since it saves an installation approved since.

A suspended installation is marked **Suspended**, with a warning note, and
doesn't count, so step 3 stays open. If all of them are suspended, press
**Manage the app on GitHub**. Lift the suspension there, then press **Check
again**.

## Forgejo

1. On your Forgejo, open Settings, then Applications, and register an OAuth app.
2. Leave **Confidential client** off.
3. Set the redirect URI the page shows.
4. Paste the instance address and the app's Client ID here, then press **Link
   Forgejo**.

The board reads Forgejo with this account. The Client ID is public. This page
takes no token.

## When it fails

The page names the cause. On Forgejo, it's usually a wrong Client ID or redirect
URI. Fix the app there, then try again.

If GitHub linked your account but your installations couldn't be read or saved,
you stay signed in, and **Check again** reads and saves them. After a server
restart, sign in again instead.

## Later changes

- An installation that shows up later, such as one an organization owner just
  approved, is saved when the page reads it. An installation you removed here
  stays removed until you sign in again.
- No page sends you here again, not even after you disconnect the last forge.
- Installing the App or changing its repositories on GitHub takes you to
  Settings, unless you started the install on this page.

To connect later, see [Connect GitHub](connect-github.md) and
[Connect Forgejo](connect-forgejo.md).
