# Sign in with a forge account

A connected GitHub or Forgejo account can open the dashboard too, once you allow
it. It is off for every new link, per forge, so that it never widens who can get
in without you choosing it. A board [set up with
Forgejo](set-up-with-forgejo.md) starts with it on.

## Turn it on

On a linked forge's card on the Account page, or in Settings, then Connections,
tick "Allow signing in to the dashboard with this GitHub (or Forgejo) account".
It saves as soon as you press it, apart from **Save**.

- A link made before the dashboard recorded the account's id can't turn it on.
  Connect the forge again.
- Linking the same account again keeps it on (on Forgejo, on the same
  instance). Linking another account starts it off.
- A personal API token can't change it. Use a signed-in browser.
- The login page shows a "Sign in with" button, under the passkey button, for
  each forge that is on.

## Turn it off

Resetting the passkeys on the server turns it off for every forge.

## The last way in

Each passkey and each allowed forge account is a way in. The board refuses any
change that would leave none, or whose outcome it can't read. [Add a
passkey](sign-in-with-a-passkey.md) or allow another account first.

## What a forge session can't do

A session that began with a forge account can't disconnect a forge or add a
passkey while one is registered. Those controls show locked, with "sign in with
a passkey to do this". It can't remove the last passkey either: sign in with
that passkey first. With no passkey registered, it can add one, and disconnect
a forge if another way in remains.

## What happens when you use it

The forge asks you to approve, then sends the browser back. The dashboard checks
that only the browser that started the attempt finishes it, that it is the
account you linked and allowed, and, when the forge names itself in its answer,
that it is the instance the attempt began on. Then a session starts and you go
to the page you asked for.

Otherwise you land on the login page with a one-line reason, such as the forge
refusing, the account not being the linked one, or the forge not answering. The
message for "not the linked account" is the same for every mismatch and never
names the account that tried.

A sign-in that hits the limit says how long to wait (see [When sign-in says to
wait](when-sign-in-says-to-wait.md)).

## A link the forge rejected

A saved link the forge has rejected (revoked or expired) never stops the
sign-in. You just proved who you are there, so a session starts and you can't be
locked out. You go to Settings instead, where the card says the saved connection
was rejected and offers **Sign in again**. On Forgejo, signing in replaces the
link itself, so only a GitHub link is left to reconnect.
