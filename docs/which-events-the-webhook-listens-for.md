# Which events the webhook listens for

The dashboard subscribes its hook to every event below and restores it
if one goes missing. A missing event slows part of the board.

| What changes                                      | GitHub events                                      | Forgejo events                                     |
| ------------------------------------------------- | -------------------------------------------------- | -------------------------------------------------- |
| A pull request opens, closes or changes labels    | Pull requests                                      | Pull Request                                       |
| A pull request joins or leaves a merge queue      | Pull requests                                      | not tracked                                        |
| An issue opens or closes                          | Issues                                             | Issue                                              |
| A milestone changes                               | Milestones                                         | none: waits for the next poll                      |
| A sub-issue or blocker is added or removed        | Sub-issues, Issue dependencies                     | none                                               |
| A comment on an issue or pull request             | Issue comments                                     | Issue Comment, Pull Request Comment                |
| A review, or a comment on a diff                  | Pull request reviews, Pull request review comments | Pull Request Review Approved, Rejected and Comment |
| A review thread resolved or reopened              | Pull request review threads                        | not tracked                                        |
| **CI status**: Actions, another check or a status | Statuses, Check runs                               | none: see below                                    |
| A repo gains or loses a star                      | Stars                                              | none: waits for the next read                      |
| A repo is forked                                  | Forks                                              | Fork                                               |
| A commit lands on a branch                        | Pushes                                             | Push                                               |
| A branch is deleted                               | Pushes                                             | Delete                                             |
| A release is published, edited or removed         | Releases                                           | Release                                            |
| A repo is renamed, archived or deleted            | Repositories                                       | not tracked                                        |
| A dependency advisory opens or closes             | Dependabot alerts                                  | not tracked                                        |
| A leaked secret alert opens or closes             | Secret scanning alerts                             | not tracked                                        |
| A code scanning alert changes                     | Code scanning alerts                               | not tracked                                        |
| A vulnerability report arrives or is published    | Repository security advisories                     | not tracked                                        |
| Access changes                                    | Deployments, Members, Repositories                 | none: read hourly                                  |
| Package pills                                     | Packages                                           | Package                                            |
| A deployment finishes                             | Deployment statuses                                | not tracked                                        |
| A branch rule changes                             | Branch protection rules, Repository rulesets       | not tracked                                        |
| A workflow run is held for approval               | Workflow runs                                      | not tracked                                        |
| A run finishes, including a rerun                 | covered above                                      | Action Run Failure, Action Run Success             |

## CI is two events on GitHub

**Statuses** is the older API most third-party CI posts to. **Check runs** cover
GitHub Actions and any App-based check. Without
one, a pull request whose checks come from the other won't update its CI colour
until the next poll. Everything else still updates live.

A held workflow run creates no check run, hence **Workflow runs**. Check suites
and workflow jobs are left out: check runs report the same.

## CI on Forgejo

Forgejo sends no commit status event. A status from CI outside Actions reaches
the dashboard through the CI poll while the pull request's CI is pending,
failed or cancelled, and otherwise at the next refresh. Forgejo's own Actions
runs send **Action Run Failure** and **Action Run Success**, but only on the
final state, so a pill can show the old result until then.

Forgejo sends nothing for a star either, so a row's star count changes when the
repository is next read. A star or a fork updates the
[count on a public repo's row](read-the-branches-page.md#what-a-row-shows).

Forgejo also has no event for a milestone edit, a dependency advisory or a
branch rule. Those show at the next poll.
