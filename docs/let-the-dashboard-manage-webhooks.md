# Let the dashboard manage webhooks

The dashboard writes its own webhooks, so its token needs more than read access.
Without the right scope, a repo stays on polling and its row in Settings,
Repositories names the missing one.

## What each connection needs

- **GitHub token (fine-grained):** the **Webhooks** permission set to **Read and
  write**.
- **GitHub App:** **Repository permissions, Webhooks** set to **Read and write**.
  The organization-level Webhooks permission doesn't count. Listing hooks only
  needs read access, so an App with read-only Webhooks lists fine and the create
  is refused with a message naming the permission. After you change an installed
  App's permissions, accept the change on the installation's page, or GitHub
  keeps the old ones.
- **Forgejo:** the `write:repository` scope, and admin on the repo. Forgejo has
  no read-only webhook scope, so the check needs the same one.

Settings' own field hints show the exact scope for each forge.

## Fine-grained tokens and repo lists

A fine-grained token also limits which repos it can see, either "All
repositories" or an explicit list. A repo outside that list fails with
"Resource not accessible by personal access token" even when every permission
is right. It's easy to hit for a repo created after the token. Add the repo to
the token's list.

## Forgejo specifics

- The dashboard reads your admin rights from the `permissions` Forgejo sends
  with each repo. If that's missing, which is rare, the reason says Forgejo
  didn't report your access.
- With no Forgejo token saved, the dashboard lists your public repos by
  username as an anonymous caller, so it sees no admin rights on any of them.
  Those rows say a saved token is needed. Once a token is saved, a row that
  still says it needs admin access means the account isn't an admin there, or
  the token lacks admin scope.

## When a repo is skipped

On GitHub, a repo is skipped with the missing permission named only when GitHub
refuses the listing outright ("Resource not accessible by integration", or the
repo isn't in the installation). A server error, a rate limit or a bad
credential says nothing about the permission, so the repo is left as it was.

When the token is right, you don't press anything. The dashboard creates the
hook on the next refresh. If it doesn't, see
[Why a repo has no webhook](why-a-repo-has-no-webhook.md).
