# Use a GitHub App you already have

Save an App you made earlier in the board, or swap the server's App for another.

## Save your App

With no App in effect, the GitHub card shows **Use a GitHub App you already
have**. Enter the **App ID**, the **Client ID** (not the App ID), the **Client
secret** and the **Private key** (the whole text of the `.pem` file), then
choose **Save GitHub App**. The App is in effect at once, with no restart. You
should see the card name it and link to it on GitHub. The secrets are
write-only: the form clears, and nothing shows them again.

- Without `ENCRYPTION_KEY` the card says so and shows no form.
- A key that isn't this App ID's, or a Client ID that isn't the App's, is marked
  beside its field. Nothing is saved.
- GitHub can't check the client secret, so a wrong one only shows when you sign
  in.
- If GitHub can't be reached, nothing is saved. Try again.
- If the board answers with an error, the App may already be saved. Check the
  card, and save again if it isn't there. A repeat is safe.

## Instant updates

**Set up instant updates** is empty to start with, and nothing changes on GitHub
unless you tick it. It is off, with the reason, when GitHub can't reach the
board's address. The card says whether the webhook was set. If it couldn't be,
it offers **Try the webhook again**. Enter the App's details again with the same
App ID: the sign-in and installations stay.

## Check the App's permissions

When the App has less access on GitHub than the board needs, the card shows a
warning under its name with the missing permissions. Change them in the App's
settings on GitHub, accept them where the App is installed, then choose **Check
again**. The card says what it found. A saved App is asked live. The server's
own App is checked about once an hour, so it can take that long to clear.

## Use a different App

The card offers **Use a different app** next to a saved App and next to the
server's. The board asks first and says what you lose and keep.
**Continue** opens the forms to create an App or save one you have. **Cancel**
or Escape keeps the current App. Once another is saved, it takes over:

- A different App ID removes the GitHub sign-in and installations, so you
  connect and install again. A saved token stays.
- The same App ID moves the server's App into the board. The sign-in and
  installations stay.

If GitHub didn't confirm revoking the removed sign-in, the card says so. Revoke
it under GitHub's **Settings, Applications, Authorized GitHub Apps**.

The server's variables don't change, so **Reset to default** brings its App
back (see [Replace or reset a GitHub App](replace-or-reset-a-github-app.md)).
