# Fix GitHub App sign-in and install errors

What to do when connecting and installing the App goes wrong. Upgrading from the
`GITHUB_APP_*` variables? See
[Use a GitHub App you already have](use-a-github-app-you-already-have.md).

## Connecting

- **Link GitHub is missing on Account.** No App is saved, or the saved one can't
  be opened with the current `ENCRYPTION_KEY`. The GitHub card in Settings says
  which, and the log does too.
- **GitHub's own page refuses the sign-in over the redirect address.** Make
  **Callback URL** match `RP_ORIGIN` exactly, scheme and port included.
- **"Linking was cancelled or denied, so nothing was saved."** Start again when
  you're ready.
- **"That sign-in link had expired or was not started here."** Start again. A
  link lasts ten minutes and works once.
- **"The forge did not accept the sign-in."** Check the saved App's Client ID
  and client secret, and the Callback URL.
- **"The sign-in worked but the account could not be read," or "Something went
  wrong saving the link."** Try again. If it keeps failing, check the
  dashboard's log.

## Installing

- **"Link your GitHub account first, then install the app."** Choose **Link
  GitHub** on the setup page, or **Link GitHub** on the Account page.
- **"That installation could not be matched to your account."** Install the App
  on your own account or an organization you belong to.
- **"Your installations could not be read from GitHub just now."** Press **Check
  again**.
- **"Waiting for an organization owner to approve the install."** An owner has
  to approve it. Press **Check again** after. The setup page shows a waiting row
  labelled "An organization" instead.
- **An installation stays in the list but fails to read.** It was removed or
  suspended on GitHub. Lift the suspension, then reload **Settings,
  Connections**, open the setup page or sign in again.

For permission errors, see
[Set the GitHub App's permissions](set-the-github-app-permissions.md).
