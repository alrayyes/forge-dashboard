# What a forge can't do

Most things work the same on GitHub and Forgejo. This page lists only where
they don't: what a forge doesn't offer, and what the dashboard does about it.
A forge not named in a row has the feature.

Where an upstream request is open, the row links it. When one ships, the
workaround in that row can go.

## Forgejo

| Missing on Forgejo                     | What you see                                                                                                    | Instead                                                                                       |
| -------------------------------------- | --------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| A merge-conflict status                | "Conflict not confirmed" after about 90 seconds of a false `mergeable` flag. See [conflicts](#merge-conflicts). | A refused merge or update that names a conflict confirms it.                                  |
| Auto-merge held by the forge           | An armed pull request merges at the next refresh, not the moment checks pass.                                   | The dashboard holds and merges it. See [How merge is held back](how-merge-is-held-back.md).   |
| A commit status webhook event          | A status from CI outside Actions shows up later than the rest of a pull request.                                | The dashboard polls it while CI is pending, failed or cancelled. See [Webhooks](webhooks.md). |
| An event for a milestone edit          | A milestone edit shows at the next poll.                                                                        | The next scheduled read.                                                                      |
| Events for advisories and branch rules | Those changes show at the next poll.                                                                            | The next scheduled read.                                                                      |
| Dependency alerts                      | Advisories come from the repo's lock files, matched against OSV, and only if you switch that on.                | See [Branches](main-branches.md#when-advisories-cant-be-read).                                |
| Dependabot commands                    | The `@dependabot` actions don't show.                                                                           | None. Dependabot doesn't run on Forgejo.                                                      |
| A rate limit or a status page          | The rate-limit notices and the status link are absent.                                                          | None needed by default.                                                                       |
| GraphQL                                | A Forgejo account is read in full at every start, through one scoped refresh per repo.                          | See [Rate limits](rate-limits.md).                                                            |
| A branch-protection read without admin | Checks land under "Not known if required" with a token that isn't an admin's.                                   | Use an admin token for the account.                                                           |
| Token revocation                       | Disconnect deletes the dashboard's copy and the grant stays valid at the instance.                              | Remove it under Settings, Applications, Authorized OAuth2 Applications on the instance.       |
| A base ref on each check               | For a minute after a base moves, the checks read as pending.                                                    | The statuses stand after that window.                                                         |

## GitHub

| Missing on GitHub                   | What you see                                             | Instead                                 |
| ----------------------------------- | -------------------------------------------------------- | --------------------------------------- |
| A log you can read while a job runs | A running check has no Show output, only Open on GitHub. | Open it on GitHub, or wait for the end. |

## Merge conflicts

GitHub reports a conflict itself: its pull request carries a merge state that
says conflicting, so the dashboard shows it as soon as it reads the row.

Forgejo does not. Its pull request has one `mergeable` boolean, and it is false
for four different states: a conflict, a conflict check still running, a check
that failed, and a draft. The API returns no status beside it and no list of
conflicted files, though Forgejo stores both. A check also restarts for every
open pull request on each push to the base branch, which is why a false flag
reads "Checking for conflicts" for about 90 seconds before it reads "Conflict
not confirmed".

What settles a Forgejo conflict is only this:

- A merge or update that Forgejo refused with a 409 naming a conflict. The row
  then says "Merge conflict" at once and lists the files git named.
- Running git against both branches, which the server does not do. It would
  need a clone of every repository.

Reading the flag alone never settles it. A draft is the one other state the API
tells apart, through its `draft` field.

Forgejo has open requests for the missing facts: `conflicted_files` on the pull
request
([Forgejo issue 10796](https://codeberg.org/forgejo/forgejo/issues/10796)) and
a webhook event when a mergeability check finishes
([Forgejo issue 15128](https://codeberg.org/forgejo/forgejo/issues/15128)).
Gitea's equivalent is
[Gitea issue 40543](https://github.com/go-gitea/gitea/issues/40543). When
either lands, the window and the "not confirmed" state can go.
