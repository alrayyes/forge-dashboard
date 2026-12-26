# Use a GitHub App you already have

Save an App you made earlier in the board, or swap the saved one for another.

## Save your App

With no App in effect, the card shows the create form. Choose **Enter an
existing app instead** for the form to enter one, and **Cancel** to go back. Set
what the list says on GitHub, copying the three addresses with the buttons.
Enter the **Client ID** (not the App ID), the **Client secret** and the
**Private key**: paste the `.pem` file's text or use **Choose `.pem` file**. The
board reads the App ID from GitHub. Then choose **Save GitHub App**. The App is
in effect at once. Nothing shows the secrets again.

- Without `ENCRYPTION_KEY` the card says so and shows no form.
- A key and Client ID from different Apps are marked. Nothing is saved.
- A file that isn't a private key, or is over 16 KB, is refused.
- GitHub can't check the client secret, so a wrong one shows when you sign in.
- If GitHub can't be reached, nothing is saved. If the board answers with an
  error, check the card, and save again if the App isn't there. A repeat is
  safe.

## Instant updates

**Set up instant updates** is empty to start with, and nothing changes on GitHub
unless you tick it. Ticked, the board sets up the webhook. It is off, with the
reason, when GitHub can't reach the board's address. The card says whether the
webhook was set. If it couldn't be, it offers **Try the webhook again**, which
also asks for the App ID: the sign-in and installations stay.
[Fix a webhook that was not set](fix-github-app-webhook-errors.md) lists the
reasons.

## Check the App's permissions

When the App has less access on GitHub than the board needs, the card shows a
warning under its name with the missing permissions. Change them in the App's
settings on GitHub, accept them where the App is installed, then choose **Check
again**. The card says what it found. Permissions the board can do without are
listed apart, with no warning.

## Use a different App

The card offers **Use a different app** next to the saved App. The board asks
first and says what you lose and keep. **Continue** opens the create form, with
**Enter an existing app instead**. **Cancel** or Escape keeps the current App.
Once another is saved, it takes over:

- A different App removes the GitHub sign-in and installations, so you connect
  and install again.
- The same App keeps the sign-in and installations.

If GitHub didn't confirm revoking the removed sign-in, the card says so. Revoke
it under GitHub's **Settings, Applications, Authorized GitHub Apps**.

## Upgrading from the server's variables

The board no longer reads any `GITHUB_APP_*` variable, and names the ones still
set in its start-up log. Save the same App here, with its Client ID, a client
secret and a private key: the sign-in and installations stay. Then remove the
variables.
