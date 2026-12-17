# Replace or reset a GitHub App

Rotate a secret, forget a saved App, or disconnect GitHub. Each is separate, so
pick the one that matches what you want to undo.

## Replace a secret or key

Rotate one secret at a time and check the board after each.

**An App saved in the board.** Make the new client secret or private key on
GitHub first. Open **Settings, Connections**, find the GitHub App part of the
GitHub card and choose **Replace secret or key**. Enter the same App ID, the
Client ID and the new secret or key. Saving keeps the sign-in and installations,
so you don't connect again. **Cancel** or Escape closes the form. A refusal is
shown in the form, and nothing changes until it succeeds. The button is not
there for an App from the server's variables. Delete the old secret or key on
GitHub once the board works.

**An App from the server's variables.**

- **Private key.** Generate a second key on GitHub, replace
  `GITHUB_APP_PRIVATE_KEY_BASE64`, restart, check the board loads, then delete
  the old key. All installations share the one key.
- **Client secret.** Generate a second secret, replace
  `GITHUB_APP_CLIENT_SECRET`, restart, then delete the old one.

## Forget the saved App

**Reset to default**, or **Remove saved app** when the server has no App of its
own, forgets the App you saved in the board. Open **Settings, Connections**,
find the GitHub App part of the GitHub card and choose it. The board asks first,
then forgets the App and its secrets and leaves the App installed on GitHub. It
applies at once.

The card then says whether a linked GitHub sign-in was removed with the App and
whether GitHub confirmed it revoked the access. If it didn't, revoke it in your
GitHub settings. If the server answers with an error, try again. A retry is
safe.

The button is not offered without `ENCRYPTION_KEY`, or while the board holds a
saved App it can't read. Use **Remove saved app** first.

## Disconnect

**Disconnect** keeps the App and removes what the board saved for GitHub: the
token pair, every installation, a personal token and the username. It asks
GitHub to revoke the App's grant for your account first. It leaves the App
installed on GitHub. To start over, disconnect, then connect and install again.
See [Disconnect a forge](disconnect-a-forge.md).
