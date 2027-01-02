# How the dashboard spends a forge request budget

Reference for anyone changing how the dashboard reads a forge. The Help pages
[Why a forge limits your requests](../why-the-forge-limits-your-requests.md),
[Read the rate limit gauges](../read-the-rate-limit-gauges.md),
[When the rate limit is reached](../when-the-rate-limit-is-reached.md) and
[The reserve for your own actions](../the-reserve-for-your-own-actions.md)
hold the short version, and the rest of this page holds the detail.

A forge limits how many requests an account or an installation can make in a
window of time.
When the dashboard says a forge is rate limited, the forge has refused its
requests until a reset time. It isn't a fault in the dashboard. This page
explains why it happens, what the dashboard does meanwhile, and what you can
change.

## How the forges limit requests

**GitHub** gives each account or installation a request budget and reports it on
every response: the limit, what is left and when it resets. REST and GraphQL are
two separate budgets, and the header shows them on two lines, "GH REST" and "GH
GraphQL". The dashboard reads both, so a spent REST budget doesn't stop GraphQL,
and the other way round. GitHub's own pages have the actual numbers, which
differ by kind of credential and change over time:

- [Rate limits for the REST API](https://docs.github.com/en/rest/using-the-rest-api/rate-limits-for-the-rest-api)
- [Rate limits and query limits for the GraphQL API](https://docs.github.com/en/graphql/overview/rate-limits-and-query-limits-for-the-graphql-api)

GitHub also has secondary limits, which guard against bursts of requests. A
secondary limit can refuse a request while budget is left, and the response may
carry a `Retry-After` header and no budget headers at all. The dashboard still
recognises it as a rate limit and shows the fixed sentence, "This account's
request budget with the forge is used up for now.", instead of GitHub's long
legal text. The `Retry-After` value goes to the logs, not to the page. With no budget
headers it has no reset time to count down to, so it keeps the last data and
tries again at the next scheduled refresh.

A server error that carries `Retry-After`, such as a 503, is not a rate limit.
The dashboard reports it as GitHub's own failure, with the status.

**Forgejo** doesn't count requests itself and reports no budget. If a limit
exists, it comes from a proxy in front of the instance. When the proxy refuses
an action, the response carries a `Retry-After` header in seconds or as a date,
and the dashboard takes the reset time from it. Because Forgejo reports no
budget, the severity grades, the banners and the back-off below apply to GitHub
only. A refresh the proxy refuses keeps the last data, and the next scheduled
refresh tries again.

## Why a budget runs out

- **A shared credential.** A user token acts as your GitHub
  account, so its budget is the account's. Anything else acting as that account
  spends the same budget: your own use of `gh`, other tools, scripts, CI. A
  linked GitHub account is such a
  token: it reads from your budget when no installation exists, and the
  list of repos you can read, one request a minute per installation, comes from
  it too.
- **Many tracked repositories.** One GraphQL query returns every repository with
  its open pull requests, issues and CI status, and a bigger answer costs more.
  The dashboard logs each query's cost at the `info` log level.
- **A restart.** The dashboard remembers the answers to its REST reads, together
  with the ETag the forge sent, and asks again with `If-None-Match`. GitHub
  documents that a request that comes back unchanged (`304 Not Modified`)
  doesn't count against the limit; this hasn't been verified here (see
  [Conditional requests](#conditional-requests)). The answers are kept in the
  database too, so after a restart the first refresh still sends the saved
  ETags, and an unchanged read is answered `304` again. The GraphQL
  query isn't cached, but on GitHub a restart soon after the last refresh only
  reads the repos that moved (see
  [Catching up after a restart](#catching-up-after-a-restart)). The last
  snapshot, the webhook checks and the time each webhook delivery last arrived
  are kept as well. Until the first refresh succeeds the page shows the saved
  snapshot marked stale.
- **Refreshing often.** Each full refresh spends budget. `REFRESH_INTERVAL`
  sets how often it runs (a server setting). While every tracked repo has a
  healthy webhook the wait is four times that, up to 2 hours, so 80 minutes at
  the default of 20. It is `REFRESH_INTERVAL` again when no webhook path is
  configured, no repos are tracked yet, a repo has no hook or its hook check
  failed, or you can't manage hooks on a repo (such an account keeps the
  shorter wait). It is also `REFRESH_INTERVAL` when a forge's last fetch failed
  or it has not reported, or a repo could not be fully fetched. A repo that has
  failed to fetch for three times `REFRESH_INTERVAL` of clock time, counted
  from its first failed fetch, counts as failing for good, and stops holding
  the short wait, so one broken repo (a pull-request list that is gone, an
  empty repo, a connection without the permission) doesn't cost every other
  repo the saving. Its row in Settings, Repositories then reads "Still failing
  since". A webhook-driven refresh that fetches a stale repo clears the mark,
  which also ends its hold, unless its default branch read failed, since that
  row is still the old one; the CI poll fetches no issues and leaves it. The
  count belongs to the full refresh, so a webhook refresh doesn't restart it:
  only a full refresh that fetches the repo does. A restart forgets how long a
  repo has been failing, so the count starts again. One forge being down keeps
  the shorter wait for all of them, even a forge whose repos are all covered,
  until it answers again. The same goes for the saved snapshot a restart starts
  from, until a refresh has reached the forge.
- **An unwatched dashboard.** While nobody is using the dashboard, the scheduled
  refresh rests. After `IDLE_AFTER` (15 minutes by default) with no signed-in
  request and no tab that is visible and in use, the schedule skips its turn
  and tries again on the next one. A tab counts while it is visible and has had
  input within that period; it tells the server when it is hidden, and one that
  stops sending its minute-by-minute heartbeat stops counting after three
  minutes. The first request after that refreshes once, a moment after it
  answers, so that request and any client without a live stream can still see
  data from before the rest. An open live stream doesn't count, since it says
  nothing about whether anyone is looking, and neither does the page's own timed
  read of its data. A tab becoming visible again makes the one catch-up refresh.
  What still runs while it rests:
  - Webhook deliveries, which refresh the repository they name, or everything
    that changed when one is [renamed or
archived](../how-fast-the-board-reacts-to-a-webhook.md), unless the budget is
    at its [reserve](#a-reserve-for-your-own-actions).
  - Refresh now.
  - The CI poll, for pull requests with checks still running or GitHub's
    auto-merge armed (the look for reruns of failed ones stops).
  - The scheduled refresh itself, while something is waiting on it: a pull
    request armed for auto-merge, or a behind pull request with auto-update on
    (for its repository or for that pull request), or a behind Dependabot or
    Renovate pull request in a repository with rebase bots on, that hasn't
    been tried yet or whose retry wait is up. Those only ever happen after a
    refresh, so "merge when green" doesn't stall overnight. A refused update
    (a conflict) isn't waiting on anything.

  What waits for the next use instead: Dependabot's acknowledgement checks and
  the check on a rebased Dependabot pull request.

A GitHub App installation has its own budget separate from your tokens and from
other tools. The dashboard asks GitHub for an installation token for the
installation you connect and uses it for reading and for most actions. With
more than one installation each has its own budget; the health response shows
the one with the least left. The exception is comments: `@dependabot` commands
go out as your linked GitHub account and spend its budget, because Dependabot
ignores commands from an App. An installation is still the
better choice when other tools use your account, because the polling, the
largest cost, no longer draws on the shared budget.
Setup is in [Create a GitHub App from Settings](../create-a-github-app-from-settings.md).

## What the dashboard shows

For GitHub, the server reports each budget's numbers and the page grades them
against its own clock:

| Severity   | Meaning                    | What you see                                                               |
| ---------- | -------------------------- | -------------------------------------------------------------------------- |
| `ok`       | At least 20% left.         | Nothing on the overview, and a green gauge on the Insights page.           |
| `warning`  | Under 20% left.            | The count and reset under the forge pill, and an amber gauge. No banner.   |
| `low`      | Under 5% left.             | A red gauge, and an amber note in the live status with the count left.     |
| `exceeded` | Nothing left, reset ahead. | A red gauge that says "Rate limit exceeded", and the live status names it. |

Each gauge on the Insights page reads "N of M left" ("points left" for
GraphQL), with the time the budget resets, or "within a minute".

What stops at `exceeded` depends on the budget, as the next paragraph says.

Once the reset time has passed a spent budget stops counting as exceeded, even
before the next refresh confirms it.
A `low` row goes away at its reset time too.

GitHub can refuse a read while a budget is low but not at zero. The live status
details then say the rate limit is reached and when it resets, not that the
forge is unreachable, and no `low` note repeats it. Once the reset has passed
it says the limit has reset. With no spent or low budget to show, it makes no
claim either way and keeps the status page link.

A spent budget locks only the actions it blocks. When both the REST and the
GraphQL budget are spent, the forge goes read-only. When only REST is spent,
Merge, Update branch, Close, the bot rebases, and the pipeline actions are
unavailable, and Enable auto-merge still works. When only GraphQL is spent, only
Enable auto-merge and Cancel auto-merge are unavailable, and an armed row shows
an auto-merge chip in place of the toggle. A forge that holds no
auto-merge of its own, such as Forgejo, spends REST for every action.

The same holds when a refresh is refused for the rate limit. The rows stay
marked as an earlier answer, and the actions that still have budget stay open. A
forge that doesn't answer at all, or refuses without reporting a budget, locks
every action. Nothing queued or armed runs unattended on those earlier rows.

The API says the same: each forge's `actionLock` names the locked actions, the
reason and the first reset, and a locked pull request action is `blocked` with
the code `rate_limited`.

The controls that can't work aren't drawn, a **Why?** in the live status
details explains the limit, and **What still works** lists what you can still do.
Other forges are unaffected. At the reset the page reads the dashboard again,
and the controls come back with a toast. See
[Queue an update for the rate limit](../queue-an-update-for-the-rate-limit.md)
for the details.

The data stays visible. The dashboard keeps the last pull requests, issues and
repos it fetched, marked stale, and the live control's updated time says how old
they are. On GitHub, it also asks less:

- Under 5% left but not at zero, the next scheduled refresh waits for the reset
  plus 30 seconds, and never longer than an hour.
- With the budget spent, it skips that forge's refresh and its CI check polling
  until the reset, because the request would fail and still count against the
  forge.
- When the budget is spent or at [its reserve](#a-reserve-for-your-own-actions)
  and resets before the next scheduled refresh is due, that refresh moves up to
  30 seconds after the reset. This holds also when Refresh now was what met the
  limit. It rests like any other scheduled refresh while
  [nobody is using the dashboard](#why-a-budget-runs-out), and leaves the forge
  alone if the new window is already known to be at the reserve. The other forge
  is read at the same time, and the wait to the refresh after starts again.

On every forge, "Refresh now" runs at most once every five seconds.

A click of the button also reads again what a scheduled refresh would take from
memory: each repo's advisories and, where a row needs them, a branch's
up-to-date rule and required checks. On top of the refresh, that costs:

- **GitHub:** one Dependabot alerts listing per repo. Per branch with a rule to
  check, up to two reads for the up-to-date rule (branch protection and the
  branch's rules) and up to three for required checks (branch protection, the
  branch itself when protection is refused, and the rules). Long lists take a
  call per page. A commit already known to have all its required checks is only
  looked up again if the branch now requires a new one. An unchanged answer is
  often a `304`, which spends no budget.
- **Forgejo:** per repo, the file tree, the lock files, and the OSV queries. Per
  branch, the repo's branch protection list once for the up-to-date rule and
  once for required checks. The refresh waits up to 20 seconds for the advisory
  reads, and what takes longer shows on a later refresh.

If reading a rule again fails, for example on a timeout or a rate limit, the
last answer stays until it would have expired anyway. The read the page makes
after a merge or another action keeps the cached answers, and so does every
scheduled refresh.

## A reserve for your own actions

On GitHub the dashboard keeps part of each budget for you. Background work
(the scheduled full refresh, the CI and auto-merge polls, webhook refreshes, and
webhook maintenance) stops once a call would leave the REST or the GraphQL
budget at or under the reserve: 10% of the budget, never less than 50 points,
and never more than half of it. A 5000 point budget keeps 500. A low budget of
either kind
holds all of that background work, even work that only uses the other. For a
full refresh, "a call" means what the last one spent, counted from its own
requests, not from how far the budget fell since the one before (your own
actions and the polls drain it too). A failed refresh, or one
that reports no GraphQL cost, leaves the figure alone. A refresh that couldn't
read some repos still counts for the ones it read, so a repo that never reads
doesn't switch the hold off. The figure is the dearest of the last three
refreshes, so one that the cache answered for nothing doesn't lower it. A
background full refresh waits when one costing that much would take the budget
under the reserve. It waits for the reset, and the board keeps its last data,
marked stale, in the meantime.

Your own actions are never held back by it (Merge, Update branch, the bot
rebases, Close, Enable auto-merge, queued actions, Refresh now, and the refresh
that opening the board after an idle spell starts). They stop only when the
budget is spent, as described earlier.

A refresh that a webhook delivery asks for waits too. One is small, but a busy
repository sends enough of them to spend a whole budget. It isn't dropped: it
runs 30 seconds after the budget resets, once per repository however many
deliveries arrived while it waited. The budget it checks is the one in GitHub's
latest response, not the one the last full refresh saw. With the GitHub App on
several accounts, each repository is judged by its own installation's budget.

A repository being renamed, transferred, deleted or moved in or out of the
archive asks for a background full refresh instead. At the reserve that one
leaves the forge alone and isn't queued, so the scheduled refresh picks the
change up after the reset. The per-repository share below doesn't apply to it.

Webhook refreshes also have a share of their own: for each repository, a tenth
of the GraphQL budget an hour, 500 points of 5000. After a refresh that read the
repository for 20 points, the next one starts no sooner than 144 seconds after
that one did, so over time the reads stay within the share, plus at most one
refresh. The deliveries that arrive meanwhile cost one refresh when the wait is
over. At the default `WEBHOOK_MIN_INTERVAL`, a refresh of up to 4 points never
waits longer for this. The share is per repository: what many of them spend
together is limited by the reserve.

Only a delivery's own reads count towards the share. A read that a CI poll was
also waiting for belongs to the poll, and so does nothing the dashboard does
after reading, such as auto-merge.

Forgejo reports no budget, so it has no reserve and is never held back. The
reserve is fixed, not a setting. If background work is using too much, raise
`REFRESH_INTERVAL` or set up webhooks rather than looking for a knob here.

## How the CI poll spends the budget

The CI poll covers the open pull requests whose checks are still running and the
ones with GitHub's auto-merge armed. It asks less than it used to in three ways.

- **One query for all of them.** On GitHub the poll reads every due pull request,
  across every repo, in one aliased GraphQL query, 25 pull requests to a query.
  It used to send one query per repo. The reply for a pull request that has since
  merged or closed takes it off the board, and a repo GitHub can't answer for (a
  deleted one, or an installation that lost access) is read on its own while the
  rest of the query still counts. If a query fails part way (only the later
  chunks of a large batch), the answers already received are kept, and the pull
  requests it did not answer are read through their repos, as they are when the
  whole query fails. Forgejo has no GraphQL and keeps one scoped refresh per
  repo.
- **Longer gaps while nothing changes.** A pull request that reads the same after
  a poll waits twice as long before the next one: `CI_POLL_INTERVAL`, then double,
  up to 15 minutes. Any change in its checks, merge state or auto-merge setting
  puts it back at `CI_POLL_INTERVAL`. If you set `CI_POLL_INTERVAL` over 15
  minutes, that wins, so the poll is never faster than you asked. Only a poll
  that read the pull request counts: a refresh that failed leaves the gap alone
  and the next tick tries again. A read that joined a webhook refresh already in
  flight counts, because the refresh it waited for began after the poll did. A
  pull request whose
  lookup keeps failing (a deleted or transferred one) is read through its repo,
  and backs off like any other that reads the same. A pull request with GitHub's
  auto-merge armed never backs off, because GitHub merges it without telling us
  and the board should notice within one interval.
- **Unfinished Forgejo jobs don't back off while the dashboard is in use.**
  Forgejo sends no webhook when a job starts, so a repository with a job still
  waiting or running, on a pull request or its default branch, is read by turns,
  the longest unread first. A commit status that is pending with no job behind
  it backs off as above. This applies to a forge whose checks arrive by poll
  alone and which has no request limit. A forge with check webhooks or a limited
  budget keeps the gaps above. With nobody using the dashboard (`IDLE_AFTER`),
  these back off too, so a job stuck in the queue for days costs no more than
  before. `IDLE_AFTER=0s` means it always counts as in use.

  The turns are per repository, not per pull request or branch: one read covers
  every pull request in it and its default branch, and their own back-offs add
  none. Each forge gets at most
  ten such reads every `CI_POLL_INTERVAL`. At the default of one minute:

  | Repositories with unfinished jobs (N) | Each is read every       | Reads a minute       |
  | ------------------------------------- | ------------------------ | -------------------- |
  | up to 10                              | 1 minute                 | one each             |
  | 11 to 20                              | 2 minutes                | 10                   |
  | 21 to 150                             | 1 per 10, rounded up (m) | 10                   |
  | over 150                              | 15 minutes               | 1 per 15, rounded up |

  So a job that starts shows within about a minute with up to ten such
  repositories, and later past that. Past 150 the share grows so that none
  waits longer than 15 minutes.

  A repo read is its open pull request and issue lists, about four requests for
  each open pull request, and the default branch: its run list, its commit and
  the jobs of each unfinished run. One open pull request makes six requests
  before the default branch. So up to 150 repositories the worst case is 10 repo
  reads a minute, 14,400 a day: with one open pull request each, 60 requests a
  minute and 86,400 a day, plus the default-branch part of each read. Webhooks
  are counted apart, as before, and so is the poll of a default branch with no
  job waiting or running.
- **No poll while the webhook is working.** A pull request is left out of the poll
  when its repo's webhook is confirmed to deliver check events (`check_run`)
  and a delivery for that pull request's own head commit arrived
  within three poll intervals. A delivery for another pull request, or for
  another commit, doesn't count, so one busy pull request can't hide a quiet
  one. The delivery has to carry a valid signature, and its body has to name the
  commit (`check_run.head_sha` or a status event's `sha`). A check header on
  some other body counts as nothing. Once deliveries go quiet for longer than
  that, polling starts again by itself. This applies only
  to pull requests waiting on a check, never to an armed auto-merge, because the
  merge itself isn't a check delivery. Forgejo is never skipped: it has no commit
  status webhook event.
- **What a replay can still do.** The event type travels in an unsigned header,
  but the body is signed, so a forged delivery is rejected. Someone who captured
  a genuine signed check delivery for a pull request's current head commit could
  replay it and keep that pull request out of the poll. That is capped: a
  delivery holds a pull request off for at most 15 minutes (or
  `CI_POLL_INTERVAL` if that is longer) before one poll reads it, and the hold
  then starts over. The hold-off clock starts when the pull request is first
  due and held, not at its last read, so the gap between two reads is the
  back-off gap plus the hold-off: about 30 minutes at the 15-minute cap. The
  cost is a check colour up to that much late, never a missed merge.

The poll also watches failed and cancelled pull requests on Forgejo. Rerunning
their jobs adds a pending status and sends no webhook until the run ends, so
without this the row, and its open checks list, would say failed all the way
through. The poll reads the combined status of the head commit, one request for
each such pull request (one more for every further 50 statuses). If there is a
newer status than the row was read with, that repository is refreshed. The
probes go out at `CI_POLL_INTERVAL`, then double, up to 5 minutes (or
`CI_POLL_INTERVAL` if that is longer), so about 12 an hour for each failed pull
request at the defaults. None are sent while nobody is using the dashboard, for
a pull request that passed, or to GitHub, whose webhook reports reruns.
`CI_POLL_INTERVAL=0s` turns them off with the rest of the poll.

For a rough sense of the saving, take 30 pull requests with a running check, on
12 repos, polled every minute, where nothing changes for ten minutes and there is
no working check webhook. Before, that was 12 queries a minute for 10 minutes,
12 × 10 = 120. Now each poll is 2 queries (30 pull requests in chunks of 25), and
the gaps double from one minute, so the polls fall at minutes 0, 1, 3 and 7:
4 polls × 2 queries = 8. The
behind-or-not lookup some pull requests need is one more request per query, where
it used to be one per repo. With a working check webhook the figure is 0. These
are counts worked out from how the poll is scheduled and checked by tests, not a
fresh measurement against GitHub.

You can queue Update branch, `Dependabot: Rebase` and `Renovate: Rebase`
while a forge is limited. They run after the reset, when the pull request still
needs them, and Merge, Close and Cancel run can't be queued: after the reset
the run may be a different one, started by a newer push, and a cancel can't be
undone. See
[Queue an update for the rate limit](../queue-an-update-for-the-rate-limit.md)
for what happens to a queued action.

## Checks panel with no check yet

The checks panel of a GitHub pull request whose head has no check run, no held
workflow and no failed-to-start workflow yet still reads the base branch's
required checks, so it lists each one as "Not reported", as the row does. That
is the branch protection read and the rulesets read, two REST requests. A
connection that can't read branch protection (it needs admin) makes a third,
the branch summary read, which names the same required checks to anyone who can
read the repository. They go through the conditional cache. When none of the
three can name the required checks, the panel stays empty while the row says
pending. A panel with any check listed reads them too, to tag the required
checks.

The answer is remembered for each repository and base branch, and the checks
panel shares it with the "required check hasn't reported yet" rule. A complete
answer is reused for five minutes, so opening a second pull request on the same
base branch makes no protection or ruleset request. An answer where a read
failed is reused for one minute only, and reads as before: a check the readable
sources don't name stays unknown. A `branch_protection_rule` or
`repository_ruleset` delivery drops the repository's answers, so the next read
asks again, and a read that was already under way when the delivery arrived is
not kept. Both events are in the webhook the dashboard sets up. Without a
webhook only the time limit applies, so a rule change shows up within five
minutes.

## A branch's rules

The rules that apply to a branch (rulesets) are read for the up-to-date rule,
the required checks and the linear history check. The call takes one request
per page of 100 rules, so a branch with 100 rules or fewer costs one, as
before, and one with more costs one for each further page. A rule on a later
page is read like any other. A body of `null` reads like a call that failed:
the answer comes from the classic branch protection alone.

An error on a later page discards the pages before it, and the read counts
as unknown. So does a link that doesn't move on to a later page, and a list
longer than ten pages. The read stops there, so a misbehaving server can't
make it loop.

## Replaced cancelled runs

GitHub's check counts can't say whether a cancelled run was replaced by a later
run of the same job. When a pull request's head has a cancelled run beside other
runs, the dashboard [reads that commit's checks](#the-read-of-a-heads-checks).
Heads without that mix cost nothing more for it, and neither does the pipeline
panel.

## Statuses that repeat a check run

A commit status that says what a check run of the same name says is one job
reported twice. The panel lists it once, so the row's counts leave it out too.
When a pull request's head counts both check runs and statuses, the dashboard
[reads that commit's checks](#the-read-of-a-heads-checks). Heads with only one
kind cost nothing more for it. Past a commit's first 100 checks a repeat stays
counted twice. A default branch lists every status, so its counts keep them too.

## The read of a head's checks

The pull request query asks GitHub for counts only, because the checks of every
head would pass GitHub's limit of 500,000 nodes on one query. A head with a
[replaced run](#replaced-cancelled-runs) or a
[repeated status](#statuses-that-repeat-a-check-run) to look for has its first
100 checks asked for in an extra GraphQL query, which covers up to 25 commits.
A head with both is read once. So a refresh that has 100 such heads to read, as
the first one after a restart can, sends 4 extra requests, and 101 heads take 5.
Each of these queries costs 1 point, so 100 heads cost 4 points.

A query covers 25 commits to leave room before GitHub's time limit. With about 38
checks on each head, 25 heads were answered in under 4 seconds. 50 were answered
too, but took 7 to 8 seconds. Most queries for 75 failed, and 100 always came
back `502` or `504`.

The query asks for the commit's counts too, and its answer is kept only when
they are the ones the pull request query gave. When they differ, as when a
rerun starts between the two, the head is read again at the next refresh. A
kept answer stands until the commit's check run or status counts change, so a
refresh where no such head has new counts sends no extra request, with the
exceptions below. The answers are held in memory, so each such head is read
again after a restart. A change that leaves every count as it was isn't seen
until one moves. A lookup that fails leaves the rows of the commits it asked for
as GitHub gave them, and only those are tried again at the next read. When GitHub
refuses a lookup for the rate limit, the queries still to come aren't sent, as
they would go to an account that is already limited, and their commits are read
at the next read too. One thing outlives a failure: while the check run counts
stand, runs already found to be replaced stay off the row, as a status can't
change that answer.

A refresh where no head has new counts can still read some again, in two
cases. Every head with something to look for is kept in one cache of 2000
commits, which is emptied whole when it is full, so the heads it held are read
at their next refresh. And it keeps one answer for each commit, shared by
everyone the dashboard fetches for: two tokens that GitHub gives different
counts for the same commit replace each other's answer and read it again each
time.

## What a checks list costs

A GitHub checks list (a pull request's, or a default branch's) reads the commit
statuses beside the check runs. The row's rollup already says whether a commit
has any, and when it counted none the read is skipped, so that list costs
nothing extra. When it counted some, each read of the list costs one request,
and one more for every further 100 statuses.

A list is read far more often than a panel is opened:

- when you open the panel, and again while it stays open when the row changes or
  you refresh it
- with no panel open, for the rows the pull request, Main branches and issue
  pages watch (up to seven), once when watched and again each time one changes
- when you point at or focus a pipeline pill on Main branches, which reads the
  list early
- when an agent calls a checks tool over MCP, or you rerun a default
  branch's checks

The read is also made when the server has no rollup for the commit: before the
first poll after a restart, and when the list picks another commit than the row
did. A commit with no check run reads its statuses as it always did. The
request goes through the conditional cache.

A default branch's list looks through the newest 10 commits for the first with
checks, since a release bot's `[skip ci]` commit has none. When the newest
commit has checks, the list costs 3 REST requests: the commits, then its check
runs and statuses. When it has none, one GraphQL read says which of the 10 have
a check rollup, and only those are read. A branch whose only checked commit is
the tenth costs 7 requests, one GraphQL read costing 1 point and 6 REST, where
it cost 22 REST. A commit that landed after the commits were read is not in
that answer, so it is read like before. If it fails, each commit is asked in
turn as before, and a gateway error or dropped connection adds a short retry
delay first.

A checks list also names each check's workflow. A run says it, except in a
workflow that sets `run-name:`, where the run carries only that title. A
scheduled or hand-started run looks the same when its title is the workflow's
name. For those the list reads the workflow itself, one request for each, and
keeps the name until a restart or a settings save. The Main branches row and Forgejo
cost nothing extra.

The skip trusts the last rollup the server saw. A status posted on a commit that
had none is left out of its list until a poll or a webhook refresh has counted
it.

## Deployments

GitHub deployments are a GraphQL query of their own, ten repos each, at most
every five minutes per repo, or sooner after a deployment delivery. A query asks
for 50 deployments and 30 releases per repo, about 800 nodes for ten repos, and
costs about 1 point. GitHub refusing its cost, or timing out on it, has it asked
again in halves, down to one repo, so a batch of ten costs at most 19 queries.
No new halving starts after 90 seconds. What else it costs:

- one REST compare per environment whose live commit or branch head moved
- one GraphQL read for all of a batch's repos together, per hundred
  deployments, when a shown one is inactive; a deployment that turns out never
  to have succeeded brings an older one into view, for at most three rounds
- one REST request per waiting run, to see whether it has a required reviewer,
  kept for a minute and shared with the checks lists

Reading the rows costs nothing: the API, the page and the MCP tool serve what is
kept.

One environment's history (`GET /api/v1/environments/deployments` and
`get_deployment_history`) is read only when asked for, and not kept: one query
for 30 deployments with 10 statuses each, plus one REST request when the newest
is waiting. A repository that isn't on the board is refused without a request.

## A scheduled workflow's run history

`GET /api/v1/scheduled-workflows/runs` and `get_scheduled_run_history` read one
workflow's newest 30 scheduled runs and runs by hand, only when asked for:

- GitHub: two conditional REST requests, since its run list filters by one event
  at a time, one for `schedule` and one for `workflow_dispatch`
- Forgejo: up to three pages of 50 runs. It can't filter by what started a run,
  so a workflow with more than 150 runs may list fewer than 30, and the answer
  says so

The answer is kept in memory, at most 64 of them, and a restart forgets it. On
GitHub, with a webhook that reports workflow runs, an answer whose listed runs
are all over is reused until a delivery reports a run of that workflow, however
long that takes. A broken or missing webhook, and a webhook gap since the read,
cut that to less than a minute. So does a listed run that isn't over: GitHub's
[`workflow_run`](https://docs.github.com/en/webhooks/webhook-events-and-payloads#workflow_run)
actions are `requested`, `in_progress` and `completed`, so nothing says a run
started waiting for approval.
Forgejo's webhooks report a run only when it ends, so a run that just started
would stay unseen: its history is reused for less than a minute, or until a
delivery reports a run of the workflow ended.

A repository that isn't on the board is refused without a request.

## Time spent on a Forgejo issue

An issue's pop-up reads its timeline for what refers to it, and the timeline
also says whether anyone logged time. Without any, the time costs nothing. With
some, or with a timeline longer than the 10 pages read, the dashboard reads the
tracked times, one request for each page and at most 10. A repository with time
tracking off refuses that read, and the answer then has no time in it. GitHub
has no time tracking.

## Conditional requests

Every REST read the dashboard sends to GitHub goes through one cache. The first
answer is kept with its `ETag`. The next request for the same URL sends it back
as `If-None-Match`, and if nothing changed GitHub answers `304 Not Modified`.
The dashboard counts it under `notModified` and serves the kept body, so the
rest of the code never sees the difference. GitHub documents that such a reply
doesn't count against the REST limit, in its
[REST API best practices](https://docs.github.com/en/rest/using-the-rest-api/best-practices-for-using-the-rest-api#use-conditional-requests-if-appropriate).
We haven't verified that: our measurements read only the dashboard's own
counters, not GitHub's remaining budget. The same page says a `304` is only
free when the request is authorized.

The cache is keyed by forge, credential label, URL and `Accept` header, never
by user. GitHub folds the credential into the ETag, so one credential's ETag is
never offered under another. Two clients holding the same credential share
entries, and a replaced token starts empty. A page size, page number, or filter
is part of the URL, so a different one is a different entry.

The cache lives in memory and in the database, and both are bounded. A body over
a megabyte is never kept, so that read costs a full response each time. The
cache reads no more than that megabyte ahead to find out, and the caller still
gets the whole body. In memory the cache holds at most 5000 answers and 32
megabytes, and past either limit it drops the least recently used answer first.
The database copy holds at most 20 megabytes and drops the oldest answer first.
A request that misses in memory reads the database before it goes out, so a
restart doesn't lose the ETags. The database copy is keyed the same way as the
memory one, with no user in it.

### Forgejo and conditional requests

Forgejo, as probed, doesn't take part. The Forgejo instance we tested
(16.0.6, built on Gitea 1.22) sends no `ETag` and no `Last-Modified` header on
its JSON endpoints (pull requests, issues, commit statuses, Actions runs,
repositories, search), and it answers a request with `If-None-Match` or
`If-Modified-Since` with a full `200`. We haven't tested other versions.
Forgejo reports no request budget of its own to spend, so each read costs a
round trip and nothing more. A pull request row reads the combined status of its
commit 50 statuses at a time, so a commit with 50 statuses or fewer costs the one
request it always did and each further 50 costs one more, up to 1,000. If a later
page can't be read, the row keeps the first page's state and draws no counts
rather than a short one. Check again when you upgrade Forgejo; if it starts
sending ETags, add a cache for it the way GitHub's works. Until then the
default-branch pill keeps a finished run's job list in memory (a finished run
never changes) and reads the jobs of runs still going on each poll. Every
pull request row also reads the runs of its commit on each poll, one request,
whatever its statuses say: a job still queued has no status yet, and a row of
finished statuses would hide it. Only a run that is going has its jobs read for
those, so a board of 50 rows costs 50 more requests a poll than the statuses
alone, plus one jobs page for each run still going. No job of a finished run
is read. A
row with a failed status that points at an Actions job also reads the jobs of
each run such a failure points at, to tell a cancelled job from a failed one. A
status says where its job sits in the run, so only the page of jobs that holds
that position is read, one request however long the run is. A status counts
as cancelled only when the job at its position is the one its context names. If
it isn't, the run's whole job list is read and the job is looked for by name; a
name that two jobs share excuses nothing. Elsewhere a run's job list is read 50
jobs at a time, up to 1,000. That is one request per page when the forge sends a
`total_count`, and when it sends a bare array the walk ends on the first short
or empty page, so a run of exactly 50 jobs costs one more request than it has
pages. A run past 1,000 jobs, or a forge that ignores the page number, gives the
jobs read so far and the list is not kept, so it is read again on the next poll.
A rerun is the exception: it needs every job, so for a run past 1,000 jobs it
stops with an error instead of rerunning part of it. A page, or a
whole list, is kept once every job is over, or five minutes after a failed run
ended, so only a run still going, one with no jobs yet, or one with no stop
time is read again. The pages one row reads are shared, so a run still going
whose jobs the row needs twice (a failed job to check, a pending one to tell
running from waiting) is requested once.
A run that finished with no jobs is read again for five minutes on the
default-branch pill, in case the forge is still catching up, then kept empty
too.

### Reads that are not conditional

Creating a GitHub App from GitHub's manifest flow makes two calls that are not
reads, so the reads above leave them out: the exchange of the temporary code
(`POST /app-manifests/{code}/conversions`, sent with no credentials) and, when
the webhook was chosen, setting its address and secret (`PATCH
/app/hook/config`, signed as the new app). Each runs once per app created, on
the owner's action, and neither is cached.

The rule that a branch must be current before it merges (GitHub's `strict`
branch protection setting, Forgejo's "Block merge if the pull request is
outdated") is read only for a branch that has a behind pull request, and kept
per branch for five minutes, or one minute when it could not be read. A refresh
therefore costs no call per pull request, and none at all while nothing is
behind.

One more Forgejo read is separate from the poll: the instance's version, read
in the background on the first refresh for every Forgejo, to know whether it
has a rerun route (version 17 and later). It is kept while the instance has the
route, read again after an hour while it doesn't, and retried after half a
minute if a read failed or gave no number. The read never holds up a refresh
and gives up after three seconds. A failed read is logged and classified like
any other Forgejo call, so a `429` on it counts as rate limiting. A rerun click
reads the version again under its own request when the answer has gone stale,
and does so before it asks for anything else. A rerun then costs one request to
find the pull request, one to list the Actions runs, one to list the jobs of
each cancelled, running or waiting run on the commit that wasn't replaced (a
blocked or unknown run counts as waiting throughout), to see whether one
failed, one to list the jobs of each run it reruns, and one `POST` per failed
job. The statuses on that commit cost a read when one of these has a newer run
of its workflow there: a failed run, a replaced run that is cancelled, running
or waiting, whatever its jobs say, or one of those three that wasn't replaced
and has a failed job. A replaced cancelled, running or waiting run has its jobs
listed to find a failure only when a failure status points at it, when it
started after a newer run had stopped, or when the statuses can't be read in
full. A failed run, or one with a failed job, that wasn't replaced but has
newer runs of its workflow and event, which were then cancelled, also costs a
listing of its jobs and one for each of those newer runs. When the statuses
were read in full, a failed, cancelled, running or waiting run that started
after a newer run of its workflow and event had stopped, as a rerun one does,
costs a listing of its jobs and one read for each failed job no status points
at, to see whether that job was run again since. When that read fails, each
replaced run not already known to have failed has its jobs listed, and one with
no failed job is dropped: the rerun goes on without the statuses if no run left
has a newer one, and stops with the read error if one has. A run's jobs are
listed once to find the failures, however many of those reasons ask for them.
The bulk control's check for something to rerun costs the same up to there.
Each read of a pull request's checks list pays for those job reads too. A run
with two or more failed jobs lists its jobs once more before each job after the
first,
because Forgejo restarts the jobs that need a rerun job and refuses to rerun
one that is already going again, and the job list doesn't say which jobs depend
on which, so no rerun can be known to leave the next one alone. An instance
older than 17 gets no `POST`. On a default branch there is no pull request to
find and no statuses are read. Its runs are listed, one page of 50, and the
jobs of a run listed as running are read to grade it, as for the Main branches
row. That listing also says whether the run has a failed job. The jobs of each
waiting, blocked, unknown or cancelled run that wasn't replaced are then listed
to see the same, so a click looks into at most the 50 runs of that page, each
list at most 20 pages long. Each run it reruns has its jobs listed and its
failed ones posted as above.

### Forgejo job lists and times

A Forgejo job list names no times, so a checks list, of a pull request or in a
default branch's dialog, also reads each finished job that has an attempt, for
the start and stop of its steps. One list makes at most 20 of those reads, one
after another, failed jobs first, within five seconds. A job no runner picked
up, blocked or without a task, is never read. A read that fails leaves that job
alone for a minute, and a refused token, a rate limit or no answer also ends the
list's reads. A finished attempt's answer is kept, up to 5,000 of them, so it
costs one read until the instance restarts or the entry is pushed out; a run
with more than 20 finished jobs is filled over the next lists. A job read to see
whether it was run again fills the same memory. The poll reads none of this.
Forgejo before 17 has no route that reads one job, and answers every read 404.
A 404 is told from a missing job only by the next read, so after one the list
reads a single job, and goes on with the rest if that one answers. Each list
after that reads one job until an answer comes, so a Forgejo without the route
costs one request a list, and rows show without times. A Forgejo that gains the
route is read again from the next answer, or at once after a restart.

A default-branch run Forgejo lists as running, whose jobs have all finished, is
read on its own for the time it stopped, since the job list names none. That is
one request per such run, at most five for a row or a dialog list, and the first
that fails ends them. The answer isn't kept: the next runs list normally says
the run is over, and then it isn't read.

The one GitHub read that isn't conditional is the download of a job's log. The
API answers with a redirect to a short-lived signed address on GitHub's storage,
and that download doesn't count against the REST limit, and its address changes
every time, so there is nothing to match.

## Reading the stats

`GET /api/v1/stats/forge-api` says how many requests the dashboard has spent
since the server started, so you can see what is using a budget before you
change anything. It takes a session or an API token, like the rest of the API,
and returns only the requests made with your own credentials.

Each row is one forge, credential, kind and repo, with four counts:

| Count         | What it counts                                                                           |
| ------------- | ---------------------------------------------------------------------------------------- |
| `rest`        | REST requests, each charged against the REST budget.                                     |
| `graphql`     | GraphQL requests made.                                                                   |
| `graphqlCost` | The points the GraphQL requests were charged (`rateLimit.cost`).                         |
| `notModified` | Requests answered `304 Not Modified`. GitHub documents these as free; not verified here. |

The kind says why the request was made:

| Kind               | Cause                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `full`             | A refresh of the whole account.                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `scoped_webhook`   | A refresh of one repo after a webhook delivery.                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `ci_poll`          | A poll of pull requests with a check still running, or a look for a rerun of a failed one.                                                                                                                                                                                                                                                                                                                                                                                                 |
| `auto_merge_poll`  | A poll of pull requests with an armed auto-merge, none of them waiting on a check.                                                                                                                                                                                                                                                                                                                                                                                                         |
| `details`          | A pull request, issue, or check list you opened. A repeat open of a pull request or issue reads nothing when the kept read is `current` and the page skips the live read (GitHub only: [details](pull-request-pages.md#when-the-forge-cant-be-read)).                                                                                                                                                                                                                                      |
| `hook_maintenance` | Checking, adding, or upgrading webhooks.                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `advisories`       | Reading a repo's open Dependabot alerts, or on Forgejo its file tree and lock files, at most every 15 minutes per repo, and again on Refresh now. A failed read, or a first refusal, is tried again after 5. The same read keeps the list, so the dialog opens free until it ages out. Also the secret scanning alerts behind **Needs you**, one listing per GitHub repo, only when a browser asks for them, at most every 15 minutes, and again on Refresh now or their webhook delivery. |
| `user_action`      | A button you pressed, a queued action, or auto-merge and auto-update acting for you.                                                                                                                                                                                                                                                                                                                                                                                                       |
| `unknown`          | A request nobody tagged. That is a bug in the dashboard; please report it.                                                                                                                                                                                                                                                                                                                                                                                                                 |

A few things to know when you read the numbers:

- The counts start at zero on every start. `since` says when counting began, so
  compare two readings taken some time apart, not one reading to a budget.
- A request that names no repo, such as listing an account's repos, has an empty
  `repo`. A GitHub full refresh is one query for every repo, so it shows under
  the empty repo too.
- Rows are matched to the credentials you saved. An installation is saved only
  when GitHub lists it for your linked account. Tokens can't be matched this
  way without knowing them. Requests made with your linked GitHub account
  are listed under its login.
- The credential is a label, `app:<installation id>`, `public:<account>`,
  `public:oauth:<login>` for a linked GitHub account, or
  `token:<short hash>`. It holds no secret. Two users who share a credential
  share a row, because they share a budget.
- When the forge rate-limits or can't be reached while reading details, the
  answer is the last read kept for them, if there is one, marked stale: see
  [Pull request pages](pull-request-pages.md#when-the-forge-cant-be-read).
- Forgejo has no GraphQL, so its `graphql` and `graphqlCost` stay zero.
- `graphqlCost` is what each reply reports in `rateLimit { cost }`, and every
  GraphQL read the dashboard sends asks for it: the full refresh, the CI and
  auto-merge polls, a webhook's refresh of one repo and of its default branch,
  the check of whether a pull request is behind, and the pull request, issue,
  and release details.
  A kind that shows `0` with a non-zero `graphql` count was answered without a
  cost, so check that before trusting it.
- Two things are not measured. The GraphQL mutations (enabling or disabling
  auto-merge) have no `rateLimit` field to ask for, and GitHub's response
  headers carry no cost for GraphQL, only the remaining budget. They count in
  `graphql` with a cost of `0`, and their real cost is not in the figures.
- `budgets` repeats the limits each forge last reported, the same figures as
  `forges` on `GET /api/v1/dashboard`. Each entry has a `rateLimits` list (one
  item per budget, `graphql` or `rest`); the GraphQL item has a `pollCost`,
  either `known` with `points` or `unknown`, which is not zero. The older
  `rateLimitGraphQL` and `rateLimitREST` fields are gone.

## A full refresh that fetches only what changed

A scheduled refresh no longer re-reads every repo. When a webhook is
configured, it first asks GitHub one cheap question per 100 repos: when each
repo was last pushed to or edited, how many open pull requests plus issues it
has, and when the newest-touched one last changed. A repo whose answer matches
the last refresh, and whose webhook is switched on and subscribed to check
events, is skipped: its pull requests, issues and main-branch row stay as they
were, and only the repos that changed are fetched in full.

What the answer can and can't see, found by reading a real repo:

| Change                      | Moves repo `pushedAt` / `updatedAt`  | Moves a signal the probe reads        |
| --------------------------- | ------------------------------------ | ------------------------------------- |
| A push or a merge           | Moves both                           | Moves the repo stamp                  |
| A comment on a pull request | Moves nothing                        | Moves that pull request's `updatedAt` |
| A finished check run        | Leaves both alone                    | Nothing it reads changes              |
| A label or a review         | Not isolated, so treated as not seen | Moves that pull request's `updatedAt` |

GitHub's reference for the repository, pull request and issue objects doesn't
say what moves a repo's `updatedAt`, so the table is what was observed, not a
promise. Because a finished check is invisible to the probe, a repo is only
skipped while its webhook is switched on and subscribed to the check or status
events, since that webhook refreshes the repo on its own. Set up is not
"delivering": if deliveries stop arriving, a skipped repo's checks stay stale
until the next periodic full pass, which is the real bound (six refreshes at
most). A repo with no such webhook (missing, switched off, or without those
events) always counts as changed.

Security advisories and the latest release live on the main-branch row, which
a skipped repo keeps from its last fetch. Nothing the probe reads moves when
an advisory is published, and a release may not move the push time. A webhook
with the `dependabot_alert` and `release` events refreshes the repo when either
happens; if a delivery is lost, both can lag by up to six refreshes on a
skipped repo. A Forgejo row's latest release comes from the stored releases
list instead, which is read again after each full pass.

A full pass also asks GitHub for every open issue, not only the ones changed
since the last read. Deleting or renaming a label, or deleting a milestone, may
not move any issue's update time (unconfirmed against real GitHub), so this is
what takes it off the rows if no webhook says so. An incremental refresh of a
changed repo still asks only for the changed ones. The batched query costs the
same, since GitHub prices it by the number of items it may return. The extra
cost is for a repo with more than 50 open issues: one more read of that repo,
which fetches its pull requests again as well as its issues, plus a request for
each further page, on every full pass. If that read fails, the rows already
held stay up, provided their count still matches, and the repo is left unread:
its read time doesn't move and no stamp is recorded, so the next refresh tries
again.

Always a full pass:

- the first refresh after a start that has nothing saved to
  [catch up from](#catching-up-after-a-restart);
- every sixth refresh that fetched anything, as a safety net for a change the
  probe can't see;
- a refresh you ask for with Refresh now, and any refresh while you have one
  pending;
- a refresh where the probe itself failed.

### Catching up after a restart

The probe's answer for each repo is saved in the database with that repo's saved
rows, in the same row, so the two can't disagree. When the server starts, its
first scheduled refresh probes the account and reads only the repos that moved.
Nothing is listed or read for the rest.

A saved answer is used only when all of this holds. Otherwise the repo is read.

- The saved board was last read an hour ago or less. With an older one, every
  repo is read.
- The repo itself was read three hours ago or less, so restarting often can't
  put a read off forever.
- The same token or App installation saved it.
- The repo's webhook is still confirmed, as for any skipped repo.
- Its saved CI has nothing left to finish. Every pull request passed or has no
  checks, none has checks still to come or waits for approval, and the main
  branch passed, with nothing left running, waiting or held, or has none.
  Anything running, failed, cancelled or unknown is
  read again, since a check that finished or was rerun while the server was
  down moves nothing the probe reads. "No checks" on a change made in the ten
  minutes before the read doesn't count as settled.
- The earlier run read the repo whole. A failed or partial read saves no answer.

One known gap: a main branch that reads "none" can have a run still queued, with
no check to show for it. That repo can be skipped, and the run shows at the next
full pass.

What this can miss: a rerun or a scheduled run on a commit that had passed, a
new advisory or a release, if it happened while the server was down. Those show
at the next full pass, at the latest the sixth refresh. After an upgrade, a repo
that wasn't read again also lacks any field the new version added until then.

Forgejo has no such probe here, so a Forgejo account is read in full at every
refresh. So is a GitHub account with no webhook set up.

The webhook check still runs for a skipped repo, as the same conditional
request it always was, so a repo that loses its webhook is noticed and fetched
next time. The issues "changed since" marker advances per repo, only for repos
actually fetched, so a skipped repo's issues are never missed.

The probe also runs on a full pass, because the answers have to be taken
before the fetch to be sure a change made during it is seen next time. It is
about two points a page of 100 repos, so skipping it would not be worth the
risk. It also raises what the dashboard counts a refresh as costing, which
the reserve for your own actions is sized from, by the probe's two points a
page.

Cost. The probe costs 2 GraphQL points per page of 100 repos, so an account of
a few hundred repos pays a handful of points and a handful of requests. A
refresh where nothing changed is that, plus the webhook checks. A refresh where
a few repos changed adds one batched query per 20 changed repos. Tests pin the
call counts, so an unchanged account makes no per-repo query.

## Hidden pull requests

A pull request you hide is left out of the periodic refresh. On Forgejo
the refresh still reads each repo's pull request list, which says whether it is
open, but makes none of the reads that cost a request per pull request: reviews,
the combined status, Actions runs, the jobs of a live run, the merge timeline. The
row keeps the checks and review it last had, and takes what the list says
anyway (title, labels, head). A pull request hidden before the dashboard ever
read it has only what the list says.

Webhooks are unchanged and keep a hidden pull request current. A pull request
that closes or merges still leaves the list, and its hide is forgotten. Restoring
one reads its repo again at once, and a hide that runs out is read in full on the
next refresh. GitHub reads a repo's pull requests in one batched query, so
skipping them there saves little and the GitHub refresh reads them as before.

A repo with no webhook can't keep a hidden pull request current: its row stays as
of the last read until you restore it.

## Merging a stack

A merge-stack job spends requests only when it acts: a read of the
member it is at, then a merge, then a retarget of its child. The pull request
read is one request. The board is used before the forge wherever it can be
trusted: a row of the member's own head and branch says, when its checks run,
that they do, and then the job reads the member's checks not at all and looks
again without a request. Whether auto-merge is on is never taken from a row:
GitHub's pull request read says it, and Forgejo's timeline is read each time
the job looks at a member, one request more. A row that
says the checks passed is never taken, because it may be of a run that began
before the base moved, so the job reads the checks itself and the answer is
pending until the runs are against the new base. While a member's checks run
the job looks again when a publish of the snapshot changes that member's row,
which costs no request of its own, and otherwise every five minutes. Per live
job that is at most one look per row change, and one per five minutes without
one: two requests on GitHub (the pull request and the checks) and three on
Forgejo (adding the timeline). Checks that don't finish in two hours end the
job. When a forge says it is rate limited the job
records "Rate limited" and the reset time, and sends nothing until the reset
(five minutes after the failure when the forge gave no reset). A forge that
fails on its own side is left for a minute. The job doesn't loop on a limit.

## The Milestones overview

Asking for the milestones list reads from the store. The one exception is
Forgejo, which sends no event for a milestone being closed, edited or deleted:
each Forgejo repository whose list was read 90 seconds ago or longer is read
again before the answer, one list request for each, at most four at once, in
the details class and held back with the rest of that class. Overlapping
requests share a read. An open page asks every minute, so a repository costs
about one request every two minutes while someone watches the page, and none
otherwise. GitHub is never read for it.

## Reading the releases and milestones lists again

Both lists are read once for each repository and then follow webhook
deliveries. GitHub doesn't send a failed delivery again, so each GitHub
repository's lists are also read again once the last read is six hours old,
whatever deliveries arrived since. A release or milestone deleted without a
delivery leaves the list within six hours and five minutes, the time between
passes. A budget hold or a failing read makes that longer, and a failing read is
tried again on every pass.

For each GitHub repository this costs, four times a day:

- one REST request for each 100 releases;
- one GraphQL request, 2 points, for each 100 milestones.

With 50 repositories of under 100 each, that is about 8 REST requests and 17
GraphQL points an hour. The reads are in the details class. The first pass after
upgrading reads each list once, on either forge, because older databases hold no
read time of this kind.

Forgejo milestones are read again after an hour, as above, and Forgejo releases
after each full pass.

## A milestone's issues

Opening a milestone's issue list reads one page for each repository, saved in
the details store, so a dialog that is open again reads the saved page first.
It then reads the forge again, unless the repository's webhook works and has
delivered nothing about its issues, pull requests or milestones since. That
second case costs no request. Forgejo has no such case, so it always reads.

- **GitHub** sends one GraphQL request for the milestone, its issue-only
  counts and the page of issues. It costs one point or so, and a page of 50
  stays within the query limits.
- **Forgejo** reads the milestone and a page of its issues, newest created
  first (`sort=latest`, which the SDK can't send, so the page is a direct
  request), then one one-item read for the state count the page does not give.
  The milestone is named by its title in `milestones=`, since Forgejo tries
  names before IDs; a title with a comma is sent as its ID. Those counts are
  kept for each milestone while its closed count is unchanged.
- **The poll** carries the same issue-only counts. On GitHub the repository
  query asks for `milestones(first:100)` with its counts nested, with no extra
  request. On Forgejo it reads the counts once for each milestone, kept the
  same way.
- **More than 100 milestones** on a GitHub repository are not all in that
  query, which asks for the first 100 and does not page. A milestone past them
  keeps its own open and closed counts, which include pull requests, and
  there is no extra request to correct them.

## Closed pull requests and issues

The dashboard keeps what closed in the last 90 days, pull requests and issues
in separate lists. `GET /api/v1/pull-requests/closed` and
`GET /api/v1/issues/closed` answer from those lists and never read a forge,
and so do their `/compact` forms, which carry the same items with less in each.
Each list is read from a forge when the server starts, then every 15 minutes
for what changed since. The lists live in memory, so a restart reads the whole
window again. With more than 10 repositories, each first reads the last two
days of all of them, so today is there early.

For pull requests:

- **GitHub** has no "changed since" filter on pull requests. The dashboard
  reads the closed and merged ones of each repository, most recently updated
  first, and stops at the first one updated before the time it wants. One
  GraphQL request covers up to 20 repositories. The first read asks for pages
  of 100, about one point for each repository and each further 100 pull
  requests. A later read asks for pages of 20: 20 quiet repositories are one
  request of about 4 points.
- **Forgejo** takes one request for each repository and each 50 results, and a
  repository where nothing changed is one request.
- **A webhook delivery** that says a pull request closed adds it at once, and
  one that says it reopened takes it off. Neither costs a request, and neither
  moves where the next read starts.

## What you can do

- **Install the GitHub App** rather than rely on your linked account alone. An
  installation has its own budget. Your linked account still posts the
  `@dependabot` commands.
- **Track fewer repositories.** Each one adds to every refresh.
- **Keep the webhooks working.** A webhook delivery refreshes only the repo that
  changed, which costs far less than a full refresh. A burst of deliveries for one
  repo, which is what a push sends, is merged into one refresh that runs 2
  seconds after the last of them (never more than 5 seconds after the first).
  A repo is also refreshed at most once every 30 seconds this way, which is
  how often the page polls anyway. CI sends events for a repo over tens of
  seconds, so without that limit each one cost a refresh. Events inside the
  30 seconds are not lost: one refresh follows when it is up and reads all of
  them.
  With working webhooks the full refresh is a safety net, and it runs four
  times less often on its own (80 minutes at the default) while every repo has
  a healthy webhook and every forge's last fetch worked. A repo the forge could
  not fully fetch keeps the shorter wait too. See [Webhooks](webhooks.md).
- **Wait.** The reset time is in the live status details and the header. The page
  recovers by itself, with no reload.
