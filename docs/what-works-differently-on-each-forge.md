# What works differently on each forge

GitHub and Forgejo differ in the ways below, and only these change how you use
the dashboard. It isn't every difference between the two.

## Changes that show late on Forgejo

Forgejo sends no event for these, so they show at the next scheduled read:

- A milestone edit. The Milestones page reads a Forgejo repository again when
  you open it and its list is over a minute and a half old, so a closed
  milestone leaves the open list on that visit.
- Review threads, repository changes and runs held for approval.
- A blocker added to an issue or removed from it.
- Advisories and branch rules.

A status from CI outside Actions has no event either. The dashboard polls it
while CI is pending, failed or cancelled. See [Which events the webhook listens
for](which-events-the-webhook-listens-for.md).

## Deleted issues and pull requests

Delete or transfer a closed issue on GitHub and it leaves the Insights page and
the closed lists. Forgejo sends no event for a deleted issue or pull request,
and the dashboard only reads what changed since its last read. A closed one you
delete there stays listed until 90 days after it closed, or until the server
restarts.

## Features Forgejo lacks

| Forgejo has no                         | What you notice                                                                         | What to do                                                                                                                            |
| -------------------------------------- | --------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| Merge-conflict status                  | "Conflict not confirmed" on some rows.                                                  | See [When a Forgejo conflict isn't confirmed](when-a-forgejo-conflict-isnt-confirmed.md).                                             |
| Dependency alerts                      | Advisories come from lock files matched against OSV, only while `OSV_ADVISORIES` is on. | See [Check advisories on Forgejo](check-advisories-on-forgejo.md).                                                                    |
| First-contribution or bot flag         | Outside rows never say "First-time contributor".                                        | Set your bots' account names in Settings, so their rows aren't marked.                                                                |
| Dependabot                             | The `@dependabot` actions don't show.                                                   | Nothing. Dependabot doesn't run on Forgejo.                                                                                           |
| Status page                            | The unreachable banner has no status link and no incident line.                         | Nothing. A self-hosted instance has none.                                                                                             |
| Rate limit                             | No request budget is reported. A proxy in front can still refuse.                       | The reset time is read from the proxy's `Retry-After`. See [Why a forge limits your requests](why-the-forge-limits-your-requests.md). |
| GraphQL, ETags or a cheap change check | A Forgejo account is read in full at every refresh and costs more requests.             | See [Why a forge limits your requests](why-the-forge-limits-your-requests.md).                                                        |
| Branch-protection read without admin   | No check carries the Required tag unless your account is an admin.                      | Link an account that is an admin.                                                                                                     |
| Token revocation                       | Disconnect deletes the dashboard's copy. The grant stays valid on the instance.         | Remove it there, under Settings, Applications, Authorized OAuth2 Applications.                                                        |

## On GitHub

GitHub has no log you can read while a job runs. A running check has no **Show
output**, only **Watch on GitHub**, and a queued one reads **Open on GitHub**.
Watch it there, or wait for the end.

GitHub notifications aren't shown. See [Mentions and review requests under Needs
you](mentions-and-review-requests-under-needs-you.md).
