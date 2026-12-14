# Rate limits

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
and the dashboard takes the reset time from it (see
[Pull request actions](pull-request-actions.md)). Because Forgejo reports no
budget, the severity grades, the banners and the back-off below apply to GitHub
only. A refresh the proxy refuses keeps the last data, and the next scheduled
refresh tries again.

## Why a budget runs out

- **A shared credential.** A personal access token acts as your GitHub
  account, so its budget is the account's. Anything else acting as that account
  spends the same budget: your own use of `gh`, other tools, scripts, CI. A
  [linked GitHub account](configuration.md#github-account-sign-in) is the same:
  its user token reads from your budget when no installation exists, and the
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
- **Refreshing often.** Each full refresh spends budget. `REFRESH_INTERVAL` sets
  how often it runs (see [Configuration](configuration.md)). While every tracked
  repo has a healthy webhook the wait is four times that, up to 2 hours, so 80
  minutes at the default of 20. It is `REFRESH_INTERVAL` again when no webhook
  path is configured, no repos are tracked yet, a repo has no hook or its hook
  check failed, or you can't manage hooks on a repo (such an account keeps the
  shorter wait). It is also `REFRESH_INTERVAL` when a forge's last fetch failed
  or it has not reported, or a repo could not be fully fetched. A repo that has
  failed to fetch for three times `REFRESH_INTERVAL` of clock time, counted from
  its first failed fetch, counts as failing for good, and stops holding the short
  wait, so one broken repo (a pull-request list that is gone, an empty repo, a
  token without the scope) doesn't cost every other repo the saving. Its row in
  Settings, Repositories then reads "Still failing since". A webhook-driven
  refresh that fetches a stale repo clears the mark, which also ends its hold,
  unless its default branch read failed, since that row is still the old one;
  the CI poll fetches no issues and leaves it. The count belongs to the full
  refresh, so a webhook refresh doesn't restart it: only a full refresh that
  fetches the repo does. A restart forgets how long a repo has been failing, so
  the count starts again. One forge being down keeps the shorter wait for all of
  them, even a forge whose repos are all covered, until it answers again. The
  same goes for the saved snapshot a restart starts from, until a refresh has
  reached the forge.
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
archived](webhooks.md#deliveries-that-fetch-nothing), unless the budget is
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
the one with the least left. The exception is comments: with a personal token
saved, every issue and pull request comment goes out with it and spends that
token's budget. With none saved, `@dependabot` commands go out as your linked
GitHub account and spend its budget, because Dependabot ignores commands from
an App. An installation is still the
better choice when a token is shared, because the polling, the largest cost, no
longer draws on the shared budget.
Setup is in [GitHub App support](configuration.md#github-app-support).

Without a token the dashboard reads a username's public repositories over REST,
one request after another, and GitHub limits those requests per address instead
of per account (see [Accounts](accounts.md#credentials)). The limit is small:
[GitHub's REST limits page](https://docs.github.com/en/rest/using-the-rest-api/rate-limits-for-the-rest-api)
gives 60 requests an hour without a credential. So a token suits any account with
more than a few repositories. When that limit (or any other error) stops the
read of a repository's pull requests or issues, the dashboard keeps that
repository's last rows and marks it stale, as it does with a token, instead of
showing it as having nothing open.

One refresh without a token costs:

- one request for each 100 repositories, to list them
- two for each repository, for its open pull requests and its open issues, and
  one more for every further 100 of either. Forks and archived repositories are
  listed but not read, so they don't add these two
- for each open pull request, one for its check runs and one for its commit
  statuses, and one more for every further 100 check runs

The statuses are read beside the check runs, so a failed status can't hide
behind runs that passed. A pull request with a failed check run skips that read,
because no status can change its row. So the read adds at most one request for
each open pull request with check runs. Four repositories with one open pull
request each, none with a failed check run, cost 17 requests a refresh: 1 for
the list, 8 for the repositories, 4 for check runs, and 4 for statuses. A
cancelled run can cost more (see
[Replaced cancelled runs](#replaced-cancelled-runs)).

Background refreshes also keep [a reserve](#a-reserve-for-your-own-actions),
which is half of a budget this small. So that example fits one background
refresh in each hourly window, where 13 requests, the cost without the statuses,
fit two. After one refresh of 17, 43 requests are left, and another would cross
the reserve of 30. The same holds for any refresh of 15 requests or more, when
nothing else spends the budget and no answer comes back free as unchanged (304).

If GitHub refuses the status read, a row whose check runs are running or
cancelled keeps that state. One whose runs all passed shows no CI state instead
of a pass.

## What the dashboard shows

For GitHub, the server reports each budget's numbers and the page grades them
against its own clock:

| Severity   | Meaning                    | What you see                                                                |
| ---------- | -------------------------- | --------------------------------------------------------------------------- |
| `ok`       | At least 20% left.         | Nothing on the overview, and a green gauge on the Insights page.            |
| `warning`  | Under 20% left.            | The count and reset under the forge pill, and an amber gauge. No banner.    |
| `low`      | Under 5% left.             | A red gauge, and the banner "Rate limit running low" with the count left.   |
| `exceeded` | Nothing left, reset ahead. | A red gauge that says "Rate limit exceeded", and a banner with a countdown. |

Each gauge on the Insights page reads "N of M left" ("points left" for
GraphQL), with the time the budget resets, or "within a minute".

What stops at `exceeded` depends on the budget, as the next paragraph says.

Once the reset time has passed a spent budget stops counting as exceeded, even
before the next refresh confirms it.
A `low` row goes away at its reset time too.

GitHub can refuse a read while a budget is low but not at zero. The banner then
says the rate limit is reached and when it resets, not that the forge is
unreachable, and no `low` banner repeats it. Once the reset has passed it says the
limit has reset. With no spent or low budget to show, it makes no claim either
way and keeps the status page link.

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

The controls that can't work aren't drawn, a **Why?** under the banner explains
the limit, and **What still works** lists what you can still do. Other forges
are unaffected. At the reset the page reads the dashboard again, and the
controls come back with a toast. See
[Pull request actions](pull-request-actions.md) for the details.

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
fresh measurement against GitHub; the baseline table below is the measured
reference.

You can queue Update branch, `Dependabot: Rebase` and `Renovate: Rebase`
while a forge is limited. They run after the reset, when the pull request still
needs them, and Merge, Close and Cancel run can't be queued: after the reset
the run may be a different one, started by a newer push, and a cancel can't be
undone. See
[Pull request actions](pull-request-actions.md) for what happens to a queued
action.

## Checks panel with no check yet

The checks panel of a GitHub pull request whose head has no check run, no held
workflow and no failed-to-start workflow yet still reads the base branch's
required checks, so it lists each one as "Not reported", as the row does. That
is the branch protection read and the rulesets read, two REST requests. A
token that can't read branch protection (it needs admin) makes a third, the
branch summary read, which names the same required checks to anyone who can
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

Without a token there's no GraphQL, and the same case costs several REST requests
for each such pull request at every refresh: a list of the head's finished
workflow runs, and while jobs are still going, the lists of its queued and
running runs plus one job list for each of those runs. They go through the
conditional cache, but they're sent again at each refresh, and without a
credential GitHub may charge for them.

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
first poll after a restart, when the list picks another commit than the row did,
and without a token. A commit with no check run reads its statuses as it always
did. The request goes through the conditional cache.

A default branch's list looks through the newest 10 commits for the first with
checks, since a release bot's `[skip ci]` commit has none. When the newest
commit has checks, the list costs 3 REST requests: the commits, then its check
runs and statuses. When it has none, one GraphQL read says which of the 10 have
a check rollup, and only those are read. A branch whose only checked commit is
the tenth costs 7 requests, one GraphQL read costing 1 point and 6 REST, where
it cost 22 REST. A commit that landed after the commits were read is not in
that answer, so it is read like before. Without a token the GraphQL read is not
made. If it fails, each commit is asked in turn as before, and a gateway error
or dropped connection adds a short retry delay first.

A checks list also names each check's workflow. A run says it, except in a
workflow that sets `run-name:`, where the run carries only that title. A
scheduled or hand-started run looks the same when its title is the workflow's
name. For those the list reads the workflow itself, one request for each, and
keeps the name until a restart or a settings save. The Main branches row and Forgejo
cost nothing extra.

The skip trusts the last rollup the server saw. A status posted on a commit that
had none is left out of its list until a poll or a webhook refresh has counted
it.

## Conditional requests

Every REST read the dashboard sends to GitHub goes through one cache. The first
answer is kept with its `ETag`. The next request for the same URL sends it back
as `If-None-Match`, and if nothing changed GitHub answers `304 Not Modified`.
The dashboard counts it under `notModified` and serves the kept body, so the
rest of the code never sees the difference. GitHub documents that such a reply
doesn't count against the REST limit, in its
[REST API best practices](https://docs.github.com/en/rest/using-the-rest-api/best-practices-for-using-the-rest-api#use-conditional-requests-if-appropriate).
We haven't verified that: our measurements read only the dashboard's own
counters, not GitHub's remaining budget
([details](#a-repeated-webhook-check)). The same page says a `304` is only
free when the request is authorized, so the public-repository mode, which sends
no credential, may still be charged.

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

### Calls by source file

Each row below is one source file with its number of REST `GET` call sites. A
test reads this table and fails when a file's count differs from the source, so
a new read can't skip the question of whether it can be conditional.

| File | Calls | Reads | Conditional |

| `internal/github/branch_rules.go`           | 1   | The rules that apply to a branch (rulesets), one request per page of 100, for the up-to-date rule, the required checks and the linear history check                                                                                                                                                                                                           | Yes                                          |
| ------------------------------------------- | --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------- |
| `internal/github/app_identity.go`           | 1   | The app itself (`GET /app`), signed with its private key, once per save of a GitHub App entered by hand, and for the server's own App on a status read, at most once an hour after a success and once a minute after a failure                                                                                                                                | Yes, cached per App; a save is a user action |
| `internal/github/cancel_run.go`             | 3   | The queued and the running workflow runs of a commit, then the jobs of each, only while a check is running, and the completed runs, only when a finished job names a run not yet known                                                                                                                                                                        | Yes                                          |
| `internal/github/client.go`                 | 19  | Hooks, repository, pull requests, files, issues, commits, check runs, statuses, runs, branch protection and rules, jobs, and installation and user repository lists                                                                                                                                                                                           | Yes, all but the job log download            |
| `internal/github/commit_statuses.go`        | 1   | The commit statuses of a commit, for the checks list                                                                                                                                                                                                                                                                                                          | Yes                                          |
| `internal/github/dependabot_ack.go`         | 2   | Comments and comment reactions                                                                                                                                                                                                                                                                                                                                | Yes                                          |
| `internal/github/job_log.go`                | 2   | One job's log, then its download                                                                                                                                                                                                                                                                                                                              | No, a log is never cached                    |
| `internal/github/pull_request_body.go`      | 1   | One pull request                                                                                                                                                                                                                                                                                                                                              | Yes                                          |
| `internal/github/pull_request_retarget.go`  | 1   | One pull request, for the branch it targets                                                                                                                                                                                                                                                                                                                   | Yes                                          |
| `internal/github/required_checks.go`        | 2   | Check runs and statuses, for its required checks, each list read 10 pages of 100 at most: past that the answer is unknown, GitHub's rollup stands and the commit is read again next time. Without admin rights on the repository it also reads the branch, built by hand and so not counted here. The same branch read runs before a merged branch is deleted | Yes                                          |
| `internal/github/stack_member.go`           | 1   | One pull request. Its checks are read through the shared checks read in `client.go`, which the job skips when the pull request is merged, closed, conflicting or has auto-merge on, or the board already says its checks run                                                                                                                                  | Yes                                          |
| `internal/github/rerun.go`                  | 2   | One pull request, commits, check runs, one job                                                                                                                                                                                                                                                                                                                | Yes                                          |
| `internal/github/up_to_date_rule.go`        | 1   | A base branch's required status checks and the rules that apply to it (rulesets), for the up-to-date rule, once per branch while a pull request is behind                                                                                                                                                                                                     | Yes                                          |
| `internal/github/workflow_name.go`          | 1   | One workflow's name, for a checks list holding a run whose name is its title, once per workflow while the client lives                                                                                                                                                                                                                                        | Yes                                          |
| `internal/forgejo/advisories.go`            | 3   | The repository's file tree, one call per 1000 files up to five, a slashed default branch's commit, and each lock file (at most 20)                                                                                                                                                                                                                            | No, Forgejo sends no ETag                    |
| `internal/forgejo/advisory_list.go`         | 1   | The repository, for its default branch, when a kept list has aged out or a refresh is asked for                                                                                                                                                                                                                                                               | No, Forgejo sends no ETag                    |
| `internal/forgejo/cancel_run.go`            | 1   | The Actions runs of a commit, for the row, the pipeline dialog and a rerun                                                                                                                                                                                                                                                                                    | No, Forgejo sends no ETag                    |
| `internal/forgejo/client.go`                | 16  | Hooks, repositories, pull requests, issues, labels, reviews, statuses, Actions runs and jobs, protection                                                                                                                                                                                                                                                      | No, Forgejo sends no ETag                    |
| `internal/forgejo/closed_issues.go`         | 1   | One closed-issues page per repository, from a time on: the whole window on the first read, then only what changed. The read follows every page                                                                                                                                                                                                                | No, Forgejo sends no ETag                    |
| `internal/forgejo/issue_details.go`         | 2   | One issue and its timeline: a request per 50 events and an empty page to end on, the first 10 pages of 50 events at most. The thread reads share `pull_request_details.go`                                                                                                                                                                                    | No, Forgejo sends no ETag                    |
| `internal/forgejo/job_log.go`               | 1   | One job's log                                                                                                                                                                                                                                                                                                                                                 | No, Forgejo sends no ETag                    |
| `internal/forgejo/job_times.go`             | 1   | One job, for its attempt and when its steps started and stopped (see below)                                                                                                                                                                                                                                                                                   | No, Forgejo sends no ETag                    |
| `internal/forgejo/main_branch.go`           | 3   | Repository, Actions runs, one commit                                                                                                                                                                                                                                                                                                                          | No, Forgejo sends no ETag                    |
| `internal/forgejo/milestone_issues.go`      | 3   | The milestone, a page of its issues, and a one-item read for the state count the page does not give                                                                                                                                                                                                                                                           | No, Forgejo sends no ETag                    |
| `internal/forgejo/outgoing_references.go`   | 1   | One issue or pull request for each item the text of a thread names, at most 20                                                                                                                                                                                                                                                                                | No, Forgejo sends no ETag                    |
| `internal/forgejo/pull_request_body.go`     | 1   | One pull request                                                                                                                                                                                                                                                                                                                                              | No, Forgejo sends no ETag                    |
| `internal/forgejo/pull_request_details.go`  | 4   | Pull request, comments, reactions                                                                                                                                                                                                                                                                                                                             | No, Forgejo sends no ETag                    |
| `internal/forgejo/pull_request_retarget.go` | 1   | One pull request, for the branch it targets                                                                                                                                                                                                                                                                                                                   | No, Forgejo sends no ETag                    |
| `internal/forgejo/rerun.go`                 | 1   | One pull request                                                                                                                                                                                                                                                                                                                                              | No, Forgejo sends no ETag                    |
| `internal/forgejo/scheduled_merge.go`       | 1   | Issue timeline                                                                                                                                                                                                                                                                                                                                                | No, Forgejo sends no ETag                    |
| `internal/forgejo/settled_stop.go`          | 1   | A default-branch run listed as running whose jobs have all finished, for when it stopped (see below)                                                                                                                                                                                                                                                          | No, Forgejo sends no ETag                    |
| `internal/forgejo/stack_member.go`          | 1   | One pull request. The checks read is the one a refresh makes, and whether auto-merge is on is `scheduled_merge.go`'s timeline read, made only when the board doesn't know                                                                                                                                                                                     | No, Forgejo sends no ETag                    |
| `internal/forgejo/up_to_date_rule.go`       | 1   | The repository's branch protections, for the up-to-date rule, once per branch while a pull request is behind                                                                                                                                                                                                                                                  | No, Forgejo sends no ETag                    |
| `internal/forgejo/pending_checks.go`        | 1   | The repository's branch protections, for the required checks nothing has reported, once per branch every five minutes, only for a pull request whose statuses all passed                                                                                                                                                                                      | No, Forgejo sends no ETag                    |

### Reads that are not conditional

Creating a GitHub App from GitHub's manifest flow makes two calls that are not
reads and so are not in the table: the exchange of the temporary code
(`POST /app-manifests/{code}/conversions`, sent with no credentials) and, when
the webhook was chosen, setting its address and secret (`PATCH
/app/hook/config`, signed as the new app). Each runs once per app created, on
the owner's action (`internal/github/app_manifest.go`), and neither is cached.

The rule that a branch must be current before it merges (GitHub's `strict`
branch protection setting, Forgejo's "Block merge if the pull request is
outdated") is read only for a branch that has a behind pull request, and kept
per branch for five minutes, or one minute when it could not be read. A refresh
therefore costs no call per pull request, and none at all while nothing is
behind.

One Forgejo read sits outside the table: the instance's version, read in the
background on the first refresh for every Forgejo, to know whether it has a
rerun route (version 17 and later). It is kept while the instance has the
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

| Kind               | Cause                                                                                                                                                                                                                                                                                  |
| ------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `full`             | A refresh of the whole account.                                                                                                                                                                                                                                                        |
| `scoped_webhook`   | A refresh of one repo after a webhook delivery.                                                                                                                                                                                                                                        |
| `ci_poll`          | A poll of pull requests with a check still running, or a look for a rerun of a failed one.                                                                                                                                                                                             |
| `auto_merge_poll`  | A poll of pull requests with an armed auto-merge, none of them waiting on a check.                                                                                                                                                                                                     |
| `details`          | A pull request, issue, or check list you opened. A repeat open of a pull request or issue reads nothing when the kept read is `current` and the page skips the live read (GitHub only: [details](pull-request-pages.md#when-the-forge-cant-be-read)).                                  |
| `hook_maintenance` | Checking, adding, or upgrading webhooks.                                                                                                                                                                                                                                               |
| `advisories`       | Reading a repo's open Dependabot alerts, or on Forgejo its file tree and lock files, at most every 15 minutes per repo, and again on Refresh now. A failed read, or a first refusal, is tried again after 5. The same read keeps the list, so the dialog opens free until it ages out. |
| `user_action`      | A button you pressed, a queued action, or auto-merge and auto-update acting for you.                                                                                                                                                                                                   |
| `unknown`          | A request nobody tagged. That is a bug in the dashboard; please report it.                                                                                                                                                                                                             |

A few things to know when you read the numbers:

- The counts start at zero on every start. `since` says when counting began, so
  compare two readings taken some time apart, not one reading to a budget.
- A request that names no repo, such as listing an account's repos, has an empty
  `repo`. A GitHub full refresh is one query for every repo, so it shows under
  the empty repo too.
- Rows are matched to the credentials you saved. A GitHub App installation id
  is a number you type in, so if you save another account's installation id you
  see that installation's counts. Tokens can't be matched this way without
  knowing them.
- The credential is a label, `app:<installation id>`, `token:<short hash>` or
  `public:<username>`. It holds no secret. Two accounts that connect the same
  token share a row, because they share a budget.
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

## Baseline: what each kind of refresh costs today

This is the reference to compare a change against: what each kind of request
cost before the dashboard was made cheaper. Read it as a fixture baseline rather
than as a 30 or more repo account. No account of that size was available, so the
numbers come from the account that owns the project's end-to-end fixture
repository (`alrayyes/forge-dashboard-e2e-fixture`, 18 open pull requests when
measured). That account is not only the fixture, though. The dashboard tracked
**56 repositories** for it, with 27 open pull requests across 3 of them and 89
open issues.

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

- The 28 REST requests of the first refresh are one on each of 22 repos and 6
  on the fixture repo. The forced refresh that followed made none, so they are
  a cost of the first refresh after a start, not of every refresh. The
  counters don't say what each request read.
- A full refresh on GitHub is the same 5 GraphQL requests and 606 points each
  time at 56 repos. The 606 points were charged by 3 of the 5 requests (202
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
   save a GitHub token in Settings, and wait for the first refresh. That is
   the first-refresh row.
3. Press Refresh now once. That is the forced-refresh row.
4. Open one pull request and its checks, post one signed
   `pull_request` delivery to the webhook endpoint, and wait out two CI poll
   intervals.
5. Read `GET /api/v1/stats/forge-api` after each step.

This was a few minutes of use, not an hour, and one start, not several. The
counters reset on a start, so the first-refresh row is also what a restart
costs. The 56 repos are the whole account, so another account with the same
number of repos but different pull requests and issues differ, most of
all in the REST column.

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
skipped repo.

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

Cost, with a personal token. The probe measured 2 GraphQL points per page of
100 repos (112 repos on the measured account, 2 pages, so about 4 points and 2
requests). A refresh where nothing changed is that, plus the webhook checks.
Before this change the same account's full refresh was the 5 requests and 606
points of the [baseline](#baseline-what-each-kind-of-refresh-costs-today). A
refresh where a few repos changed adds one batched query per 20 changed repos.
The "after" figure for the probe is one measured query; the rest follows from
the call counts the tests pin (no per-repo query for an unchanged account),
not from a second full measurement.

## A repeated webhook check

Measured on 2026-10-21 against GitHub with a personal access token, as a
throwaway Go test against `github.com` rather than a running server. The test
wasn't kept, so the steps and versions follow. One
client, with an empty in-memory cache and no database, checked whether a
webhook exists on 3 repos of the same account (`forge-dashboard`,
`forge-dashboard-e2e-fixture` and `dotfiles`) and then did the same again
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
- **The REST fallback** counts the closed issues of each milestone with one
  search request (`/search/issues`, at 30 searches a minute, a budget of its
  own). The result is kept by repository and milestone while the closed
  count from the REST listing is unchanged, so a milestone that did not move
  is not searched again on the next poll.

## What you can do

- **Connect a GitHub App installation** instead of a token or a linked account,
  or give the token to the dashboard alone, so nothing else spends its budget.
  A saved token still posts every comment, and with none saved your linked
  account posts the `@dependabot` commands.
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
- **Wait.** The reset time is in the banner and the header. The page recovers by
  itself, with no reload.
