# Create a GitHub App from Settings

A GitHub App gives the dashboard its own rate-limit budget, signs you in with
GitHub and keeps installations current. Settings can create one for you, even
on a new board.

## Before you start

You need:

- The dashboard running over HTTPS at its real address, with `RP_ORIGIN` set to
  that address and `RP_ID` to its domain.
- A passkey registered (see [Sign in with a passkey](sign-in-with-a-passkey.md)).
- A GitHub account that owns the repositories you want to see, or is an owner of
  their organization.
- `ENCRYPTION_KEY` set on the dashboard. The App's secrets are stored encrypted
  with it. Without one, Settings says "This board can't keep an app's secrets"
  and offers no form.

## Create it

1. Open **Settings**, then **Connections**, and find the **GitHub App** part of
   the GitHub card. If it already names an App, you have one. To replace it, see
   [Use a GitHub App you already have](use-a-github-app-you-already-have.md)
   (**Enter an existing app instead** on the same card).
2. In the **Create a GitHub App** form, pick **My account** or **An
   organization** and type its name. Leave **Instant updates** on only if GitHub
   can reach the board over the internet. It is greyed out, with the reason,
   when it can't, and that is fine.
3. Choose **Create a GitHub App**. Your browser goes to GitHub. Confirm the name
   and press GitHub's own **Create GitHub App** button within one hour.
4. GitHub sends you back. You should see the card name your App and link to it
   on GitHub. On a new board you land on the setup page instead, where
   **Authorize with GitHub** is now offered. After a webhook warning the board
   keeps you on Settings so you can read it.

Then go to [Install the GitHub App](install-the-github-app.md).

## A new board

A new board sends every page to the setup page, but Settings stays open while
the server has no GitHub App of its own. Once the App is saved, Settings goes
back to the setup page. A board that already has a linked account or an
installation is never sent there.

## If it doesn't work

If you cancel on GitHub or close the tab, nothing is saved. Start again from
step 2. If you confirm after the hour is up, the board says the link had
expired and saved nothing. Start again. Other messages are in [Fix GitHub App
creation errors](fix-github-app-creation-errors.md).
