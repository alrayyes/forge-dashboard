# Set up with Forgejo

You can own a new board with your Forgejo account instead of a passkey.

## Before you start

Your Forgejo has to be reachable at a public address. For one on a private
network, [create a passkey](sign-in-with-a-passkey.md) and then
[connect Forgejo](connect-forgejo.md).

## Make the board yours

1. On **Set up Forge Board**, press **Set up with Forgejo**.
2. On your Forgejo, open Settings, then Applications, and register an OAuth
   app with **Confidential client** off and the redirect URI the page shows.
3. Paste the instance address and the app's Client ID into the page.
4. Press **Sign in with Forgejo** and approve.

The account you approve with owns the board, and you can sign in with it from
then on. You can add a passkey later on the Account page.

## One browser at a time

While you're setting up, nobody else can. That lasts an hour from when you
start, then what you entered is deleted. A restart of the server ends it too.
Press **Choose another way** to end it yourself.

Another browser sees **Setup is open in another browser** and the time it can
start. Press **Check again** there once you're done.

One address can start a few times in a row, then has to wait a while.

## If you cancel

Cancel at Forgejo, or let it refuse, and the board still has no owner. What you
typed stays on the page, so try step 2 again.

## After a reset

After `reset-passkeys`, enter the [setup code](sign-in-with-a-passkey.md)
first. Step 1 then shows as registered, with the saved address and Client ID
filled in.
