# Set up with GitHub

You can own a new board with your GitHub account instead of a passkey.

## Before you start

The board signs you in through a GitHub App, so it needs what
[creating one](create-a-github-app-from-settings.md) needs: HTTPS at its real
address, with `RP_ORIGIN`, `RP_ID` and `ENCRYPTION_KEY` set. You don't need a
passkey.

## Make the board yours

1. On **Set up Forge Board**, press **Set up with GitHub**.
2. In step 1, create a GitHub App, or choose **Enter an existing app instead**.
   You come back to the same page with **App saved**.
3. Press **Sign in with GitHub** and approve. The board is now yours.
4. Install the App on your account or an organization, then press **Continue**.
   Or press **Skip for now**: the board reads nothing from GitHub until you
   install it.

The account you approve with owns the board, and you can sign in with it from
then on. You can add a passkey later on the Account page.

You can't replace or remove the App until the board is yours. After that, use
**Settings**, then **Connections**. If you entered the wrong App, press **Choose
another way** and start again.

## One browser at a time

While you're setting up, nobody else can. That lasts an hour from when you
start, then what you entered is deleted. A restart of the server ends it too.
Press **Choose another way** to end it yourself. An App you created on GitHub
stays there; enter it again or delete it on GitHub.

Another browser sees **Setup is open in another browser** and the time it can
start. Press **Check again** there once you're done.

One address can start a few times in a row, then has to wait a while.

## If you cancel

Cancel at GitHub, or let it refuse, and the board still has no owner. The App
stays saved, so try step 2 again.

## After a reset

After `reset-passkeys`, enter the [setup code](sign-in-with-a-passkey.md)
first. Step 1 then shows the App you saved before, so sign in with GitHub in
step 2.
