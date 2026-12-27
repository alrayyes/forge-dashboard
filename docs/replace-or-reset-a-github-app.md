# Replace or reset a GitHub App

Rotate a secret, start over with a new App, forget a saved one, or
disconnect GitHub. Each is separate, so
pick the one that matches what you want to undo.

## Replace a secret or key

Rotate one secret at a time and check the board after each.

**An App saved in the board.** Make the new client secret or private key on
GitHub first. Open **Settings, Connections**, find the GitHub App part of the
GitHub card and choose **Replace secret or key**. Enter the same App ID, the
Client ID and the new secret or key. Saving keeps the sign-in and installations,
so you don't connect again. **Cancel** or Escape closes the form. A refusal is
shown in the form, and nothing changes until it succeeds. Delete the old secret
or key on GitHub once the board works.

## Delete and recreate the App

An App that is missing several permissions or is set up wrong can be replaced
from the board. See [Delete and recreate a GitHub
App](delete-and-recreate-a-github-app.md).

## Forget the saved App

**Remove saved app** forgets the App you saved in the board. Open **Settings,
Connections**, find the GitHub App part of the GitHub card and choose it. The
board asks first, then forgets the App, its secrets and every saved
installation, and leaves the App installed on GitHub. It applies at once, and
the board has no GitHub App until you add one.

The card then says whether a linked GitHub sign-in was removed with the App and
whether GitHub confirmed it revoked the access. If it didn't, revoke it in your
GitHub settings. If the server answers with an error, try again. A retry is
safe.

The button is there for a saved App the board can't read too.

The board refuses this, and saving or creating a different App, while the GitHub
sign-in is the only way in. Add a passkey or allow another account first (see
[Sign in with a forge account](sign-in-with-a-forge-account.md)).

## Disconnect

**Disconnect**, on the Account page, removes the link to your account and its
token pair. It asks GitHub to revoke the App's grant for your account first. The
App stays saved and installed, and the board keeps reading through its
installations. To link again, connect. See
[Disconnect a forge](disconnect-a-forge.md).
