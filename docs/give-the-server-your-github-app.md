# Give the server your GitHub App

After you [create the App by hand](create-a-github-app-by-hand.md), the server
needs its secrets. Skip this if you created the App from Settings.

## Generate the secrets

On the App's settings page:

1. Under **Client secrets**, choose **Generate a new client secret** and copy
   the value. GitHub shows it once.
2. Under **Private keys**, choose **Generate a private key**. GitHub downloads a
   `.pem` file.
3. Encode the key in one line of base64:

   ```sh
   base64 -w0 your-key.pem
   ```

   On macOS, `base64` has no `-w` option: use
   `base64 -i your-key.pem | tr -d '\n'`.

   On Windows PowerShell, use:

   ```powershell
   [Convert]::ToBase64String([IO.File]::ReadAllBytes("your-key.pem"))
   ```

## Set the variables

Set these on the dashboard and restart it. In Docker Compose that is the
`environment:` list of the service, or a file named in `env_file`.

| Variable                        | Value                                                          |
| ------------------------------- | -------------------------------------------------------------- |
| `GITHUB_APP_ID`                 | The numeric **App ID** from the settings page.                 |
| `GITHUB_APP_PRIVATE_KEY_BASE64` | The base64 output from the last step.                          |
| `GITHUB_APP_CLIENT_ID`          | The **Client ID**, which is not the App ID.                    |
| `GITHUB_APP_CLIENT_SECRET`      | The client secret you generated.                               |
| `GITHUB_APP_SLUG`               | The App's URL name, the last part of `github.com/apps/<slug>`. |

You should then see **Connect GitHub** under **Settings, Connections**, and the
GitHub card showing your App by its slug, or by its App ID when there is no
slug.

The first two turn the App on. The client ID and secret turn on **Connect
GitHub**, and you need both. The slug adds a link for installing the App to the
setup page.

The dashboard checks the private key at start-up, so a bad key stops the start
instead of failing on your first save. See [Fix GitHub App start-up and sign-in
errors](fix-github-app-sign-in-errors.md).

## Next

[Install the GitHub App](install-the-github-app.md).
