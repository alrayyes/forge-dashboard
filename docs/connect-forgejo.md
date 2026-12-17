# Connect Forgejo

Open **Settings**, then **Connections**. The Forgejo card needs the address of
your instance, then one of three ways in.

## Link your account

1. On your Forgejo, open Settings, then Applications, and register an OAuth app.
2. Leave **Confidential client** off and set the redirect URI the card shows.
3. Type the instance address and the app's Client ID, then press **Connect
   Forgejo**.

Where the deployment has its own Forgejo client, leave the Client ID empty. The
access token renews itself, is stored encrypted, and wins over a pasted token
while the account is linked.

While an account is connected, **Instance URL** is read-only. Disconnect to use
another instance, or sign in to another instance to move the link there, as
described in [Move to another Forgejo instance](move-to-another-forgejo-instance.md).
A pasted token saved for a different instance is cleared when you link, since it
was issued for another host.

## Token

Generate one under Settings, then Applications, then **Generate New Token** on
your Forgejo. The field's own hint lists every scope. The easy one to miss is
`read:user`. Without it, repository discovery is refused with a 403.

## Username only

Leave the token blank with the instance address set. You see that account's
public repositories on that instance, with no credential. A token wins over a
username if you set both, and a blank token field on save keeps the saved one.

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
