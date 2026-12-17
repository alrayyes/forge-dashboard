# Fix advisories that can't be read

A GitHub row shows a grey dash instead of a count when GitHub wouldn't give the
repo's Dependabot alerts. It answers 403 or 404 when the credential can't read
them, or alerts are off for the repo. The dashboard reports that as unknown,
never as zero.

## Give the credential the permission

Pick the one that matches how you connected:

- **A fine-grained token:** set the repository permission **Dependabot alerts**
  to **Read-only**.
- **A classic token:** the `repo` scope is enough. So is `security_events`
  alone. `public_repo` is enough when every tracked repo is public.
- **A GitHub App:** set **Dependabot alerts** to **Read-only** in its
  permissions. See [Set the GitHub App permissions](set-the-github-app-permissions.md).

On an App that's already installed, GitHub holds a new permission until the
owner accepts it. Open the installation's page and accept the request, or the
App keeps its old permissions.

Also check that Dependabot alerts are switched on for the repo itself.

## Wait for the answer to change

Answers are kept for 15 minutes. **Refresh now** reads them again, and so does
the refresh a `dependabot_alert` delivery starts for its repo. See [Which events
the webhook listens for](which-events-the-webhook-listens-for.md).

An App takes longer. A permission you accepted counts only once the dashboard
holds a new installation token, which GitHub issues for up to an hour. A refusal
read with the old token is remembered too. Allow up to an hour and a quarter. To
skip the wait, save the Settings page or restart the dashboard, since either
starts with a new token and no remembered answers.

A failed read, or the first refusal, is tried again after five minutes. The same
refusal again waits the full fifteen.

## It might not be the permission

A rate limit or a GitHub error shows as unknown too. The notice on the page names
the cause when every unknown GitHub row shares one. The API says which in
`reason`: `refused`, `switched_off`, `throttled`, `failed` or `too_many`.

For a Forgejo row, see [Check advisories on
Forgejo](check-advisories-on-forgejo.md) instead.

GitHub's own reference is [List Dependabot alerts for a
repository](https://docs.github.com/en/rest/dependabot/alerts#list-dependabot-alerts-for-a-repository).
