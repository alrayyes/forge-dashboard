# Install the GitHub App

Once the board has an App ([from Settings](create-a-github-app-from-settings.md)
or [by hand](create-a-github-app-by-hand.md)), authorize it and install it on
your account.

## Connect and install

1. Open the dashboard and sign in with your passkey. While nothing is linked,
   every page sends you to the setup page. Once something is, you can also use
   **Settings, Connections**.
2. Authorize the App. On the setup page, choose **Authorize with GitHub**
   (step 2, after you set up the App in step 1). In Settings, choose **Connect
   GitHub**. Approve it on GitHub.
3. Install the App. On the setup page, choose **Install on GitHub (opens
   in a new tab)** in step 3. In Settings, choose **Install the app on
   GitHub**. Pick the account and the repositories. GitHub sends you back and
   the dashboard saves the installation.

You should now see the installation as a row, then your repositories. If the App
was already installed on your account before you signed in, signing in saves it
and the card offers **Add or change repositories on GitHub** instead.

## Install on an organization

An App created from Settings is private, so GitHub offers only the account that
owns it. To install it on your organizations too:

1. On GitHub, open the App's settings: **Settings, Developer settings, GitHub
   Apps** on your account, or on the organization that owns it. Choose **Edit**.
2. Choose **Advanced**, then **Make public**, and confirm.
3. In the dashboard, open **Settings, Connections** and use **Add or change
   repositories on GitHub**, or **Install the app on GitHub** if it isn't
   installed anywhere yet. Then pick the organization.

A public App can be installed by anyone, but that gives them nothing on your
board: an installation is saved only when it's in the list of the account you
connected. GitHub won't let you make the App private again while other accounts
have it installed. If only one organization needs the board, choose **An
organization** when you create the App instead.

If you're a member but not an owner, an owner may need to approve the
installation. The page says it is waiting. Press **Check again** after they
approve.
