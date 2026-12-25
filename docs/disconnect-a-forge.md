# Disconnect a forge

**Disconnect** appears on a forge's card in Settings, then Connections, and on
the Account page, while you have a sign-in there. It says what happens and asks
you to confirm on the card. **Cancel** or Escape backs out.

## When it's refused

- The forge's account is allowed to sign in and is the only way in. Add a
  passkey or allow the other account first.
- You signed in with a forge account and a passkey is registered. Sign in with
  the passkey.
- The board can't read what other ways in there are. Nothing changed, so try
  again.

## What it removes

**GitHub**: it removes the link to your account. The token pair and your opt-in
to sign in with GitHub go. The GitHub App and its installations stay, so the
board keeps reading your repositories through them. Until you link an account
again, the board can't post Rebase and Recreate on Dependabot pull requests, and
you can't sign in with GitHub. With no installation saved, what the board had
read from GitHub goes too, and it stops reading GitHub.

**Forgejo**: it removes the link to your account and drops what the board had
read, and the board stops reading your Forgejo repositories. You can't sign in
with Forgejo until you link again.

Either way a sign-in you started earlier can't be finished, and the other forge
isn't touched. To stop reading through installations, uninstall the App on
GitHub or [forget the saved App](replace-or-reset-a-github-app.md#forget-the-saved-app).

## What it leaves

Your Forgejo instance address and Client ID stay filled in, so **Connect
Forgejo** works without typing. An address alone links nothing, and Forgejo
doesn't count as set up.

Nothing is deleted on the forge itself.

- The GitHub App stays installed, and saved in the board. The dashboard asks
  GitHub to revoke its grant. If GitHub can't confirm, the card says the link was
  removed all the same and where to revoke it yourself: GitHub's Settings,
  Applications, Authorized GitHub Apps.
- A Forgejo grant stays valid. Forgejo has no revocation endpoint, so remove it
  under Settings, Applications, Authorized OAuth2 Applications on your instance.
- Webhooks stay on their repositories. Remove them by hand if you aren't coming
  back.
- The dashboard keeps its webhook token and secret, which both forges share, and
  your per-repository choices, such as ignored repositories and auto-update.
  They apply again if you reconnect. On Forgejo that holds only for the same
  instance (see [Move to another Forgejo
instance](move-to-another-forgejo-instance.md)).

## While it runs

With a slow forge the button stays busy, and **Save** and the other forge's
buttons wait.

If no answer comes back, the card reads your settings again and shows what is
still saved, so a later **Save** can't put anything back. If **Save** can't
check, or something changed, it saves nothing and says so.

If it leaves the board nothing to read, you stay in Settings. The board then has
no repositories until you connect one again.
