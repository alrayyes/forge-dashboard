# Fix GitHub App start-up and sign-in errors

What to do when the dashboard won't start with App variables set, or when
connecting and installing the App goes wrong.

## The dashboard won't start

- **`GITHUB_APP_PRIVATE_KEY_BASE64 is required when GITHUB_APP_ID is set`.** Set
  the key, or unset `GITHUB_APP_ID`.
- **`invalid GITHUB_APP_ID`.** Use the numeric App ID, not the client ID or the
  slug.
- **`decode` or `validate GITHUB_APP_PRIVATE_KEY_BASE64`.** Encode the whole
  `.pem` file again with `base64 -w0`, from this App's key.
- **`GITHUB_APP_SLUG must be the App's URL name`.** Use letters, digits and
  hyphens only, and don't start with a hyphen.

## Connecting

- **Connect GitHub is missing in Settings.** Set both
  `GITHUB_APP_CLIENT_ID` and `GITHUB_APP_CLIENT_SECRET`, then restart.
- **GitHub's own page refuses the sign-in over the redirect address.** Make
  **Callback URL** match `RP_ORIGIN` exactly, scheme and port included.
- **"Authorization was cancelled or denied, so nothing was saved."** Start again
  when you're ready.
- **"That sign-in link had expired or was not started here."** Start again. A
  link lasts ten minutes and works once.
- **"The forge did not accept the sign-in."** Check `GITHUB_APP_CLIENT_ID`, the
  client secret and the Callback URL.
- **"The sign-in worked but the account could not be read," or "Something went
  wrong saving the link."** Try again. If it keeps failing, check the
  dashboard's log.

## Installing

- **"Authorize first, then install the app."** Choose **Authorize with GitHub**
  on the setup page, or **Connect GitHub** in Settings.
- **"That installation could not be matched to your account."** Install the App
  on your own account or an organization you belong to.
- **"Your installations could not be read from GitHub just now."** Press
  **Check again**.
- **"Waiting for an organization owner to approve the install."** An owner has
  to approve it. Press **Check again** after. The setup page shows a waiting row
  labelled "An organization" instead.
- **An installation stays in the list but fails to read.** It was removed or
  suspended on GitHub. Lift the suspension, then reload **Settings,
  Connections**, open the setup page or sign in again.

For permission errors, see [Set the GitHub App's
permissions](set-the-github-app-permissions.md).
