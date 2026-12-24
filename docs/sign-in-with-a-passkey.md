# Sign in with a passkey

The dashboard has no passwords. You sign in with a passkey, a key your browser,
password manager, phone or security key keeps for the site.

## The first visit

The first visit registers a passkey and makes you the dashboard's only user.
Neither registering nor signing in asks for a username. The sign-in button
starts the passkey prompt straight away, and the browser offers the passkey it
has saved for the site.

Registration closes for good once a passkey exists. The registration button
shows only on an instance with no users, and the server refuses a second
registration even if you call it by hand. Add more passkeys from Settings while
signed in.

## Add, rename and remove passkeys

Settings lists each passkey by name. Give each one a name you will recognise,
such as "laptop" or "YubiKey", with 1 to 64 characters. **Rename** and
**Remove** sit beside each name. A passkey that never had a name shows the date
it was added.

## Your account and signing out

The round button in the header says who's signed in, and holds **Account**,
where your passkeys are, and **Sign out**. On a phone, **More** has the account
row first and **Sign out** last.

## A security key that sign-in can't use

A key registered back when sign-in asked for a username, such as a YubiKey, may
hold a passkey the browser can't offer on its own. Sign in on a device with a
saved passkey, then add the key again from Settings. It now registers in a form
sign-in can use.

The login page points here after a second failed prompt in a row. The browser
reports a cancelled prompt and a missing passkey the same way, so the page can't
tell which one happened.

If that key was your only passkey, see the next section.

## You lost every passkey

There is no email or SMS recovery, so the fix is on the host. The person who
runs the dashboard runs this command:

```sh
forge-dashboard reset-passkeys
```

It clears your passkeys and reopens registration. Settings and the webhook
token stay.

## Pages you were on

A signed-out visit to a page, or a session that ends while you're on one,
goes to the sign-in page. The card says which page you'll return to, and signing
in takes you there. Only the dashboard's own pages are followed. Anything else
leads to the front page.

If the session ends while you're at a forge connecting it, the sign-in page says
the connection wasn't saved. Sign in, then start the connection again.

## For the person who runs it

A passkey is bound to the address it was created for. Set `RP_ID` to the
dashboard's domain and `RP_ORIGIN` to its full address, such as
`https://board.example.com`. The defaults are `localhost` and
`http://localhost:8080`, and a passkey made against them stops working on a real
domain.

If sign-in tells you to wait, see
[When sign-in says to wait](when-sign-in-says-to-wait.md).
