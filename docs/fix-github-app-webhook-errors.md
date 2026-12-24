# Fix a GitHub App webhook that was not set

What to do when saving an App you already have with **Set up instant updates**
ticked ends with "The webhook could not be set". The board still works, and it
checks for changes on its own schedule. After a save, the card names the reason.
Each line is the reason, then what to check.

- **GitHub did not accept the app's private key.** The App ID and the private
  key aren't the same App's, or the key was deleted on GitHub. Check both, and
  generate a new key in the App's settings if needed.
- **GitHub could not find this app.** The App ID is wrong, the App was deleted,
  or GitHub would not let it change its webhook. Check the App ID, and that the
  App is still in your GitHub Apps.
- **GitHub had a problem on its side.** Wait a few minutes, then try again.
- **The board could not reach GitHub.** Check the board's network connection and
  any proxy or firewall, then try again.
- **GitHub refused the change.** Check the App's settings on GitHub, then try
  again.

Choose **Try the webhook again** and enter the App's details with the same App
ID. The sign-in and installations stay.

The reason shows until you reload the page. After that the card only says the
webhook was not set, and trying again gives a fresh answer. The board never
shows GitHub's own reply, because it can echo the private key.

The App's missing optional permissions, such as Workflows, are not a cause. The
webhook is set as the App itself and needs none of them.

If the board's address is one GitHub can't reach, the webhook is not tried. See
[GitHub App webhooks and addresses](github-app-webhooks.md).
