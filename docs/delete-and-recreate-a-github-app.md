# Delete and recreate a GitHub App

For an App that is missing several permissions or is set up wrong, replacing it
can be less work than changing it by hand. Open **Settings, Connections**, find
the GitHub App part of the GitHub card and choose **Delete and recreate app**.

The card warns you first. Deleting the App uninstalls it everywhere, so GitHub
repositories leave the board until the new App is installed. The new App is
private, so accounts other than its owner may not be able to install it. Your
linked GitHub account is removed too, and GitHub sign-in stays off until you
allow it again. The board refuses while the GitHub sign-in is your only way in.

1. Delete the old App on GitHub. The board links to its **Advanced** page,
   because GitHub has no API for
   [deleting an App](https://docs.github.com/en/apps/maintaining-github-apps/deleting-a-github-app).
2. Choose **I have deleted it**. The board asks GitHub with the saved key, and
   goes on only if GitHub rejects the key or doesn't know the App.
3. Choose **Create the new app**. It has the same owner and a new name, which you
   can change on GitHub. Confirm there within one hour.
4. Link your GitHub account again, then install the App. See
   [Create a GitHub App from Settings](create-a-github-app-from-settings.md).

If the old App still shows under **Authorized GitHub Apps** in your GitHub
settings, revoke it there.

You can stop part way. The card says the replacement is not finished, even after
a reload. While the old App is still on GitHub, the board keeps using it and
**Cancel replacement** drops the replacement. Once it's gone, **Finish
replacing** carries on and **Remove saved app** forgets it.
