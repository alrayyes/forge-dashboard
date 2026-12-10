# What works differently on each forge

GitHub and Forgejo differ in the ways below, and only these change how you use
the dashboard. Each row says what you notice and what the dashboard does about
it. It isn't every difference between the two forges.

Upstream requests for the merge-conflict gap are linked under
[Merge conflicts](#merge-conflicts). When one ships, the workaround can go.

## On Forgejo

| What Forgejo lacks                                                       | What you notice                                                                                                                                                                                                                                                                 | What the dashboard does                                                                                                  |
| ------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| A merge-conflict status                                                  | On a pull request whose base has moved, a false `mergeable` flag reads "Checking for conflicts", then "Conflict not confirmed" after about 90 seconds. Otherwise it reads Blocked, or only the CI pill while CI is pending or failing. See [Merge conflicts](#merge-conflicts). | A refused merge or update that names a conflict confirms it.                                                             |
| A commit status webhook event                                            | A status from CI outside Actions shows up later than the rest of a pull request.                                                                                                                                                                                                | The dashboard polls it while CI is pending, failed or cancelled. See [Webhooks](webhooks.md).                            |
| An event for a milestone edit                                            | A milestone edit shows at the next poll.                                                                                                                                                                                                                                        | The next scheduled read.                                                                                                 |
| Events for review threads, repository changes and runs held for approval | Those changes show at the next poll.                                                                                                                                                                                                                                            | The next scheduled read. See [Webhooks](webhooks.md).                                                                    |
| Events for advisories and branch rules                                   | Those changes show at the next poll.                                                                                                                                                                                                                                            | The next scheduled read.                                                                                                 |
| Dependency alerts                                                        | Advisories come from the repo's lock files, matched against OSV, and only while `OSV_ADVISORIES` is on. Off, a Forgejo row reads unknown with the reason.                                                                                                                       | See [Main branches](main-branches.md#forgejo-advisories).                                                                |
| Dependabot commands                                                      | The `@dependabot` actions don't show.                                                                                                                                                                                                                                           | None. Dependabot doesn't run on Forgejo.                                                                                 |
| A status page                                                            | When Forgejo can't be reached, the banner has no status link and no incident line. A self-hosted instance has no status page.                                                                                                                                                   | None.                                                                                                                    |
| A rate limit                                                             | Forgejo reports no request budget. A limit can come from a proxy in front of the instance.                                                                                                                                                                                      | When a proxy refuses an action, the reset time is read from its `Retry-After` header. See [Rate limits](rate-limits.md). |
| GraphQL                                                                  | The CI poll makes one scoped refresh per repo, and Forgejo sends no ETag, so no read is conditional. A Forgejo account costs more requests.                                                                                                                                     | See [Rate limits](rate-limits.md).                                                                                       |
| A cheap change check                                                     | A Forgejo account is read in full at every refresh. So is a GitHub repo with no webhook.                                                                                                                                                                                        | None. See [Rate limits](rate-limits.md).                                                                                 |
| A branch-protection read without admin                                   | Checks land under "Not known if required" with a token that isn't an admin's.                                                                                                                                                                                                   | Use an admin token for the account.                                                                                      |
| Token revocation                                                         | On a linked Forgejo account, Disconnect deletes the dashboard's copy. The grant stays valid on the instance.                                                                                                                                                                    | Remove it there, under Settings, Applications, Authorized OAuth2 Applications.                                           |

## On GitHub

| What GitHub lacks                   | What you notice                                                                              | What the dashboard does                  |
| ----------------------------------- | -------------------------------------------------------------------------------------------- | ---------------------------------------- |
| A log you can read while a job runs | A running check has no Show output, only Watch on GitHub. A queued one reads Open on GitHub. | Watch it on GitHub, or wait for the end. |

## Merge conflicts

GitHub reports a conflict itself: its pull request carries a merge state that
says conflicting, so the dashboard shows it as soon as it reads the row.

Forgejo does not. Its pull request has one `mergeable` boolean, and it is false
for four different states: a conflict, a conflict check still running, a check
that failed, and a draft. The API returns no status beside it and no list of
conflicted files, though Forgejo stores both. A check also restarts for every
open pull request on each push to the base branch, which is why a false flag
reads "Checking for conflicts" for about 90 seconds before it reads "Conflict
not confirmed". That only happens on a pull request whose base has moved past
the merge base. With the base unmoved, a false flag reads Blocked, or only the
CI pill while CI is pending or failing. A new push restarts the 90 seconds.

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
