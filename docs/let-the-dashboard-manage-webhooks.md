# Let the dashboard manage webhooks

The dashboard writes its own webhooks, so it needs more than read access.
Without the right permission, a repo stays on polling and its row in Settings,
Repositories names the missing one.

## What each connection needs

- **GitHub App:** **Repository permissions, Webhooks** set to **Read and write**.
  The organization-level Webhooks permission doesn't count. Listing hooks only
  needs read access, so an App with read-only Webhooks lists fine and the create
  is refused with a message naming the permission. After you change an installed
  App's permissions, accept the change on the installation's page, or GitHub
  keeps the old ones.
- **Forgejo:** a linked account that is an admin on the repo.

## Forgejo specifics

- The dashboard reads your admin rights from the `permissions` Forgejo sends
  with each repo. If that's missing, which is rare, the reason says Forgejo
  didn't report your access.
- With only a Forgejo username, the dashboard lists your public repos as an
  anonymous caller, so it sees no admin rights on any of them. Link your
  account under Settings, Connections. A row that still says it needs admin
  access then means the account isn't an admin there.

## When a repo is skipped

On GitHub, a repo is skipped with the missing permission named only when GitHub
refuses the listing outright ("Resource not accessible by integration", or the
repo isn't in the installation). A server error, a rate limit or a bad
credential says nothing about the permission, so the repo is left as it was.

When the permission is right, you don't press anything. The dashboard creates the
hook on the next refresh. If it doesn't, see
[Why a repo has no webhook](why-a-repo-has-no-webhook.md).
