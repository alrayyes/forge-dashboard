# Expiring access tokens under Needs you

A fine-grained personal access token that an organization has approved, and that
expires within 7 days, adds a line to the
[Needs you page](open-what-needs-you.md). It names the token, its owner, the
organization and the date. **Open** goes to the organization's token list on
GitHub. The dashboard never reads the token itself.

These lines come last, the soonest first. A token running out warns rather than
alarms: with nothing broken, the bell and the page stay amber. Each line's **…**
menu hides it, for good or for 7 days.

## When a line goes

Renew or remove the token and its line goes. The dashboard keeps what it read
for 6 hours, so allow that long. A token that has expired says so for up to 7
days, unless you renew it, remove it or hide the line.

GitHub may stop listing a token once it expires. The dashboard remembers the
ones it has seen, so the line still shows. A token it never saw before it
expired shows only while GitHub still lists it. A renewal is recognised by a
token of the same owner and name with a later date.

## What it needs

The GitHub App needs the organization permission **Personal access tokens**,
read-only, and the organization has to accept it. It's optional: without it
nothing is shown, and Settings lists the permission as optional. **Personal
access token requests** isn't needed. See
[Set the GitHub App's permissions](set-the-github-app-permissions.md).

GitHub only lists tokens the organization approved. Classic tokens, tokens with
no expiry date and tokens for personal accounts aren't covered. Forgejo isn't
either.

The list is for a signed-in browser only: API tokens and AI clients can't read
it, because a token's name is its owner's free text.

## Notification

Turn on **An organization's access token is about to expire** under
[notifications](turn-on-notifications.md) to be told once per token, 7 days
before. The notice names only the organization.
