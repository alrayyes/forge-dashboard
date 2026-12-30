# Rate limit measurements

Notes for contributors: the table that keeps every REST read in step with the
code, and the measurements behind the figures in
[How the dashboard spends a forge request budget](design/forge-request-budget.md).
Help does not ship this page. It names no real account or repository, so it
can stay in a public repo.

## Calls by source file

Each row below is one source file with its number of REST `GET` call sites. A
test reads this table and fails when a file's count differs from the source, so
a new read can't skip the question of whether it can be conditional.

| File | Calls | Reads | Conditional |

| `internal/github/branch_rules.go`           | 1   | The rules that apply to a branch (rulesets), one request per page of 100, for the up-to-date rule, the required checks and the linear history check                                                                                                                                                                                                                                            | Yes                                          |
| ------------------------------------------- | --- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------- |
| `internal/github/app_identity.go`           | 1   | The app itself (`GET /app`), signed with its private key, once per save of a GitHub App entered by hand, and for the server's own App on a status read, at most once an hour after a success and once a minute after a failure                                                                                                                                                                 | Yes, cached per App; a save is a user action |
| `internal/github/approve_run.go`            | 2   | The run, and the pull request when one is named, before a run is approved, so only the commit a person looked at is approved                                                                                                                                                                                                                                                                   | Yes                                          |
| `internal/github/cancel_run.go`             | 3   | The queued and the running workflow runs of a commit, then the jobs of each, only while a check is running, and the completed runs, only when a finished job names a run not yet known                                                                                                                                                                                                         | Yes                                          |
| `internal/github/client.go`                 | 16  | Hooks, repository, pull requests, files, issues, commits, check runs, statuses, runs, branch protection and rules, jobs, and installation repository lists                                                                                                                                                                                                                                     | Yes, all but the job log download            |
| `internal/github/commit_statuses.go`        | 1   | The commit statuses of a commit, for the checks list                                                                                                                                                                                                                                                                                                                                           | Yes                                          |
| `internal/github/dependabot_ack.go`         | 2   | Comments and comment reactions                                                                                                                                                                                                                                                                                                                                                                 | Yes                                          |
| `internal/github/job_log.go`                | 2   | One job's log, then its download                                                                                                                                                                                                                                                                                                                                                               | No, a log is never cached                    |
| `internal/github/failed_run_jobs.go`        | 1   | The jobs of a failed run, 100 a page and 20 pages at most, when a client asks which failed                                                                                                                                                                                                                                                                                                     | Yes                                          |
| `internal/github/run_checks.go`             | 1   | Every job of one scheduled or deployment run, 100 a page and 20 pages at most, when a client opens it, then one log for each of the first few failed jobs. A finished run is kept for ten minutes                                                                                                                                                                                              | Yes                                          |
| `internal/github/pull_request_body.go`      | 1   | One pull request                                                                                                                                                                                                                                                                                                                                                                               | Yes                                          |
| `internal/github/pull_request_retarget.go`  | 1   | One pull request, for the branch it targets                                                                                                                                                                                                                                                                                                                                                    | Yes                                          |
| `internal/github/required_checks.go`        | 2   | Check runs and statuses, for its required checks, each list read 10 pages of 100 at most: past that the answer is unknown, GitHub's rollup stands and the commit is read again next time. Without admin rights on the repository it also reads the branch, built by hand and so not counted here. The same branch read runs before a merged branch is deleted                                  | Yes                                          |
| `internal/github/stack_member.go`           | 1   | One pull request. Its checks are read through the shared checks read in `client.go`, which the job skips when the pull request is merged, closed, conflicting or has auto-merge on, or the board already says its checks run                                                                                                                                                                   | Yes                                          |
| `internal/github/releases.go`               | 1   | A repository's releases, to fill the releases list and again every six hours, with deliveries in between                                                                                                                                                                                                                                                                                       | Yes                                          |
| `internal/github/workflow_dispatch.go`      | 1   | The workflow directory and each new or changed workflow file, when a client lists what can be run or the scheduled workflows are collected                                                                                                                                                                                                                                                     | Yes                                          |
| `internal/github/workflow_schedules.go`     | 2   | Where a repository has a scheduled workflow: the state of each workflow and its newest scheduled run, on every collection pass, and its newest run by hand where its row offers one                                                                                                                                                                                                            | Yes                                          |
| `internal/github/rerun.go`                  | 2   | One pull request, commits, check runs, one job                                                                                                                                                                                                                                                                                                                                                 | Yes                                          |
| `internal/github/up_to_date_rule.go`        | 1   | A base branch's required status checks and the rules that apply to it (rulesets), for the up-to-date rule, once per branch while a pull request is behind                                                                                                                                                                                                                                      | Yes                                          |
| `internal/github/workflow_name.go`          | 1   | One workflow's name, for a checks list holding a run whose name is its title, once per workflow while the client lives                                                                                                                                                                                                                                                                         | Yes                                          |
| `internal/github/waiting_review.go`         | 2   | A run's pending deployments, to tell a waiting review from a wait timer, only while a job or check suite of the commit waits, kept a while, plus, for a notification, one lookup each of the run's head and its pull request when the delivery names neither                                                                                                                                   | Yes                                          |
| `internal/forgejo/advisories.go`            | 3   | The repository's file tree, one call per 1000 files up to five, a slashed default branch's commit, and each lock file (at most 20)                                                                                                                                                                                                                                                             | No, Forgejo sends no ETag                    |
| `internal/forgejo/advisory_list.go`         | 1   | The repository, for its default branch, when a kept list has aged out or a refresh is asked for                                                                                                                                                                                                                                                                                                | No, Forgejo sends no ETag                    |
| `internal/forgejo/cancel_run.go`            | 1   | The Actions runs of a commit, for the row, the pipeline dialog and a rerun                                                                                                                                                                                                                                                                                                                     | No, Forgejo sends no ETag                    |
| `internal/forgejo/client.go`                | 15  | Hooks, repositories, pull requests, issues, labels, reviews, statuses, Actions runs and jobs, protection                                                                                                                                                                                                                                                                                       | No, Forgejo sends no ETag                    |
| `internal/forgejo/closed_issues.go`         | 1   | One page of closed issues, or of closed pull requests, per repository, from a time on: the whole window on the first read, then only what changed. The read follows every page                                                                                                                                                                                                                 | No, Forgejo sends no ETag                    |
| `internal/forgejo/issue_details.go`         | 2   | One issue and its timeline: a request per 50 events and an empty page to end on, the first 10 pages of 50 events at most. The thread reads share `pull_request_details.go`                                                                                                                                                                                                                     | No, Forgejo sends no ETag                    |
| `internal/forgejo/time_spent.go`            | 1   | The tracked times of an issue with logged time, when its pop-up is read: a request per page, 10 at most                                                                                                                                                                                                                                                                                        | No, Forgejo sends no ETag                    |
| `internal/forgejo/issue_dependencies.go`    | 1   | An open issue's dependencies, for the blocked-by chip and the dialog: an issue with none once per change of its update time, one with any at every refresh, a request per page and an empty page to end on. At most 50 new or changed issues a repository per listing                                                                                                                          | No, Forgejo sends no ETag                    |
| `internal/forgejo/job_log.go`               | 1   | One job's log                                                                                                                                                                                                                                                                                                                                                                                  | No, Forgejo sends no ETag                    |
| `internal/forgejo/job_times.go`             | 1   | One job, for its attempt and when its steps started and stopped (see below)                                                                                                                                                                                                                                                                                                                    | No, Forgejo sends no ETag                    |
| `internal/forgejo/merge_nothing.go`         | 3   | After a merge answers 500: the pull request, its changed files and the trees of its base and head, paged                                                                                                                                                                                                                                                                                       | No, Forgejo sends no ETag                    |
| `internal/forgejo/last_comment.go`          | 1   | The newest comment of an issue or pull request, for the wait chip: one read per item, at most 10 a refresh per repository, pull requests and issues together, again only when the item's update time or comment count changes (a second read only if comments arrived since the count). Drafts and pull requests with line comments are skipped                                                | No, Forgejo sends no ETag                    |
| `internal/forgejo/main_branch.go`           | 3   | Repository, Actions runs, one commit                                                                                                                                                                                                                                                                                                                                                           | No, Forgejo sends no ETag                    |
| `internal/forgejo/milestone_issues.go`      | 3   | The milestone, a page of its issues, and a one-item read for the state count the page does not give                                                                                                                                                                                                                                                                                            | No, Forgejo sends no ETag                    |
| `internal/forgejo/outgoing_references.go`   | 1   | One issue or pull request for each item the text of a thread names, at most 20                                                                                                                                                                                                                                                                                                                 | No, Forgejo sends no ETag                    |
| `internal/forgejo/pull_request_body.go`     | 1   | One pull request                                                                                                                                                                                                                                                                                                                                                                               | No, Forgejo sends no ETag                    |
| `internal/forgejo/pull_request_details.go`  | 4   | Pull request, comments, reactions                                                                                                                                                                                                                                                                                                                                                              | No, Forgejo sends no ETag                    |
| `internal/forgejo/pull_request_retarget.go` | 1   | One pull request, for the branch it targets                                                                                                                                                                                                                                                                                                                                                    | No, Forgejo sends no ETag                    |
| `internal/forgejo/push_mirror.go`           | 1   | A repository's push mirrors, for the Needs you card: one read per followed repository when a list is asked for and none is kept (a list is kept three minutes, a refusal an hour), and about nine reads for each Sync now click (one before, then up to eight while the sync is awaited), which ask past what is kept                                                                          | No, Forgejo sends no ETag                    |
| `internal/forgejo/release_details.go`       | 1   | One release, for the release dialog                                                                                                                                                                                                                                                                                                                                                            | No, Forgejo sends no ETag                    |
| `internal/forgejo/releases.go`              | 1   | A repository's releases, to fill the releases list and a Branches row's latest release: once, then deliveries keep it, and again after each full catch-up                                                                                                                                                                                                                                      | No, Forgejo sends no ETag                    |
| `internal/forgejo/milestones.go`            | 1   | A repository's milestones, to fill the milestones list: once, again within a minute or two of an issue event, and hourly. Each milestone with a changed count also reads its issues to leave pull requests out                                                                                                                                                                                 | No, Forgejo sends no ETag                    |
| `internal/forgejo/notification.go`          | 2   | Unread notification threads, then the account, three issue searches and each matching thread's timeline and review comments, only when a client asks for a list and none is kept (a minute, a refusal five). A timeline is read a page of 50 at a time until an empty one, 20 pages at most, and again only when its thread changes. Reviews are read from the last page back, 3 pages at most | No, Forgejo sends no ETag                    |
| `internal/forgejo/repo_access.go`           | 3   | A repository's visibility, deploy keys and collaborators, for Needs you and its notices: three reads, and more for a long list, per Forgejo repository about once an hour, from the refresh and the notification watch. A refusal draws nothing                                                                                                                                                | No, Forgejo sends no ETag                    |
| `internal/forgejo/rerun.go`                 | 1   | One pull request                                                                                                                                                                                                                                                                                                                                                                               | No, Forgejo sends no ETag                    |
| `internal/forgejo/workflow_dispatch.go`     | 1   | A workflow directory (up to three are tried) and each new or changed workflow file, when a client lists what can be run or the scheduled workflows are collected                                                                                                                                                                                                                               | No, Forgejo sends no ETag                    |
| `internal/forgejo/workflow_schedules.go`    | 1   | Up to three pages of each scheduled workflow's runs on every collection pass, to find the newest one a schedule started, and again for the newest run by hand where its row offers one                                                                                                                                                                                                         | No, Forgejo sends no ETag                    |
| `internal/forgejo/runners.go`               | 2   | A repository's Actions runners, one request per page, at most every minute per repo while a signed-in page is open. When none is online, the owner (one request) and, for an organization, its runners (one request per page) are read as well                                                                                                                                                 | No, Forgejo sends no ETag                    |
| `internal/forgejo/scheduled_merge.go`       | 1   | Issue timeline                                                                                                                                                                                                                                                                                                                                                                                 | No, Forgejo sends no ETag                    |
| `internal/forgejo/settled_stop.go`          | 1   | A default-branch run listed as running whose jobs have all finished, for when it stopped (see below)                                                                                                                                                                                                                                                                                           | No, Forgejo sends no ETag                    |
| `internal/forgejo/stack_member.go`          | 1   | One pull request. The checks read is the one a refresh makes, and whether auto-merge is on is `scheduled_merge.go`'s timeline read, made only when the board doesn't know                                                                                                                                                                                                                      | No, Forgejo sends no ETag                    |
| `internal/forgejo/up_to_date_rule.go`       | 1   | The repository's branch protections, for the up-to-date rule, once per branch while a pull request is behind                                                                                                                                                                                                                                                                                   | No, Forgejo sends no ETag                    |
| `internal/forgejo/pending_checks.go`        | 1   | The repository's branch protections, for the required checks nothing has reported, once per branch every five minutes, only for a pull request whose statuses all passed                                                                                                                                                                                                                       | No, Forgejo sends no ETag                    |

GitHub's runners read is built by hand, because the SDK's runner type lacks the
ephemeral flag, so the count above does not see it. It costs one request per
page of a repository's runners, and it goes through the same conditional
transport as the other GitHub reads, so an unchanged list costs no quota. When
none of the repository's runners is online, it also reads the owner's type once,
and for an organization the organization's runners, one request per page. Runner
status has no webhook, so every runner read happens on a miss: at most once a
minute per repository while a signed-in page is open and visible, and
once an hour for a repository where the forge refused the read.

## Baseline: what each kind of refresh costs today

This is the reference to compare a change against: what each kind of request
cost before the dashboard was made cheaper. Read it as a fixture baseline rather
than as a 30 or more repo account. No account of that size was available, so the
numbers come from a small test account. That account is not only the fixture,
though: the dashboard tracked a few dozen repositories for it, with open pull
requests in only a few of them.

Measured on 2026-10-21 against GitHub with a personal access token, on a
freshly started server (version 0.254.0) with an empty database and default
settings (`REFRESH_INTERVAL` 20 minutes, `CI_POLL_INTERVAL` 1 minute). The
readings are `GET /api/v1/stats/forge-api` snapshots, taken in order, about
three minutes apart from first to last. Each row is the difference between the
two snapshots around it, summed over every repo.

| Kind             | What was done                                | REST | GraphQL requests | GraphQL cost | Not modified |
| ---------------- | -------------------------------------------- | ---: | ---------------: | -----------: | -----------: |
| `full`           | First refresh after the server started       |   28 |                5 |          606 |            0 |
| `full`           | Forced refresh (Refresh now), straight after |    0 |                5 |          606 |            0 |
| `scoped_webhook` | One signed `pull_request` delivery           |    0 |                4 |            0 |            0 |
| `details`        | Opening one pull request and its checks      |    5 |                1 |            0 |            0 |
| `ci_poll`        | All polls over the run (about 3 min)         |    2 |                8 |            0 |            4 |

How to read the table:

- The 28 REST requests of the first refresh are one on each of most repos and 6
  on the fixture repo. The forced refresh that followed made none, so they are
  a cost of the first refresh after a start, not of every refresh. The
  counters don't say what each request read.
- A full refresh on GitHub is the same 5 GraphQL requests and 606 points each
  time at that size. The 606 points were charged by 3 of the 5 requests (202
  each); the other two reported none.
- `ci_poll` is a total, not a per-poll figure. The pending check on the
  fixture repo was polled on the one-minute interval for the whole run, and
  the counters don't separate one poll from the next.
- `scoped_webhook` and `ci_poll` recorded a GraphQL cost of 0 although they
  made GraphQL requests. The cost column counts only what the reply reported
  as `rateLimit.cost`.

### Not measured

| Kind               | Why                                                                                                                                                                                                                                                             |
| ------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `auto_merge_poll`  | Needs a pull request with auto-merge armed, which would change a real repo.                                                                                                                                                                                     |
| `hook_maintenance` | Adding and upgrading webhooks writes to the repos' settings, so it was not run on purpose. Checking them is read-only. Only a repeat check of 3 repos was counted, [outside a running server](#a-repeated-webhook-check), and what GitHub charged was not read. |
| `user_action`      | A merge, close or branch update changes a real pull request, so none was pressed.                                                                                                                                                                               |
| Forgejo            | The fixture and the account are on GitHub only. Forgejo has no GraphQL.                                                                                                                                                                                         |

### How it was measured, and what it leaves out

1. Build the binary and start it with a throwaway database and a port of its
   own.
2. Register the owner with a passkey (the browser's virtual authenticator),
   link a GitHub account in Settings, and wait for the first refresh. That is
   the first-refresh row.
3. Press Refresh now once. That is the forced-refresh row.
4. Open one pull request and its checks, post one signed
   `pull_request` delivery to the webhook endpoint, and wait out two CI poll
   intervals.
5. Read `GET /api/v1/stats/forge-api` after each step.

This was a few minutes of use, not an hour, and one start, not several. The
counters reset on a start, so the first-refresh row is also what a restart
costs. The tracked repos are the whole account, so another account with the same
number of repos but different pull requests and issues differs, most of
all in the REST column.

## A repeated webhook check

Measured on 2026-10-21 against GitHub with a personal access token, as a
throwaway Go test against `github.com` rather than a running server. The test
wasn't kept, so the steps and versions follow. One
client, with an empty in-memory cache and no database, checked whether a
webhook exists on 3 repos of the same account and then did the same again
straight away, with nothing changed in between. The counters were read from
`apistats`, the same ones `GET /api/v1/stats/forge-api` serves, and the REST API
version was whatever the client library sends by default.

To repeat it, with versions as of that run:

1. Use the `go-github` client at v75.0.0, which sends the REST API version
   `2022-11-28` (`X-GitHub-Api-Version`).
2. Wrap its transport in the dashboard's ETag cache (`internal/github`) with an
   empty in-memory store, and count requests with `internal/apistats`.
3. Check for a webhook on each of 3 repos, read the counters, then check the
   same 3 again at once, and read the counters again.
4. To see what GitHub charges, also read `GET /rate_limit` before and after
   each pass. GitHub documents that call as not counting against the limit.
   We didn't do this.

| Pass   | REST | Not modified |
| ------ | ---: | -----------: |
| First  |    3 |            0 |
| Second |    0 |            3 |

The second pass went to the network: the client kept the first answers' ETags in
memory, sent them back as `If-None-Match`, and counted three `304` replies. It
wasn't served from saved hook-check state. Only the dashboard's own counters
were read, not GitHub's remaining budget, so this shows three requests answered
`304` instead of `200`, not what GitHub charged for them. The installation
repository list of a GitHub App is covered by a unit test against a stubbed
server and was not measured live.
