# GitHub App webhooks and addresses

Which parts of a GitHub App need a public address, and why the App's own
webhook stays off.

## Leave the App's webhook off

The dashboard adds a webhook to each repository itself, subscribed to the events
it needs. Don't subscribe the App to them as well, or each change arrives twice.
The board shows no URL or secret for the App's own webhook, so you can't point
one at the dashboard by hand.

The cost: the dashboard isn't told when someone removes or suspends an
installation on GitHub. Such an installation stays in the list and fails to read.
Lift the suspension, then reload **Settings, Connections**, open the setup page
or sign in again.

An App created from the board can have its webhook set up for you (see [Create
a GitHub App from Settings](create-a-github-app-from-settings.md)). An App
webhook that already reaches the dashboard with the matching secret keeps
working. GitHub sends the `installation` and `installation_repositories` events
to every App with an active webhook, so there is nothing to subscribe to.

## What needs a public address

- **Callback URL and Setup URL.** Your browser follows these, not GitHub's
  servers, so they only need to open from the machine you sign in on. GitHub
  checks the Callback URL against `RP_ORIGIN` exactly. The dashboard doesn't
  check the Setup URL, so a typo there shows up as a missing installation.
- **Repository webhooks.** GitHub's servers deliver these, so the address must
  be public HTTPS. With `RP_ORIGIN` on localhost, a private address or plain
  HTTP, the dashboard adds no hooks and falls back to polling. The card then
  says "Polling only: the forge cannot reach this dashboard." Fix `RP_ORIGIN`.
  See [Why a repo has no webhook](why-a-repo-has-no-webhook.md).
- **The App's own webhook.** The same applies if you turn it on.
