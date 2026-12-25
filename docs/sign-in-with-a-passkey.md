# Sign in with a passkey

There are no passwords. You sign in with a passkey your browser, password
manager, phone or security key keeps.

## The first visit

A board with no owner shows **Set up Forge Board**. Press **Create a passkey**,
and you're its only user, or set up with
[GitHub](set-up-with-github.md) or [Forgejo](set-up-with-forgejo.md).
Passkeys need no username; the browser offers the one it saved for the site.

Once the board has an owner, the setup screen is gone and the server refuses a
second registration. If someone else finishes first, your open page says
**This board already has an owner**. Add more passkeys on the Account page.

## Add, rename and remove passkeys

The Account page (`/account.html`) lists each passkey by name. Give each one a
name you will recognise, such as "laptop" or "YubiKey", with 1 to 64 characters.
**Rename** and **Remove** sit beside each name. A passkey that never had a name
shows the date it was added.

The header's round button, or **More** on a phone, has this page, **Settings**,
**Audit log**, **Help** and **Sign out**.

You can remove your last passkey, from a passkey session, while a [forge
account is allowed to sign in](sign-in-with-a-forge-account.md).

## A security key that sign-in can't use

An old key, such as a YubiKey registered when sign-in asked for a username, may
hold a passkey the browser can't offer on its own. Sign in with a saved passkey,
then add the key again on the Account page.

Two failed prompts lead here. If that key was your only passkey, see the next
section.

## You lost every passkey

There is no email or SMS recovery. Whoever runs the dashboard fixes it on the
host:

```sh
forge-dashboard reset-passkeys
```

It clears your passkeys and prints a setup code. Run it with `--yes` to go
ahead. Open the site, enter the code, then create a passkey. Only the browser
that entered the code can finish, within 15 minutes.

The code works once. Five wrong tries from one address and you wait 5 minutes.
Lost it, or ran out of time? Run the command again for a new one.

Settings and the webhook token stay. [Forge
sign-in](sign-in-with-a-forge-account.md) is off until you turn it on again.

## Pages you were on

A signed-out visit to a page, or a session that ends while you're on one,
goes to the sign-in page. The card says which page you'll return to, and signing
in takes you there. Only the dashboard's own pages are followed. Anything else
leads to the front page.

If it ends while you're at a forge connecting it, the connection isn't saved.
Sign in, then start again.

## For the person who runs it

A passkey is bound to the address it was created for. Set `RP_ID` to the
dashboard's domain and `RP_ORIGIN` to its full address, such as
`https://board.example.com`. The defaults are `localhost` and
`http://localhost:8080`, and a passkey made against them stops working on a real
domain.

If sign-in tells you to wait, see
[When sign-in says to wait](when-sign-in-says-to-wait.md).
