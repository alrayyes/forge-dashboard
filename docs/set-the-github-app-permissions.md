# Set the GitHub App's permissions

Set these under **Permissions** on the App's settings page. Everything not
listed stays at **No access**. The App needs no OAuth scope: its user token
takes its permissions from the App.

| Permission                                 | Level          | What the dashboard uses it for                                               |
| ------------------------------------------ | -------------- | ---------------------------------------------------------------------------- |
| Repository, Contents                       | Read and write | Commits, branches, releases, merging, deleting merged branches.              |
| Repository, Pull requests                  | Read and write | Listing, editing and closing, updating a branch, auto-merge, review threads. |
| Repository, Issues                         | Read and write | Listing, closing, commenting, labels, comment reactions.                     |
| Repository, Webhooks                       | Read and write | Adding the instant-update webhook to each repository.                        |
| Repository, Actions                        | Read and write | Runs, jobs, logs, rerunning and cancelling.                                  |
| Repository, Workflows                      | Read and write | Optional. Updating a branch that changes `.github/workflows/` files.         |
| Repository, Checks                         | Read-only      | Check runs.                                                                  |
| Repository, Commit statuses                | Read-only      | Commit status.                                                               |
| Repository, Administration                 | Read-only      | Branch protection and required checks.                                       |
| Repository, Dependabot alerts              | Read-only      | Optional. Security alerts on the Branches page.                              |
| Repository, Secret scanning alerts         | Read-only      | Optional. Leaked secrets under **Needs you** on the Branches page.           |
| Repository, Repository security advisories | Read-only      | Optional. Vulnerability reports under **Needs you** on the Branches page.    |
| Repository, Code scanning alerts           | Read-only      | Optional. Code scanning findings, for the Security alerts.                   |
| Repository, Deployments                    | Read and write | Optional. **Deployed** line, deploy keys (read); approves deployments.       |
| Repository, Metadata                       | Read-only      | The repository list. GitHub adds it for you.                                 |
| Organization, Self-hosted runners          | Read-only      | Optional. Tells a waiting run's row when no runner is online.                |
| Organization, Members                      | Read-only      | Optional. New collaborators under **Needs you**.                             |

With write, it can also create deployments.

Use the **Repository permissions** list for Webhooks. GitHub also has an
organization Webhooks permission, and that is not the one.

The two organization permissions matter only for repositories an organization
owns.

## After you change a permission

On an installed App, GitHub holds the change until the owner accepts it on the
installation's page. Until then the App has the old permissions, and a refused
action says "Resource not accessible by integration".

The Branches page lists what accounts haven't accepted, optional
ones too. **Not now** hides it until that changes.

For an App saved in the board, the GitHub card in **Settings, Connections**
lists each permission the App or an installation lacks, for example "Pull
requests: needs write access, has read access". Accept a change on that
installation's page. An organization that hasn't still lacks it, even when the
App's list is complete. Optional ones are listed apart, with links to the App's
permissions and each installation's settings.

## Not Found on a repository

GitHub answers Not Found, not Forbidden, when an installation lacks a permission
for a private repository. The message names the account and each missing
permission, for example "the acme installation is missing Contents: needs write
access, has no access". Add the permission, then accept it on that
installation's page. When the permissions couldn't be read, the message says
only that one "may be missing".

"GitHub won't let this app update a branch that changes workflow files" means
the App lacks the Workflows permission. Add it, or update the branch by hand.
