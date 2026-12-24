# Create a GitHub App by hand

Make the App on GitHub yourself when you'd rather fill in each setting.
Otherwise [let Settings create it](create-a-github-app-from-settings.md).

`<origin>` below means your `RP_ORIGIN`, such as `https://dash.example.com`,
with no trailing slash. You need the same things as for the Settings way: HTTPS
at the real address, a passkey and `ENCRYPTION_KEY`.

## Create the App

1. Open [GitHub's new App page](https://github.com/settings/apps/new). For an
   organization, use **Settings, Developer settings, GitHub Apps** there
   instead.
2. Enter any **GitHub App name**. GitHub shows its URL name (the slug) after
   step 12. You need it later.
3. Set **Homepage URL** to `<origin>`.
4. Under **Identifying and authorizing users**, set **Callback URL** to
   `<origin>/api/v1/connections/github/callback`. The match is exact: a
   different scheme, host or port is refused.
5. Leave **Expire user authorization tokens** on. The dashboard renews them.
6. Turn **Request user authorization (OAuth) during installation** off. On, it
   also switches off the Setup URL.
7. Leave **Enable Device Flow** off.
8. Under **Post installation**, set **Setup URL** to
   `<origin>/api/v1/connections/github/installed` and turn **Redirect on
   update** on. This sends you back to the dashboard after you install, so you
   never copy an installation ID.
9. Under **Webhook**, clear **Active**. Leave **SSL verification** on and
   subscribe to no events. See [why](github-app-webhooks.md).
10. Set the permissions on [this page](set-the-github-app-permissions.md).
11. Under **Where can this GitHub App be installed?**, keep **Only on this
    account**. Choose **Any account** if the App must be installed on an
    organization you belong to. An organization owner may need to approve it.
12. Choose **Create GitHub App**.

You should now see the App's settings page with its **App ID** and **Client
ID** near the top.

## Get its secrets

On the App's settings page:

1. Under **Client secrets**, choose **Generate a new client secret** and copy
   the value. GitHub shows it once.
2. Under **Private keys**, choose **Generate a private key**. GitHub downloads a
   `.pem` file.

## Next

[Save the App in the board](use-a-github-app-you-already-have.md).
