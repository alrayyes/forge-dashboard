# Connect Forgejo

Open **Settings**, then **Connections**. The Forgejo card needs the address of
your instance, then one of two ways in.

## Link your account

1. On your Forgejo, open Settings, then Applications, and register an OAuth app.
2. Leave **Confidential client** off and set the redirect URI the card shows.
3. Type the instance address and the app's Client ID, then press **Connect
   Forgejo**.

Where the deployment has its own Forgejo client, leave the Client ID empty. The
access token renews itself and is stored encrypted.

While an account is connected, **Instance URL** is read-only. Disconnect to use
another instance, or sign in to another instance to move the link there, as
described in [Move to another Forgejo instance](move-to-another-forgejo-instance.md).

## Username only

Save the instance address and your username, without linking. You see that account's
public repositories on that instance, with no credential.

## Sign in again

A connected card offers **Sign in again**, with no need to disconnect first. It
goes to the same instance, with the Client ID saved for it, so there is nothing
to type. When the instance refuses the saved sign-in, the card says so. An
instance that is only unreachable or failing doesn't trigger that.

## Save and discard

**Save** and **Discard** show only while a field differs from what is saved. The
server decides whether a save is valid. A refused save names the reason and puts
focus on the field. If a save is accepted but the dashboard can't use it yet,
the error says the settings are saved but not in effect. Save again to retry.

To remove the connection, see [Disconnect a forge](disconnect-a-forge.md).
