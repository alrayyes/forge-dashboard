# Set up your board

A signed-in board with nothing linked sends every page to "Set up your board".
It has one block per forge, and one forge is enough. **Continue** opens once a
forge has repositories to show, or is still counting them. **Sign out** is
always there.

## GitHub

GitHub needs a GitHub App, so the block starts there. Step 1 shows the App
card from Settings: [create the App](create-a-github-app-from-settings.md) or
[enter one you already have](use-a-github-app-you-already-have.md). Both need
the dashboard on HTTPS. You land back on this page with step 1 done, and the
page says the App is saved. If the server already has an App, step 1 is done
and offers **Use a different app**.

1. Set up the GitHub App.
2. Authorize with GitHub.
3. Install the App on your account, or on an organization you belong to.
4. See the repositories it can reach.

Until step 1 is done, the later steps say to do it first. Forgejo isn't
affected. If creating the App fails, step 1 says why, in the same words as
Settings.

If you already have installations, signing in saves them, so there is nothing to
install again. With an App made by hand, the installation link needs
`GITHUB_APP_SLUG` set on the server.

If an organization owner has to approve the installation, GitHub sends you back
without naming the account. The page says one is waiting. Press **Check again**
once they approve. Use **Check again** after any step you did on GitHub, since
it saves an installation approved since.

A suspended installation is marked **Suspended**, with a warning note, and
doesn't count, so step 3 stays open. If all of them are suspended, press
**Manage the app on GitHub**. Lift the suspension there, then press **Check
again**.

## Forgejo

1. On your Forgejo, open Settings, then Applications, and register an OAuth app.
2. Leave **Confidential client** off.
3. Set the redirect URI the page shows.
4. Paste the instance address and the app's Client ID here.

The Client ID is public. Nothing on this page takes a token.

## When it fails

The page names the cause. On Forgejo, a wrong Client ID or a redirect URI that
doesn't match the one the page shows are the usual causes. Fix the app on
Forgejo, then try again.

If GitHub signed you in but your installations couldn't be read or saved, you
stay signed in, and **Check again** reads and saves them. After a server
restart, sign in again instead.

## Later changes

- An installation that shows up later, such as one an organization owner just
  approved, is saved when the page reads it. An installation you removed here
  stays removed until you sign in again.
- A board that already reads a linked account or an installation is never sent
  here.
- Once setup is done, installing the App or changing its repositories on GitHub
  takes you to Settings, not back through setup.

To connect another forge later, see [Connect GitHub](connect-github.md) and
[Connect Forgejo](connect-forgejo.md).
