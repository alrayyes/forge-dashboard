# Set the GitHub App's permissions

Set these under **Permissions** on the App's settings page. Leave the rest at
**No access**. It needs no OAuth scope: its user token takes the App's
permissions.

[Creating it from Settings](create-a-github-app-from-settings.md) asks for all.

| Permission                                 | Level          | What the dashboard uses it for                                               |
| ------------------------------------------ | -------------- | ---------------------------------------------------------------------------- |
| Repository, Contents                       | Read and write | Commits, branches, releases, merging, deleting merged branches.              |
| Repository, Pull requests                  | Read and write | Listing, editing and closing, updating a branch, auto-merge, review threads. |
| Repository, Issues                         | Read and write | Listing, closing, commenting, labels, comment reactions.                     |
| Repository, Webhooks                       | Read and write | Adding the instant-update webhook to each repository.                        |
| Repository, Actions                        | Read and write | Runs, jobs, logs, running, rerunning, cancelling.                            |
| Repository, Workflows                      | Read and write | Optional. Updating a branch that changes `.github/workflows/` files.         |
| Repository, Checks                         | Read-only      | Check runs.                                                                  |
| Repository, Commit statuses                | Read-only      | Commit status.                                                               |
| Repository, Administration                 | Read-only      | Branch protection and required checks.                                       |
| Repository, Dependabot alerts              | Read-only      | Optional. Security alerts on the Branches page.                              |
| Repository, Secret scanning alerts         | Read-only      | Optional. Leaked secrets under **Needs you** on the Branches page.           |
| Repository, Repository security advisories | Read-only      | Optional. Vulnerability reports under **Needs you** on the Branches page.    |
| Repository, Code scanning alerts           | Read-only      | Optional. Code scanning findings, for the Security alerts.                   |
| Repository, Deployments                    | Read and write | Optional. **Deployed** line, deploy keys (read); write approves deployments. |
| Repository, Metadata                       | Read-only      | The repository list. GitHub adds it for you.                                 |
| Organization, Self-hosted runners          | Read-only      | Optional. Tells a waiting run's row when no runner is online.                |
| Organization, Members                      | Read-only      | Optional. New collaborators under **Needs you**.                             |
| Organization, Administration               | Read-only      | Optional. Actions use left.                                                  |
| Organization, Organization plan            | Read-only      | Optional. Its included amount.                                               |
| Organization, Personal access tokens       | Read-only      | Optional. Expiring access tokens.                                            |
| Account, Plan                              | Read-only      | Optional. [Your own](actions-allowance.md#permissions) Actions use left.     |

Write allows deployments.

For Webhooks, use **Repository permissions**, not the organization one.

Organizations only use organization permissions.

## After you change a permission

On an installed App, GitHub holds the change until the owner accepts it on the
installation's page. Until then the old permissions apply, and a refused
action says "Resource not accessible by integration".

The Branches page lists unaccepted permissions, optional
ones too. **Not now** hides it until that changes.

For a saved App, the GitHub card in **Settings, Connections**
lists what the App lacks and each level, under **Required: N
missing** or **Optional: N not turned on**. Everything else works without the
optional ones. An installation that hasn't accepted a permission gets the same
lists under its account's name. Accept it on that installation's page.

## Not Found on a repository

GitHub answers Not Found, not Forbidden, when an installation lacks a permission
for a private repository. The message names the account and each missing
permission, for example "the acme installation is missing Contents: needs write
access, has no access". Add the permission, then accept it on that
installation's page. When the permissions couldn't be read, the message says
only that one "may be missing".

"GitHub won't let this app update a branch that changes workflow files" means
the App lacks the Workflows permission. Add it, or update the branch by hand.
