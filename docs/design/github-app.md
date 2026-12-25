# How the GitHub App is chosen and kept

Reference for anyone checking an App they already made, or calling the board's
API. The Help pages cover the steps: [Create a GitHub App from
Settings](../create-a-github-app-from-settings.md), [Create a GitHub App by
hand](../create-a-github-app-by-hand.md), [Set the GitHub App's
permissions](../set-the-github-app-permissions.md), [Install the GitHub
App](../install-the-github-app.md), [Use a GitHub App you already
have](../use-a-github-app-you-already-have.md), [Replace or reset a GitHub
App](../replace-or-reset-a-github-app.md), [GitHub App webhooks and
addresses](../github-app-webhooks.md), [Fix GitHub App creation
errors](../fix-github-app-creation-errors.md) and [Fix GitHub App sign-in and
install errors](../fix-github-app-sign-in-errors.md).

## Reference

### Which app is used

The only App is the one saved in the board, with its client secret, private key
and webhook secret stored encrypted with `ENCRYPTION_KEY`. They are write-only:
no response, log line or error returns them. No App is built in, and no
environment variable configures one. A saved App that can't be opened leaves
GitHub not configured, and the log says so.

`GET /api/v1/connections/github/app` reports that App. `PUT` on the same path
saves an app you already have, from its client ID and private key (the whole
`.pem` text), with the App ID and client secret as optional extras. `DELETE`
removes the saved app, leaving none. All three need a browser session; a
personal API token is refused. The board applies a saved or removed app at once,
with no restart: the next read, installation token and sign-in uses it, and
nothing cached for the old app is used again. A refresh that was running when
the app changed is dropped, so it can't write the old app's data back.

If the new app has a different ID than the one in use, the linked GitHub sign-in
and the installations belonged to the old app and are removed. The board asks
GitHub to revoke the sign-in's grant first and says whether GitHub confirmed it.
With no app in use before, there is nothing to revoke it as, so the sign-in is
removed without a revocation. Removing a saved app that can't be opened with the
current `ENCRYPTION_KEY` also forgets its sign-in. The app and what it granted
are removed in one step, but a 500 means the change may already be applied: the
app and its grants can be gone while a later step, such as rebuilding the
sources, failed. Send the same request again. A repeat is safe, but it may
report `signInRemoved: false` and `revoked: null`, since the first attempt
already removed the sign-in. A revocation that succeeded before the store failed
answers `revoked: false` on the repeat, since GitHub no longer knows the token;
for a saved app that can't be opened there is nothing to revoke as. Check the
grant on GitHub then. Changing only the secrets or the private key of the same
app keeps the sign-in and the installations.

### At start-up

The sign-in and installations belong to one App ID, which the board records
every time it applies a change, in the same step. At start-up it compares that
ID with the App now in effect. When the saved App differs from the one a stored
sign-in belongs to, the board forgets what the old App granted, the same as a
live change, and keeps the per-repository choices, the webhook token and secret,
and your passkeys. Nothing is deleted or uninstalled on GitHub.

The old App's secret is gone by then, so the grant can't be revoked and the log
says to do it by hand: under GitHub's **Settings, Applications, Authorized
GitHub Apps**, revoke the old App.

Two cases keep the sign-in. The first start after the board began recording the
ID can't tell which App the sign-in belongs to, so it keeps it, records the ID
and logs that it was kept unchecked. And with no App in effect, or a saved app
that can't be opened with the current `ENCRYPTION_KEY`, the start changes
nothing and never records "no app", so a key that is missing for now doesn't
cost the sign-in.

Saving an app needs `ENCRYPTION_KEY`, since its secrets are stored encrypted.
Without one, saving fails with a 409 and the message says what to set.

### Saving an app you already have

Before anything is stored, the board asks GitHub for the app the key signs for
(`GET /app`) and takes the slug, name and owner from the answer. It signs that
request as the App ID when one is sent. Without it, it signs as the client ID,
which [GitHub accepts as the token's
issuer](https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/generating-a-json-web-token-jwt-for-a-github-app),
and takes the App ID from the answer. Nothing changes, and the answer names the
field, when:

- the private key isn't a key, or GitHub doesn't accept it for that App ID or
  client ID (`privateKey`, 400);
- the client ID isn't the one GitHub reports for the app (`clientId`, 400);
- a field is missing (400);
- GitHub can't be reached (502).

GitHub can't check the client secret from here, so a wrong one shows up at
sign-in, and the fix is to save the app again with the right one. A save without
one keeps the secret saved for the same app. For any other app none is stored,
and signing in with GitHub isn't available until a save sends it. Saving the
same App ID with a new secret or key keeps the sign-in, the installations and
the webhook secret; a different App ID removes the sign-in and installations as
described above. The answer is the same as for `DELETE`: `signInRemoved` and
`revoked`, with the status of the app now in effect.

Send `webhook: true` and the board also points the app's webhook at itself,
with the same secret the other webhooks use, generated by the board. It is the
default for a save without an App ID. This needs `RP_ORIGIN` to be an
address GitHub can reach. If it isn't, or GitHub refuses, the app is still
saved and in effect, and the status reports `webhook: "not_set"`. Send the same
request again to retry, or set the webhook under the app's settings. Saving
again without `webhook` keeps what the app has.

A 500 means the change may already be applied: the app can be saved and in
effect while a later step failed. Read `GET` to see, and send the same request
again. A repeat is safe, but it may report `signInRemoved: false` and
`revoked: null`, since the first attempt already removed the sign-in.

### Creating the App from the board

GitHub can build an App from a manifest, a JSON description of the App, so you
don't fill in the form above. This follows [GitHub's manifest
flow](https://docs.github.com/en/apps/sharing-github-apps/registering-a-github-app-from-a-manifest).
It needs `ENCRYPTION_KEY` and `RP_ORIGIN`, and a browser session like the other
routes.

In Settings, **Connections**, with no app in effect, the GitHub App section
explains the two ways to get one, and offers **Create a GitHub App**. The
GitHub card says Dependabot commands go out as your linked account.

Choose **My account** or **An organization** (then give its name), decide on
instant updates (on only when GitHub can reach the board, and the page says why
when not), and press the button. The page sends your choices to the route
below, then leaves for GitHub in the same tab. Confirm the name there and press
**Create GitHub App** within one hour. If you come back with an error, the
section says what happened. The sentences are in
[Fix GitHub App creation errors](../fix-github-app-creation-errors.md). The
redirect carries a code for each: `app_creation_failed`, `app_save_failed`
and `apply_failed`. The setup page words them for the case where creation
started there and no app is in effect yet. An unknown, used or expired state
cannot say where it came from, so `app_invalid_state` lands on the setup
page, not on Settings.

`webhook=not_set` on the way back means the app is saved without its webhook, so
instant updates are off. Nothing else is affected. `revoke=not_confirmed` or
`revoke=not_tried` on the way back to Settings means the replaced App's sign-in
was removed, but its access at GitHub may still stand. With `not_confirmed`
GitHub didn't confirm the revocation, and with `not_tried` the board never tried
one. The section says to revoke it yourself. The code can come with
`webhook=not_set` or `apply_failed`. No secret passes through the page: the
manifest holds addresses and permissions only.

1. `POST /api/v1/connections/github/app/manifest` takes `webhook` (whether the
   App gets a webhook), and optionally `owner` (an organization's login; left
   out, the App belongs to your account) and `returnTo` (`setup` or
   `settings`). The answer holds `postUrl`, `manifest` and `expiresAt`.
2. The page posts a form to `postUrl` with one field named `manifest`, holding
   the manifest as JSON text. GitHub asks you to confirm the name and
   creates the App.
3. GitHub sends the browser to
   `<origin>/api/v1/connections/github/app/created` with a temporary `code` and
   the `state`. The board exchanges the code for the App
   (`POST /app-manifests/{code}/conversions`), stores it encrypted, applies it
   at once like any saved app, and returns you to the page you started from.

Every address in the manifest comes from `RP_ORIGIN`, never from the request's
`Host` header. The manifest asks for the permissions in the
[permissions page](../set-the-github-app-permissions.md), keeps the App
private, turns on the Setup URL's **Redirect on update**, and requests no
events.

The `state` is random, works once, belongs to the session that started it and
expires after an hour, the life of GitHub's code. A state that is unknown,
used, expired or from another session changes nothing and sends you to the
setup page with `error=app_invalid_state`; start again. If GitHub refuses the
code, nothing is stored and the redirect carries `error=app_creation_failed`,
with `forge=github` when you started from Settings. Cancelling on GitHub never
reaches the board, so nothing is stored either. The code, the client secret, the
private key and the webhook secret are not logged or put in any redirect or
response.

If saving fails after GitHub created the App (`error=app_save_failed`), the App
exists on GitHub but the board holds nothing. The code works once, so delete
that App under its GitHub settings and start again.

These codes belong to creating an App. Signing in and installing use
`invalid_state` and `save_failed`, so the two never share a code.

`error=apply_failed` is the other way round: the App is saved, and it may
already be in effect. Don't delete it. Check the App's status under
**Connections** in Settings, and if it isn't in use, save it again from that
screen or restart the board.

If your session ends partway, GitHub's redirect lands on a sign-in and the
board stores nothing. Sign in and start again.

The webhook is on only when you ask for it and `RP_ORIGIN` is an address
GitHub can reach: not localhost, a loopback, private or link-local address, or
a name with no dot. The board doesn't check the scheme. Then the manifest
points it at the board's own webhook address, and after creating the App the
board sets the same secret the other webhooks use (`PATCH /app/hook/config`,
signed as the App), so its deliveries verify. If that step fails the App
is still saved and in effect, and the redirect adds `webhook=not_set`: set
the webhook under the App's settings, or leave it off.

### If the saved app can't be opened

A saved app is sealed with the `ENCRYPTION_KEY` it was saved under. If that key
is later changed or lost, the board can't open it. It doesn't refuse to start:
it logs an error, ignores the saved app and leaves GitHub not configured. The
status then reads `savedUnreadable: true`. To recover, either set the key the
app was saved with back, or remove the saved app with `DELETE` on the same path
(**Remove saved app** in the GitHub card) and save it again.

### Which credential wins

- An installation wins for reading and for every action except comments.
- If the installation's client can't be built, for example because the private
  key is unreadable, the dashboard falls back to the linked account.
- With no installation, the board reads nothing from GitHub. The signed-in
  account's token reaches only what an installation does, so reading with it
  would bring back old rows as stale. Uninstalling the last installation
  empties the GitHub rows, and Settings goes back to the install step. A board
  that never set up an App reads with the linked account's token.
- Comments are the one exception. `@dependabot` commands go out as the linked
  GitHub account, because Dependabot refuses commands from an App, and every
  other comment goes out as the App.
