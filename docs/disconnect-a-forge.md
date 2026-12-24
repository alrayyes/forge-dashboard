# Disconnect a forge

**Disconnect** appears on a forge's card in Settings, then Connections, while
there is something to remove: a sign-in, and for GitHub an App
installation too. It says what it removes and asks you to
confirm on the card. **Cancel** or Escape backs out.

## When it's refused

- The forge's account is allowed to sign in and is the only way in. Add a
  passkey or allow the other account first.
- You signed in with a forge account and a passkey is registered. Sign in with
  the passkey.
- The board can't read what other ways in there are. Nothing changed, so try
  again.

## What it removes

What gives the dashboard access to that forge, however it was set up:

- the linked account
- the list of published releases it keeps
- for GitHub, every App installation

There is no fallback to an earlier credential. The dashboard stops reading that
forge at once, and a sign-in you started earlier can't be finished. The other
forge isn't touched.

## What it leaves

Your Forgejo instance address and the Client ID you gave stay, filled in on the
card and on the setup page, so **Connect Forgejo** works without typing. To use
another instance, type over them. An address alone links nothing: the dashboard
reads nothing from it and doesn't count Forgejo as set up.

Nothing is deleted on the forge itself.

- The GitHub App stays installed. The dashboard asks GitHub to revoke its grant.
  If GitHub can't confirm, the card says the link was removed all the same and
  where to revoke it yourself: GitHub's Settings, Applications, Authorized
  GitHub Apps.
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

Disconnecting can take a while when the forge is slow. The button stays busy,
**Save** asks you to wait, and the other forge's buttons wait too.

If no answer comes back, the card reads your settings again and says what is
still saved. The next **Save** checks again first, and if it can't check, or
something changed, it saves nothing and says so.

The forge's form fields then show what is still saved, so a later **Save**
can't put anything back. Edits elsewhere in the form stay unsaved.

Disconnecting the last forge the board reads opens
[Set up your board](set-up-your-board.md).
