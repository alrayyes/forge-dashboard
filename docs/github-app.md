# Set up a GitHub App

A GitHub App lets the dashboard read GitHub with its own rate-limit budget,
sign you in with GitHub and keep its installations current. This page takes you
from nothing to a connected board, then lists every setting, so you can also use
it to check an App you already made.

Pick the way that fits you:

- **No App yet, and you want the quick way.** Let the dashboard create it from
  Settings, which even a new board can open. Follow
  [Create the App from Settings](#create-the-app-from-settings).
- **An App you already have.** Save it from Settings: follow
  [Enter an app you already have in Settings](#enter-an-app-you-already-have-in-settings).
- **No App yet, and you want to make it by hand.** Create it on GitHub and give
  its identity to the server in environment variables. Follow everything from
  [Create the App on GitHub](#create-the-app-on-github) on.

## Before you start

You need:

- The dashboard running over HTTPS at its real address, with `RP_ORIGIN` set to
  that address and `RP_ID` to its domain. See [Configuration](configuration.md).
- A passkey registered on the dashboard. See [Accounts](accounts.md).
- A GitHub account that owns the repositories you want to see, or is an owner of
  their organization.
- A way to set environment variables and restart the dashboard. In Docker
  Compose that is the `environment:` list of the service, or a file named in `env_file`.
- `ENCRYPTION_KEY` set on the dashboard. Every board needs it, and the Settings
  way stores the App's secrets encrypted with it. Without one, Settings says
  "This board can't keep an app's secrets, because it has no encryption key, so
  it can't create or save a GitHub App. Set one in the server's configuration,
  then reload this page." See [Configuration](configuration.md).

Throughout this page, `<origin>` means your `RP_ORIGIN`, such as
`https://dash.example.com`, with no trailing slash.

## Create the App from Settings

Use this way when the dashboard has no App yet, or to move off the App from the
server's configuration (see
[Use a different app](#use-a-different-app)). It needs `ENCRYPTION_KEY` and
`RP_ORIGIN` (see [Before you start](#before-you-start)).

A new board with nothing linked sends every page to the setup page (see
[First-login setup](accounts.md#first-login-setup)), but Settings is left open
while the server has no GitHub App of its own (no `GITHUB_APP_CLIENT_ID` and
`GITHUB_APP_CLIENT_SECRET`). So you can open it straight after signing in, with
nothing linked. The setup page also links to it. Once the App is saved, Settings
is no longer left open for an unlinked board: it goes back to the setup page,
which now offers **Authorize with GitHub**.

A board that already has a saved token, a username or an installation is never
sent to the setup page, so Settings opens for it.

1. Open **Settings**, then **Connections**, and find the **GitHub App** part of
   the GitHub card. If it already names an App, you have one. For an App from the
   server's configuration, choose **Use a different app** first. For an App
   saved in the board, use **Reset to default** or **Remove saved app** first.
   Or skip to [Connect and install](#connect-and-install).
2. In the **Create a GitHub App** form, pick **My account** or **An
   organization** (then type its name). Leave **Instant updates** on only if
   GitHub can reach the board over the internet. It is greyed out, with the
   reason, when it can't, and that is fine.
3. Choose the **Create a GitHub App** button. Your browser goes to GitHub.
   Confirm the name there and press GitHub's own **Create GitHub App** button
   within one hour.
4. GitHub sends you back to Settings. On a new board with nothing linked, the
   board then sends you on to the setup page, where **Authorize with GitHub**
   is now offered. The exception is a webhook warning: the board keeps you on
   Settings so you can read it, and the setup page is one visit to `/setup`
   away.

On a board that already has something linked, you should now see the card name
your App and link to it on GitHub, with **Connect GitHub** available. On a new
board you meet **Authorize with GitHub** on the setup page instead.

If you cancel on GitHub or close the tab, the board never hears of it and
nothing is saved: start again from step 2. If you confirm on GitHub after the
hour is up, the board refuses the link and sends you to the setup page, which
says "That link to create the app had expired or was not started here, so
nothing was saved. Start again with Create a GitHub App." Open Settings and
start again. Other errors are listed in the
[Errors table](#errors).

Then go to [Connect and install](#connect-and-install).

## Create the App on GitHub

Use this way to make the App by hand. If you used Settings above, skip to
[Connect and install](#connect-and-install).

1. Open [GitHub's new App page](https://github.com/settings/apps/new). For an
   organization, use **Settings, Developer settings, GitHub Apps** on the
   organization instead.
2. Enter any **GitHub App name**. GitHub shows its URL name (the slug) after
   step 12. You need it later.
3. Set **Homepage URL** to `<origin>`. GitHub requires one.
4. Under **Identifying and authorizing users**, set **Callback URL** to
   `<origin>/api/v1/connections/github/callback`. The match is exact: a
   different scheme, host or port is refused.
5. Leave **Expire user authorization tokens** on. The dashboard renews the
   tokens itself.
6. Turn **Request user authorization (OAuth) during installation** off. On, it
   also switches off the Setup URL.
7. Leave **Enable Device Flow** off.
8. Under **Post installation**, set **Setup URL** to
   `<origin>/api/v1/connections/github/installed` and turn **Redirect on update**
   on. This sends you back to the dashboard after you install the App, so you
   never copy an installation ID.
9. Under **Webhook**, clear **Active**. See [Webhooks](#webhooks) for why. Leave
   **SSL verification** on and subscribe to no events.
10. Set the permissions in the [next section](#permissions).
11. Under **Where can this GitHub App be installed?**, keep **Only on this
    account**. Choose **Any account** only to install the App on another account
    or organization. A private App installs only on its owner.
12. Choose **Create GitHub App**.

You should now see the App's settings page with its **App ID** and **Client
ID** near the top.

## Permissions

Set these under **Permissions** on the App's settings page. Everything not
listed stays at **No access**, and the App needs no OAuth scope: its user token
takes its permissions from the App.

| Permission                    | Level          | What the dashboard uses it for                                                         |
| ----------------------------- | -------------- | -------------------------------------------------------------------------------------- |
| Repository, Contents          | Read and write | Commits, branches, releases, merging, deleting merged branches.                        |
| Repository, Pull requests     | Read and write | Listing, editing and closing, updating a branch, auto-merge, review threads.           |
| Repository, Issues            | Read and write | Listing, closing, commenting, adding labels, comment reactions.                        |
| Repository, Webhooks          | Read and write | Adding the instant-update webhook to each repository.                                  |
| Repository, Actions           | Read and write | Runs, jobs, logs, rerunning and cancelling.                                            |
| Repository, Workflows         | Read and write | Optional. Updating a branch of a pull request that changes `.github/workflows/` files. |
| Repository, Checks            | Read-only      | Check runs.                                                                            |
| Repository, Commit statuses   | Read-only      | Commit status.                                                                         |
| Repository, Administration    | Read-only      | Branch protection and required checks.                                                 |
| Repository, Dependabot alerts | Read-only      | Optional. Security alerts on the Branches page.                                        |
| Repository, Metadata          | Read-only      | The repository list. GitHub adds it for you.                                           |
| Organization permissions      | No access      | Nothing needed.                                                                        |
| Account permissions           | No access      | Sign-in only reads your user and your installations.                                   |

Use the **Repository permissions** list for the Webhooks row. GitHub also has an
organization Webhooks permission, and that is not the one.

If you change a permission on an App that is already installed, GitHub holds the
change until the owner accepts it on the installation's page. Until then the App
has the old permissions, and a refused action says "Resource not accessible by
integration".

After you save the permissions, GitHub shows the App's settings page again with
your changes under **Permissions**. For an App saved in the board, the GitHub
card in **Settings, Connections** lists each permission from this table that the
App has less of than the board needs, with what it needs and what it has, for
example "Pull requests: needs write access, has read access". Nothing is
listed when the App has what it needs. Workflows and Dependabot alerts are
optional and aren't listed. An App from the server's variables is checked too,
but a change to what it was granted can take up to an hour to show.

The card also lists each installation of the App that hasn't accepted something
the board needs, with each of those permissions. That can differ from the App as
a whole: an organization that never accepted a permission change still lacks it
while the App's own list is complete. Accept the change on that installation's
page on GitHub. An installation that couldn't be checked is listed with no
verdict, and the card says nothing is known about it.

A repo an installation lists can still answer Not Found, for example when its
checks or commits are read, if that installation lacks a permission. The message
then names the account and each permission it is missing. It says only that one
may be missing when the permissions couldn't be read, and adds nothing when the
installation has all of them. The API gives the same answer with the error code
`installation_permission`.

## Generate the secrets

On the App's settings page:

1. Under **Client secrets**, choose **Generate a new client secret** and copy the
   value. GitHub shows it once.
2. Under **Private keys**, choose **Generate a private key**. GitHub downloads a
   `.pem` file.
3. Encode the key in one line of base64:

   ```sh
   base64 -w0 your-key.pem
   ```

   On macOS, `base64` has no `-w` option: use `base64 -i your-key.pem | tr -d '\n'`.

   On Windows PowerShell, use:

   ```powershell
   [Convert]::ToBase64String([IO.File]::ReadAllBytes("your-key.pem"))
   ```

## Set the server variables

Set these on the dashboard and restart it:

| Variable                        | Value                                                          |
| ------------------------------- | -------------------------------------------------------------- |
| `GITHUB_APP_ID`                 | The numeric **App ID** from the settings page.                 |
| `GITHUB_APP_PRIVATE_KEY_BASE64` | The base64 output from the last step.                          |
| `GITHUB_APP_CLIENT_ID`          | The **Client ID**, which is not the App ID.                    |
| `GITHUB_APP_CLIENT_SECRET`      | The client secret you generated.                               |
| `GITHUB_APP_SLUG`               | The App's URL name, the last part of `github.com/apps/<slug>`. |

Restart the dashboard after setting them. You should then see **Connect GitHub**
under **Settings, Connections**, and the GitHub card showing your App by its
slug, or by its App ID when the server variables give no slug.

The first two turn the App on. The client ID and secret turn on **Connect
GitHub**, and you need both. The slug adds a link for installing the App to
the setup page. Without it, you install from the App's own settings page. The
full list is in [Configuration](configuration.md).

The dashboard checks the private key at startup, so a bad key stops the start
instead of failing on your first save. See [Errors](#errors).

## Connect and install

1. Open the dashboard and sign in with your passkey. While nothing is linked,
   every page sends you to the setup page; once something is, use **Settings,
   Connections** as well.
2. Authorize the App. On the first-login setup page, choose **Authorize with
   GitHub**. Under **Settings, Connections**, choose **Connect GitHub**. GitHub
   asks you to authorize the App. Approve it.
3. Install the App. On the setup page, choose **Install on GitHub (opens in a
   new tab)**. Under **Settings, Connections**, choose **Install the app**. Pick
   the account and repositories. GitHub sends your browser back to the
   dashboard, which saves the installation. A board that already has an
   installation or a Forgejo link lands on **Settings, Connections**. A new board
   lands on the setup page. If your organization isn't offered, see
   [Install on an organization](#install-on-an-organization).

You should now see the installation as a row, then your repositories. If the App
was already installed on your account before you signed in, signing in saves the
installation, and the card offers **Add or change repositories on GitHub**
instead.

### Install on an organization

An App created from Settings is private, so GitHub offers only the account that
owns it, and your organizations are missing from the install page. To install it
on them too:

1. On GitHub, open the App's settings. For an App on your own account, go to
   your **Settings, Developer settings, GitHub Apps**. For an App owned by an
   organization, go to that organization's **Settings, Developer settings,
   GitHub Apps**. Choose **Edit** next to the App.
2. Choose **Advanced**, then **Make public** and confirm.
3. Back on the dashboard, open **Settings, Connections** and use the link
   **Add or change repositories on GitHub**. If the App isn't installed
   anywhere yet, the link is **Install the app**. Then pick the organization.

A public App can be installed by anyone who finds it, on their own account. That
gives them nothing on your board: an installation that comes back through GitHub
is saved only when it's in the list of the account you connected, so a
stranger's never reaches it.
GitHub doesn't let you make the App private again while other accounts have it
installed ([GitHub's docs on making an App public or
private](https://docs.github.com/en/apps/maintaining-github-apps/making-a-github-app-public-or-private)).
If only one organization needs the board, you can instead choose **An
organization** when you create the App. A private App made that way installs
only on that organization.

If you're a member of the organization but not an owner, an owner may need to
approve the installation. The page then says the installation is waiting. Press
**Check again** after the owner approves.

## Enter an installation by hand

You can skip sign-in and paste an installation ID instead.

1. Choose **Install App** on the App's own settings page and install it.
2. Copy the number at the end of the address of the installation's settings page
   on GitHub.
3. Paste it into **GitHub App installation ID (optional, takes precedence over
   the token above)** under **Settings, Connections** (a separate field from
   the GitHub App card, below the token) and save. The
   field is hidden until the server has an App.

This way holds one installation: saving another ID replaces it. For a second
account or organization, use sign-in. The field is hidden when
`GITHUB_APP_ID` is unset.

## Webhooks

Leave the App's own webhook off. The dashboard adds a webhook to each repository
itself, subscribed to the events it needs, so don't subscribe the App to them or
each change arrives twice. It shows you neither a URL nor a secret for the
App's webhook, so you can't point one at the dashboard by hand. The cost is that
the dashboard isn't told when someone removes or suspends an installation on
GitHub. See [Keeping the list current](configuration.md#github-account-sign-in)
for what that looks like and how to clear it.

An App created from the board can have its webhook set up for you: see
[Creating the App from the board](#creating-the-app-from-the-board).

An App webhook that already reaches the dashboard with the matching secret keeps
working. GitHub sends the `installation` and `installation_repositories` events
to every App with an active webhook, so there is nothing to subscribe to.

## What needs a public address

- **Callback URL and Setup URL.** Your browser follows these, not GitHub's
  servers. They only need to open from the machine you sign in on. GitHub checks
  the Callback URL against `RP_ORIGIN` exactly. The dashboard doesn't check the
  Setup URL, so a typo there shows up as a missing installation.
- **Repository webhooks.** GitHub's servers deliver these, so the address must be
  public HTTPS. With `RP_ORIGIN` on localhost, a private address or plain HTTP,
  the dashboard adds no hooks and falls back to polling. See
  [Webhooks](webhooks.md).
- **The App's own webhook.** The same applies if you turn it on.

## Enter an app you already have in Settings

With no app in effect, the GitHub card shows **Use a GitHub App you already
have**, under **Create a GitHub App**. Enter the **App ID**, the **Client ID**
(not the App ID), the **Client secret** and the **Private key** (the whole text
of the `.pem` file), then choose **Save GitHub App**. The form calls `PUT`,
described in [Saving an app you already have](#saving-an-app-you-already-have),
and the app is in effect at once. You should then see the card name the App and
link to it on GitHub. The secrets are write-only: the form clears
once the app is saved, and nothing shows them again.

- Without `ENCRYPTION_KEY` the card says so and shows no form, since the
  secrets couldn't be stored.
- A key that isn't this App ID's, or a Client ID that isn't the app's, is
  marked beside that field. Nothing is saved.
- GitHub can't check the client secret, so the form says a wrong one only shows
  when you sign in.
- If GitHub can't be reached, nothing is saved. Try again.
- If the board answers with an error, the app may already be saved and in
  effect. Check the app the card shows, and save again if it isn't there: a
  repeat is safe.
- **Set up instant updates** is empty to start with, and nothing changes on
  GitHub unless you tick it. It is off and explained when GitHub can't reach the
  board's address. Ticked, the form sends `webhook: true`.
- The card says whether the webhook was set. If it couldn't be, the card says
  so and offers **Try the webhook again**, which opens the same form with the
  box ticked: enter the app's details again with the same App ID, and the
  sign-in and installations stay. With an address GitHub can't reach there is
  no retry to offer.
- The card lists each permission the app has less of than the board needs, with
  what it needs and what it has. Optional ones (Workflows, Dependabot alerts)
  are not listed, and nothing is said when the permissions couldn't be checked.

## Use a different app

When the App in effect comes from the server's configuration, the GitHub App
part of the GitHub card offers **Use a different app**. You can save another App
in the board without removing the server variables first, so the board keeps
reading and signing in with the server's App until then.

The board asks first and says what you lose and keep. **Continue** opens the
form to [create an App](#create-the-app-from-settings) and the form to
[enter one you already have](#enter-an-app-you-already-have-in-settings).
**Cancel**, or Escape, closes them and keeps the App in effect.

Once another App is saved, it takes over from the server's App:

- A different App ID removes the GitHub sign-in and installations, so you
  connect and install again. A saved personal access token and username stay.
- The same App ID moves the server's App into the board. The sign-in and
  installations stay.

If GitHub didn't confirm revoking the removed sign-in's access, the GitHub App
section says so. Revoke it under GitHub's **Settings, Applications, Authorized
GitHub Apps**.

The server's configuration is not changed, so **Reset to default** brings its
App back. The button is not offered without `ENCRYPTION_KEY`, or while the board
holds a saved App it can't read: use **Remove saved app** first.

## Replace the secret or key

When you've made a new client secret or private key on GitHub for the App you
saved in the board, open **Settings, Connections**, find the GitHub App part of
the GitHub card and choose **Replace secret or key**. The card shows the same
form as [entering an App you already have](#enter-an-app-you-already-have-in-settings):
enter the same App ID, the Client ID and the new secret or key. Saving keeps the
App's sign-in and installations, so you don't connect and install again.
**Cancel**, or Escape, closes the form and puts focus back on the button. A
refusal or a failed save is shown in the form, and nothing changes until it
succeeds. The button is only there for an App saved in the board, not one from
the server's configuration.

## Reset

There are two ways to start over. Pick the one that matches what you want to
undo.

- **Reset to default** (or **Remove saved app**, when the server has no App of
  its own) forgets the App you saved in the board. Open **Settings,
  Connections**, find the GitHub App part of the GitHub card and choose it. The
  board asks first, then forgets the App and its secrets and leaves the App
  installed on GitHub. The change applies at once. The card then says whether a
  linked GitHub sign-in was removed with the App and, if so, whether GitHub
  confirmed it revoked the access. If GitHub didn't, revoke it in your GitHub
  settings. If the server answers with an error, the card says to try again. A
  retry is safe.
- **Disconnect** keeps the App and removes what the board saved for GitHub. See
  below.

**Disconnect** on **Settings, Connections** asks GitHub to revoke the App's
grant for your account, then removes everything the dashboard saved for GitHub:
the token pair, every installation, a personal access token and the username.
See [Disconnecting](accounts.md#disconnecting).

It doesn't change the App's identity, which lives in the server variables or
a saved app, and it leaves the App installed on GitHub. To start over,
disconnect, then connect and install again.

## Rotate secrets

Rotate one secret at a time and check the board after each.

- **Private key.** Generate a second key on GitHub, replace
  `GITHUB_APP_PRIVATE_KEY_BASE64`, restart, check the board loads, then delete
  the old key on GitHub. All installations share the one key.
- **Client secret.** Generate a second secret on GitHub, replace
  `GITHUB_APP_CLIENT_SECRET`, restart, then delete the old secret on GitHub.

An App you saved in the board holds its secrets itself, so there is no variable
to replace. Generate the new secret or key on GitHub first. The card has no form
for a saved App whose webhook is set, so you save the App again with `PUT`, as
described in [Saving an app you already have](#saving-an-app-you-already-have).
Use the same App ID: the sign-in, the installations and the webhook secret stay.
A different App ID removes them. The request needs your browser session, and a
personal API token is refused. Delete the old secret or key on GitHub once the
board works.

## Errors

| You see                                                                                                                                                                                            | What to do                                                                                                                                                                             |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The dashboard won't start: `GITHUB_APP_PRIVATE_KEY_BASE64 is required when GITHUB_APP_ID is set`                                                                                                   | Set the key, or unset `GITHUB_APP_ID`.                                                                                                                                                 |
| The dashboard won't start: `invalid GITHUB_APP_ID`                                                                                                                                                 | Use the numeric App ID, not the client ID or the slug.                                                                                                                                 |
| The dashboard won't start: `decode` or `validate GITHUB_APP_PRIVATE_KEY_BASE64`                                                                                                                    | Encode the whole `.pem` file again with `base64 -w0`, from the key of this App.                                                                                                        |
| The dashboard won't start: `GITHUB_APP_SLUG must be the App's URL name`                                                                                                                            | Use letters, digits and hyphens only, and don't start with a hyphen.                                                                                                                   |
| **Connect GitHub** is missing in Settings                                                                                                                                                          | Set both `GITHUB_APP_CLIENT_ID` and `GITHUB_APP_CLIENT_SECRET`, then restart.                                                                                                          |
| GitHub's own page refuses the sign-in over the redirect address                                                                                                                                    | Make **Callback URL** match `RP_ORIGIN` exactly, scheme and port included.                                                                                                             |
| "Authorization was cancelled or denied, so nothing was saved. Start again when you are ready."                                                                                                     | Start again when you're ready.                                                                                                                                                         |
| "That sign-in link had expired or was not started here, so nothing was saved. Start again."                                                                                                        | Start again. A link lasts ten minutes and works once.                                                                                                                                  |
| "The forge did not accept the sign-in, so nothing was saved. Check the Client ID and the redirect URI, then try again."                                                                            | Check `GITHUB_APP_CLIENT_ID`, the client secret and the Callback URL.                                                                                                                  |
| "The sign-in worked but the account could not be read, so nothing was saved. Try again."                                                                                                           | Try again.                                                                                                                                                                             |
| "Something went wrong saving the link. Nothing was saved. Try again."                                                                                                                              | Try again. If it keeps failing, check the dashboard's log.                                                                                                                             |
| "Something went wrong and nothing was saved. Try again."                                                                                                                                           | Try again. The board had no more specific sentence for this failure.                                                                                                                   |
| "That link to create the app had expired or was not started here, so nothing was saved. Start again with Create a GitHub App."                                                                     | Open Settings and choose **Create a GitHub App** again within one hour of starting.                                                                                                    |
| "GitHub did not create the app, so nothing was saved. Start again with Create a GitHub App. If it keeps failing, check that the board's address is right."                                         | Start again. If it keeps failing, check `RP_ORIGIN`.                                                                                                                                   |
| "GitHub created the app but the board could not save it, so the board holds nothing. Delete the app on GitHub (its settings page has a Delete button), then start again with Create a GitHub App." | Delete the app on its GitHub settings page, then start again.                                                                                                                          |
| "The app was created and saved, but the board could not switch to it at once, and it may already be in use. Check which app is shown here, then repeat Create a GitHub App if it is not."          | The app is saved. Don't delete it. Check which app Settings shows, and save it again if it isn't in use.                                                                               |
| "The board could not finish creating the app, so nothing was saved here. GitHub may still have created it: check your GitHub Apps, delete it there or enter it by hand, then try again."           | Check your GitHub Apps. Delete the app there or enter it by hand, then try again.                                                                                                      |
| "The app was created and saved, but the board could not apply it yet. Reload this page in a moment: if it still asks you to set up, start again with Create a GitHub App."                         | Reload the page. If it still asks you to set up, start again.                                                                                                                          |
| "Authorize first, then install the app. Nothing was saved."                                                                                                                                        | Authorize first: **Authorize with GitHub** on the setup page, **Connect GitHub** in Settings.                                                                                          |
| "That installation could not be matched to your account, so it was not saved. Install the app on your own account or an organization you belong to."                                               | Install the App on your own account or an organization you belong to.                                                                                                                  |
| "Your installations could not be read from GitHub just now. Use Check again in a moment."                                                                                                          | Press **Check again**.                                                                                                                                                                 |
| "Waiting for an organization owner to approve the install. After they approve it, press Check again."                                                                                              | Shown on the Settings card. An organization owner has to approve the installation. Press **Check again** after. The setup page shows a waiting row labelled "An organization" instead. |
| "Resource not accessible by integration"                                                                                                                                                           | The App lacks a permission. Add it, then accept the change on the installation's page.                                                                                                 |
| "Not Found (the acme installation is missing Contents: needs write access, has no access. Accept the permissions on GitHub)"                                                                       | GitHub answers Not Found, not Forbidden, when an installation lacks a permission for a private repo. Add the permission, then accept the change on that installation's page.           |
| "Not Found (the acme installation may be missing a permission)"                                                                                                                                    | The installation's permissions couldn't be read. Check them on that installation's page.                                                                                               |
| "GitHub won't let this app update a branch that changes workflow files."                                                                                                                           | Give the App the Workflows permission, or update the branch by hand.                                                                                                                   |
| "Polling only: the forge cannot reach this dashboard."                                                                                                                                             | Fix `RP_ORIGIN`. See [What needs a public address](#what-needs-a-public-address).                                                                                                      |
| An installation stays in the list but fails to read                                                                                                                                                | It was removed or suspended on GitHub. See [Keeping the list current](configuration.md#github-account-sign-in).                                                                        |

## Reference

The rest of this page is for checking an App you already made, and for anyone
who calls the board's API. You don't need it to get connected.

### Which app is used

One app is in effect at a time:

1. An app saved in the board, with its client secret, private key and webhook
   secret stored encrypted with `ENCRYPTION_KEY`. They are write-only: no
   response, log line or error returns them.
2. Otherwise the app the server's `GITHUB_APP_*` variables describe.
3. Otherwise none. No app is built in.

`GET /api/v1/connections/github/app` reports which one applies (`saved` or
`server`) and, for a saved app, the server's app it would fall back to.
`PUT` on the same path saves an app you already have, from its App ID, client
ID, client secret and private key (the whole `.pem` text). `DELETE` removes
the saved app, so the server's applies again. All three need a browser
session; a personal API token is refused. The board
applies a saved or removed app at once, with no restart: the next read,
installation token and sign-in uses it, and nothing cached for the old app is
used again. A refresh that was running when the app changed is dropped, so it
can't write the old app's data back.

If the new app has a different ID than the one in use, the linked GitHub
sign-in and the installations belonged to the old app and are removed. The
board asks GitHub to revoke the sign-in's grant first and says whether GitHub
confirmed it. With no app in use before, there is nothing to revoke it as, so
the sign-in is removed without a revocation. Removing a saved app that can't be
opened with the current `ENCRYPTION_KEY` also forgets its sign-in, even when
the server's app has the same ID. The app and what it granted are removed in
one step, but a 500 means the change may already be applied: the app and its
grants can be gone while a later step, such as rebuilding the sources, failed.
Send the same request again. A repeat is safe, but it may report
`signInRemoved: false` and `revoked: null`, since the first attempt already
removed the sign-in. Two cases answer `revoked: false` on the repeat, which
errs on the cautious side: a revocation that succeeded before the store
failed is tried again with a token GitHub no longer knows, and for a saved
app that can't be opened the revocation runs as the server's own app, which
GitHub likely refuses. Check the grant on GitHub then. Changing only the
secrets or the private key of the same app keeps the sign-in and the
installations. Environment variables are still read only when the board
starts.

### At start-up

The sign-in and installations belong to one App ID, which the board records
every time it applies a change, in the same step. At start-up it compares that
ID with the App now in effect. When `GITHUB_APP_ID` changed while a sign-in for
another App is stored, the board forgets what the old App granted, the same as
a live change, and keeps your personal access token, the per-repository
choices, the webhook token and secret, and your passkeys. Nothing is deleted or
uninstalled on GitHub.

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
(`GET /app`) and takes the slug, name and owner from the answer. Nothing
changes, and the answer names the field, when:

- the private key isn't a key, or GitHub doesn't accept it for that App ID
  (`privateKey`, 400);
- the client ID isn't the one GitHub reports for the app (`clientId`, 400);
- a field is missing (400);
- GitHub can't be reached (502).

GitHub can't check the client secret from here, so a wrong one shows up at
sign-in, and the fix is to save the app again with the right one. Saving the
same App ID with a new secret or key keeps the sign-in, the installations and
the webhook secret; a different App ID removes the sign-in and installations as
described above. The answer is the same as for `DELETE`: `signInRemoved` and
`revoked`, with the status of the app now in effect.

Send `webhook: true` and the board also points the app's webhook at itself,
with the same secret the other webhooks use. This needs `RP_ORIGIN` to be an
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
don't fill in the form above. This follows
[GitHub's manifest flow](https://docs.github.com/en/apps/sharing-github-apps/registering-a-github-app-from-a-manifest).
It needs `ENCRYPTION_KEY` and `RP_ORIGIN`, and a browser session like the other
routes.

In Settings, **Connections**, with no app in effect, the GitHub App section
explains the two ways to get one, and offers **Create a GitHub App**. The
personal access token and username sit below it, under **Or use a personal
access token**, and the page's own button covers those fields only, not the
App. The installation ID field is hidden until an app is in effect.

Choose **My account** or **An organization** (then give its name), decide on
instant updates (on only when GitHub can reach the board, and the page says why
when not), and press the button. The page sends your choices to the route
below, then leaves for GitHub in the same tab. Confirm the name there and press
**Create GitHub App** within one hour. If you come back with an error, the
section says what happened. The sentences are in
the [Errors table](#errors). The redirect carries a code for each:
`app_creation_failed`, `app_save_failed` and `apply_failed`. The setup page
words them for the case where creation started there and no app is in effect
yet. An unknown, used or expired state cannot say where it came from, so
`app_invalid_state` lands on the setup page, not on Settings.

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
[table above](#permissions), keeps the App private, turns on the Setup URL's
**Redirect on update**, and requests no events.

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
it logs an error, ignores the saved app, and uses the server's variables or
none. The status then reads `savedUnreadable: true`. To recover, either set the
key the app was saved with back, or remove the saved app with `DELETE` on the
same path (**Remove saved app** in the GitHub card) and save it again.

### Which credential wins

- An installation wins over a saved personal access token for reading and for
  every action. The token stays saved.
- If the installation's client can't be built, for example because the private
  key is unreadable, the dashboard falls back to the linked account, then to the
  saved token. See [Installations](configuration.md#github-account-sign-in).
- With no installation, the linked GitHub account's user token wins over a saved
  personal access token.
- Comments are the one exception. With a token saved, every comment goes out as
  the token's user, because Dependabot refuses commands from an App. With no
  token saved, `@dependabot` commands go out as the linked GitHub account and
  every other comment goes out as the App.
