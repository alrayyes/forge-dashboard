# Architecture

How the pieces fit, on one page. The detail per package is in
[CONTRIBUTING.md](CONTRIBUTING.md#how-it-fits-together); the reasons behind the
big choices are in [the decision records](docs/adr/).

## The shape

```text
GitHub, Forgejo
      │  REST and GraphQL, one credential set
      ▼
internal/github, internal/forgejo      adapters: each forge's shape mapped to ours
      │  dashboard.Source
      ▼
internal/dashboard                     domain: the model, the rules, one Aggregator
      │  Service.Get (never waits on a forge)
      ▼
internal/api                           HTTP, written against api/openapi.yaml
      │  JSON, SSE, MCP
      ▼
web/ (SvelteKit, built into the binary)   the page; client libraries and agents use the same API
```

One Go binary serves all of it. `web/` builds to static files that
`internal/api` embeds, so a released binary needs nothing else.

## The parts

- **Workflow files** are read by `internal/workflowfile`, for both adapters:
  which workflows can be run by hand, and what each asks for.
- **Adapters** turn a forge's answer into `dashboard.PullRequest`, `Issue` and
  `Repo`. Nothing outside them knows what a GraphQL node looks like.
  They also read a webhook delivery: its signature and ID headers
  (`WebhookSignature`, `WebhookDelivery`) and its event name and payload
  (`ReadDelivery`, which answers with a `dashboard.Delivery`). The webhook
  handler verifies the signature and acts on that, and holds no header, event
  or payload names of either forge. Each adapter also declares how it handles
  every event it is sent (`webhook_events.go`), with the kinds of fact that name
  the rows it reaches. A test fails when a subscribed event has no declaration,
  and an undeclared delivery is fetched as an unread one and counted. Review,
  review thread and comment deliveries are read into facts naming their row;
  the repository is still fetched. Two things are shown from them: the time of a
  new comment in the conversation of a pull request or an issue, once that
  forge's comment times are proven, and for an issue its issue comments too
  (`internal/dashboard/fact_comment_shown.go`), and the decision of a review
  that asks for changes (see the verdicts below). A submitted
  review's verdict and a new comment's time are stated in the fact and
  remembered (one per pull request for each of verdict, review time and
  comment time, the later time winning). They are compared with the next
  complete read that began after them, with every agreement and difference
  counted (`internal/dashboard/fact_conversation.go`). Two opposite verdicts
  with the same time can't be ordered, so that pair is not compared. Forgejo
  states no time for a review, so its reviews are compared by verdict only.
  No comment on a diff is shown.
  A comment or review delivery also names the comment itself in the fact's
  `Comment`: its id, author, body, time and kind (a comment in the conversation,
  a comment on code, or a review's text), and whether it was created, edited, or
  deleted. GitHub and Forgejo both fill it. Forgejo sends no id or time with a
  review, so its review carries the author and text only. Nothing compares or
  shows this field. The conversation comments of each thread are held in memory
  from these facts (`internal/dashboard/held_thread.go`): a new one is added and
  a deleted one is taken out. A deleted one stays out, even if its creation is
  delivered again. When the read behind a dialog lists a whole thread, its ids,
  its count, and the author and text of each comment both sides have are set
  against the held ones, and each is recorded under the `commentList` kind with
  the field `commentIds`, `commentCount` or `commentBody`. The text is cut at
  the length a read cuts it before it is compared, and a difference is logged as
  the ids that differ, never the text. The read
  says nothing when the forge cut the list short, when the webhooks did not
  work, or when a gap in them has been seen since the server started. It also
  leaves out a comment written before the server started, and one written in the
  five seconds before the read began. An edit changes the text of a held comment
  and marks it edited. An edit of a comment that is not held, or a thread past
  1000 comments, means the list can't be shown whole. Once twenty comparisons of
  `commentList` have agreed on this connection and none differed, a thread is
  served from the held comments (`Aggregator.HeldComments`) in a kept-only read
  where nothing was kept. That also needs a working webhook with no gap since
  the server started, and an item opened after it started (the `created_at` of
  the delivery), since no comment before then was delivered. Otherwise the
  answer stays `partial` and the live read fills it.
  Once a forge's verdicts have been compared with a
  later read twenty times with no difference on this connection (a count
  of its own, apart from the review times), a submitted review that states a
  verdict also sets the `rechecking` flag of its pull request, the way a
  trusted check fact does, and the pull request is fetched as before. Requests
  for changes are also counted on their own. Once twenty of those have agreed
  with none that differed, one also sets the row's review decision from the
  delivery (`internal/dashboard/fact_verdict_shown.go`). It is kept for a day
  against a read begun before it, until its author approves or their review is
  dismissed. The newest verdict of each pull request is remembered for a day, so
  a request delivered late or again is not shown over it. A Forgejo review
  states no time, so those are taken in the order they arrive. An approval sets
  nothing on the row, since it doesn't state the decision. A review
  without a verdict (a comment-only review, a dismissal, an edit, a resolved
  thread) and a comment mark nothing. A thread opened again is compared with
  the open threads the next complete read counts, which should be at least one,
  under its own count; a thread resolved before then takes it back. Once that
  count is proven, a reopened thread marks the pull request, and a row that
  counts no open thread counts one from the delivery
  (`internal/dashboard/fact_thread_shown.go`), never more. A new
  comment on an issue is compared the same way, with the update time the next
  complete read lists for that issue: it should be no earlier than the comment
  (`internal/dashboard/fact_issue_comment.go`). The number says whether a
  comment is on a pull request or an issue, so a comment waits for a read that
  listed both the repository's pull requests and its issues. Comments on issues
  are counted under a kind of their own, apart from comments on pull requests,
  and the newest one compared for each issue is kept for a day so a delivery
  sent twice is counted once. A read with no update time for the issue, or
  that no longer lists it, says nothing to compare. A GitHub release published
  as a full one (not a draft, pre-release, edit or deletion) states its tag and
  publish time the same way: one is remembered per repository, the later time
  winning, and compared with the latest release of the next complete read
  (`internal/dashboard/fact_release.go`). A read with no latest release says
  nothing to compare, and a differing tag is counted rather than treated as a
  fault, since an older line's release can be published after a newer one.
  The release compared last per repository is kept a day, so GitHub's
  second delivery of one publish, or an older release, isn't counted again;
  a copy after that day is compared as new.
  A GitHub release deleted after it was published as a full one (a deleted
  draft or pre-release states nothing, as it was never the latest) states its
  tag and the time its release was published, since a deletion carries none of
  its own. It is a fact kind of its own, `releaseRemoved`, with its own count,
  and is compared with the same read: the latest release must no longer be
  that tag (`internal/dashboard/fact_release_removed.go`). It is remembered
  only if the board showed that tag as the repository's latest release when
  the delivery arrived: the deletion of any other release agrees with every
  read, so counting it would inflate the evidence. One removal per tag
  is remembered, and the one compared last per tag is kept a day against a
  second delivery. A removal and a publish of the same tag are ordered by the
  release's time: the later release is the one the tag names now, so a
  removal of an older release is dropped. At the same time they are one
  release, published and then deleted, so the removal stands and the publish
  is dropped. A removal of a newer release than the publish, or a publish
  with no time, can't be ordered, so neither is compared and both wait for a
  read that began after both, and a copy of either arriving after that read
  isn't compared alone. A publish still waiting only says the release was
  published, not that it was the latest, so a removal at the same time stands
  (and the publish is dropped) only if the board's row shows no other latest:
  with another latest the removal is dropped and the publish is compared as
  before. A removal of a tag whose release states no publish time states
  nothing, and a read with no latest release says nothing to compare. A tag
  made again
  after its release was deleted shows as a counted difference, not a fault.
  Unpublishing a release is not read: its payload isn't confirmed yet.
  A GitHub Dependabot alert states its number, when it changed and, when just
  opened, its severity. One statement per alert is remembered, the later time
  winning, and compared with the next complete read: at least one open
  advisory, the worst no milder than the alert
  (`internal/dashboard/fact_advisory.go`). A closed alert is remembered only
  to order a late opening, and compares nothing; a read with no advisories, or
  only a partial none, says nothing to compare. An alert closed after it was
  opened and before the read makes a legitimate difference, so a counted
  difference is a thing to look at, not yet a fault. The statement compared
  last per alert is kept a day so a redelivery isn't counted again.
  A GitHub branch protection rule states its name, when it changed and, while
  its required checks are enforced, whether it asks for a branch up to date
  with its base. That is compared with what the pull requests based on that
  branch say in the next complete read (`BaseRequiresUpToDate`,
  `internal/dashboard/fact_rule.go`). A deleted rule, one whose checks are
  not enforced, a name with a wildcard, and a read that has no answer (only a
  pull request that is behind carries one) say nothing to compare. One
  statement per rule is remembered and kept a day once compared, as for alerts.
  Once the connection's count of a removed release, alert or rule
  kind has twenty agreements and no difference, a fact of it that states what
  was compared marks the rows it reaches as rechecking (the main branch row, or
  the pull requests on the rule's base) and has them read, and sets nothing
  else (`Fact.statesComparable`, `internal/dashboard/fact.go`).
  The one exception is a GitHub release (`internal/dashboard/fact_release_shown.go`).
  Once its release count is proven the same way, a release published as a full
  one, with its tag, publish time and address, is shown on the repository's
  main branch row from the delivery, and no read of the repository follows. The
  row's count of unreleased commits is then unknown until a read answers it. It
  is shown only if it is the one release waiting for its repository and not in
  doubt (two at one time, or deleted since), and no earlier than the one shown
  before. It is held for a day, so a read begun before the delivery can't take
  it back; a read begun after decides. A push sets no commit on any row, as
  showing a pushed tip was dropped: once proven, it marks the pull requests of
  its branch as being rechecked and has them read. Alerts,
  protection rules, rulesets and repository changes are counted too. A kind the
  record hasn't proven changes and marks nothing; a proven alert, rule or ruleset
  marks rows as being rechecked and has them read.
  A ruleset delivery carries the whole ruleset, but it is one of several things
  that can require an up-to-date branch. So it states only that requirement, for
  the branches it names outright, and is counted as a kind of its own
  (`internal/dashboard/fact_rule.go`).
  A repository row holds its `visibility` (`public`, `private` or `internal`,
  read from the forge's listing). A GitHub `repository` delivery with the
  action `publicized` or `privatized` becomes a visibility fact, naming the
  visibility the action says (a body saying `internal` refines a
  privatization; a body that contradicts the action states nothing) and the
  repository's `updated_at`. It is remembered, one per repository with the
  later time winning and two answers at one time dropped unseen, and compared
  with the repository row of the next complete read of the forge that began
  after it (`internal/dashboard/fact_visibility.go`). A scoped read lists no
  repository row and never answers for it, and a read whose row has no
  visibility says nothing to compare. A pair at one time is answered only by a
  read that began after both statements. Repositories are matched by the name
  as the forge gives it, which GitHub spells the same in a delivery and in its
  listing. `private` and `internal` count as one class, because a
  privatization that says no more states `private` and the listing may say
  `internal`. The comparison is counted under its own kind per forge. Once 20
  comparisons of a forge agreed and none differed on its connection's record,
  which is kept across restarts, a privatization also changes the row at once
  and holds against a full read begun before it; a delivery that makes one
  public never does, and two answers at one time leave the repository private
  until a read. The statement compared
  last per repository is kept a day so a redelivery isn't counted again, and so
  is a pair dropped unseen at one time: after a read has passed them, no
  statement of either side or any older is compared on its own. Forgejo sends
  no such delivery, so it states none.
  A GitHub `repository` delivery with the action `archived` states that the
  forge's listing will no longer have the repository, because archived ones
  aren't tracked. It is remembered, only for a repository the board lists, and
  compared with whether the next complete read of the forge that began after it
  still lists it (`internal/dashboard/fact_archive.go`). A scoped read never
  answers for it, nor does a read where a GitHub App installation failed and
  the repository is missing. A later `unarchived` delivery forgets it and states
  nothing of its own. Until the record proves a forge's archives, it changes no
  row, and the delivery still starts a full refresh, so it is recorded before
  that read begins. Once proven, it takes the repository's rows off at once and
  reads nothing; a later `unarchived` delivery lets reads bring them back. Both
  deliveries make GitHub's incremental refresh forget the repository, and so
  does each full read while it is held off. The read that brings it back
  fetches it whole, rather than keeping rows the board no longer has. The
  other repository deliveries state nothing to compare.
  An edit of a pull request's or an issue's title is remembered the same way
  (`internal/dashboard/fact_title.go`). A GitHub or Forgejo `pull_request` or
  `issues` delivery with the action `edited` whose `changes` name the title
  also becomes a title fact, naming the new title and the subject's
  `updated_at`; a delivery with no title or no time states none. Pull requests
  and issues are separate kinds, each counted apart and kept in a list of its
  own, and a title is set only against the row of its own kind, forge,
  repository and number. The next complete read that began after it
  compares it, and a read that doesn't list the row (it was closed) or gives
  it no title says nothing to compare. A pull request's title needs the pull
  requests and the branch read, an issue's only the issues. A scoped read
  answers for the listings it read. Ordering, two answers at one time and the
  day a compared statement is kept are as for visibilities. The comparison is
  counted per forge under its own kind. Until twenty comparisons of that forge
  and kind have agreed and none differed, the row's title comes from the next
  read alone. From then on the delivery also changes the title of the row at
  once, and a read that began before the delivery can't take the title back,
  for up to a day. A delivery with no time, one older than the row or than one
  still to be compared, and one no newer than a title already shown or compared
  change nothing. Of two different titles at one time the second is not shown,
  and the first is no longer kept against reads. The delivery has
  the row fetched either way, and a read that began after it decides. A read
  that began after one delivery but saw a later edit, whose delivery arrives
  after that read is applied, compares the earlier title against the newer one:
  a counted difference, which stops titles of that kind being shown.
  Pushes, releases, removed releases, advisory
  alerts, branch rules, visibilities, titles, pull request states (closed,
  merged and reopened), issue states (closed and reopened) and conversation
  facts each keep at most a thousand pending, so a burst of one never evicts
  another.
- **Forge capabilities** are one `dashboard.ForgeCapabilities` value per forge
  (`internal/dashboard/forge_capabilities.go`): who manages auto-merge
  (`autoMergeManager`: `app`, `forge` or
  `unknown`, an open list), whether check
  results arrive by webhook, which logs the forge serves, where
  advisories come from and what that source is called
  (`advisorySourceLabel`), its status page, its label and short label
  (`shortLabel`, empty when unknown), which badge tone it takes
  (`badgeTone`: a fixed set, `none` when it has no tone, `unknown` when the
  server has no answer), its brand mark (`brandMark`: a logo slug, null when
  it has none), and (server-side only, not in the API) whether its check
  results arrive by webhook, whether a `@dependabot` comment does anything,
  its rate-limit docs link, how it spells an issue reference, its pull request
  path segment, how its bot logins are spelled and which bot profile pages
  exist, so `dashboard.ProfileURL` has no forge branch. Each forge's health in the
  dashboard and Main branches answers carries it as `capabilities`, so a
  client asks what a forge
  can do instead of testing its name, and the web pages read a forge's label
  from it, and the mark the same way. The advisory pages name the source
  with `advisorySourceLabel` and compare it with no literal; an empty label
  shows no name and is never read as no advisories. `Forge.Valid()` and
  `dashboard.Forges()` answer from this table
  (a test fails if the display order and the table disagree), so request
  checks and forge lists need no edit for a new forge. Adding a forge means
  filling in this value and the order list, besides its adapter.
  The request budgets are also answered per forge: each forge's health carries
  `rateLimits`, a list of named budgets (`graphql`, `rest`) with limit,
  remaining, reset time and the forge's help link, worked out by
  `dashboard.RateLimitBudgets` when the health is marshalled. The page reads
  only that list.
  The Insights page reads the same list. The older `rateLimitGraphQL` and
  `rateLimitREST` fields are gone from the API; the server keeps them
  in memory only. The GraphQL budget also
  carries `pollCost`: `known` with the points the last call was charged, or
  `unknown` when no cost was read, never zero points. The forge-API stats
  `budgets` list the same `rateLimits` per forge.
  The two log abilities are also answered per check, so a client needn't read
  them: `dashboard.WithLog` puts `logAvailable` (`available`, `unavailable`
  or `unknown`, never `unavailable` for an answer the server lacks) and, for
  a failed job whose list carries no excerpt, `excerptUrl` on each check.
  Likewise a pull request found by its bare number carries its own `url` in
  the issue details (`dashboard.PullRequestURL`, from the forge's path
  segment), so a client builds no address; it is left out when the board holds
  nothing to say where the forge's web UI lives. Image hosts and the signed
  attachment prefix are not moved yet: the page still reads them, and the
  server's image checks stay as they are.
- **A pull request says whether a run waits for approval** as
  `runAwaitingApproval` (`waiting`, `not_waiting` or `unknown`,
  `dashboard.ApprovalWait`), read from the forge's rollup for the head commit.
  `unknown` is sent when the rollup was of an earlier commit or was not read,
  and is never `not_waiting`; Forgejo, which has no held runs, says
  `not_waiting`. The page reads it through one tolerant parser, not a
  capability flag.
- **The aggregator** refreshes the instance's one snapshot in the
  background, so a request reads the last good snapshot and never blocks on a
  forge. A webhook from a forge refreshes one repo early, or just the rows its
  facts reach (`targeted_fetch.go`) when all can be named. Between refreshes
  the CI poll (`ci_poll.go`) reads unfinished pull requests, waiting longer
  while they read the same. Where a forge sends no check webhook and has no
  request limit, repositories with unfinished jobs, on a pull request or the
  default branch, instead take turns while the dashboard is in use, up to a
  per-forge number of reads each tick (`job_poll.go`).
  Every refresh changes the snapshot through one pure function, `apply` in
  `internal/dashboard/apply.go`, which is given what was read and the time and
  asks no forge, store or clock. News from an event or an action is meant to
  arrive the same way, as a `Fact` (`internal/dashboard/fact.go`): plain data in
  no forge's words, which says what to fetch again and removes what merged or
  closed. The GitHub and Forgejo adapters send a fact for each pull request and
  issue delivery, which closes or restores a row and shows nothing else yet. GitHub
  also sends one for a release, an advisory alert, a branch rule, a ruleset and
  a repository change: each names the rows it reaches. A kind the record hasn't
  proven isn't shown, so the refetch still happens. A proven one is applied
  as described above: a release is shown on its row and an archive takes the
  repository off, neither with a read. A privatization sets the repository
  row's visibility, which a repository made public never does. Alerts, branch
  rules and rulesets mark their rows and have them read.
  Both also translate a push into a fact that names the commit the branch now
  points at. It sets no row: the tip is remembered, and compared with the next
  complete read that began after it, with every agreement and difference
  counted (`internal/dashboard/fact_compare.go`). Nothing shows a push's tip,
  and the fetch a push causes happens as before. Once a forge's pushes
  compared with a pull request's head have agreed twenty times with no difference
  on this connection (a separate count from the pushes compared with the
  main branch row, which say nothing of a head; a push counts once however many
  pull requests have its branch as their head), a push that names a commit
  also sets the `rechecking` flag of the pull requests that have the branch as
  their head in the same repository, the way a trusted check fact does. A push
  is also compared with the commit each pull request's base branch is at, a
  server-side field of the row. Those comparisons are counted apart from the
  heads, once per push, and after twenty agreements with no difference a push
  marks the pull requests that have the branch as their base, forks included.
  A delivery that closes, merges or reopens a pull request is also kept the same
  way (`internal/dashboard/fact_pull_request_state.go`): the next complete read
  that began after it is compared, with a closed or merged pull request expected
  to be missing from that read and a reopened one expected to be listed. The
  comparison shows and changes nothing. Taking the row off the board, and
  holding it off until a read stops listing it, is the separate settle path
  (`settleFromDelivery`). It runs once, as the delivery arrives: the refresh the
  delivery starts only reads those facts to name the rows to fetch, so one that
  runs late cannot take off a row that has since reopened. A state already
  compared is remembered, so a delivery
  sent twice is counted once; the facts carry no time, so the newest arrival is
  taken as the newest state.
  An issue that a delivery closes or reopens is kept and compared the same way
  (`internal/dashboard/fact_issue_state.go`), with its own pending class and its
  own record of what was compared, so a burst of issue states evicts neither
  the waiting nor the compared pull request states, and the reverse. It waits
  on the repository's issue listing alone (`issuesCompleteFor`), not on the
  pull request or branch read.
  A label added to or removed from a pull request or an issue is kept and
  compared the same way (`internal/dashboard/fact_labels.go`). The delivery
  states the whole set the subject carries after the change, and the next
  complete read that began after it should list the row with that set (order
  and duplicates ignored). Forgejo's clear-all delivery states the empty set,
  since its body can still list the cleared labels. Pull requests and issues
  each have their own pending
  class and record of what was compared. Two statements of one subject at the
  same time that differ are remembered unseen, since neither can be told to be
  the newer one. Once the record proves a forge's label sets of that kind (twenty
  agreeing comparisons, none that differed) the row is relabelled from the
  delivery (`internal/dashboard/fact_labels_shown.go`), as a title is: a
  statement with no time, or no newer than the row, one already shown or
  compared, or one still to be compared, changes nothing, and a read that began
  before it doesn't take it back. A row holds each label's colour, so only a
  statement that gives one for every name is shown (GitHub's deliveries do;
  Forgejo's wait for real ones). GitHub reads at most 20 labels of a row, so a
  row with more can compare as different with nothing wrong.
  A check fact for a commit no row has yet is held, for a day at most and at
  most 512 at once (`maxHeldFacts`): a busy repository whose pull requests
  aren't stored would otherwise grow the list until the next full read. Past
  the cap the oldest goes, which costs only a shortcut, since a full read names
  the commit's row itself. Holding one is amortised constant
  time: the facts already held are copied only when one is removed or the
  list outgrows its array.
  The domain package may not import a forge adapter or an HTTP package, and the
  linter fails the build if it does.
  A GitHub `check_run` delivery also gives a `CheckFact`
  (`internal/dashboard/check_fact.go`): the commit, who reports it, the check's
  name, the run and attempt and how far it got. The aggregator only keeps these
  for a day, the newest state per check, and sets them against the next read of
  that pull request's checks. It records each disagreement, and counts the reads
  that agreed, once per fact, and those that differed, once per fact too. A job's
  page address doesn't always name the attempt, so where either side leaves it
  out, the same job id means the same attempt, and only a read of that attempt
  agrees or counts as a difference. A rerun is a new job, so the greater job id
  is the newer fact. Two jobs of one name share that one fact, so the one not kept
  counts as dropped, and that commit's checks list is not patched from what is
  left. A
  `status` delivery gives a fact too, compared only with a listed commit status
  and never counted towards trust. A forge's check facts are trusted once twenty
  reads have agreed and none of the same attempt has differed. The counts
  that decide trust are the ones reported: one record per forge connection,
  saved in the database under its credential label
  (`fact_tally.go`, `settings/fact_count.go`). A restart keeps it, another
  connection or a changed comparison rule (`comparisonRevisions`) starts from
  zero. Until then, they show nothing. Once trusted, a fact that names a
  stored pull request's head commit sets its `rechecking` flag and has that pull
  request fetched (`check_fact_rechecking.go`); the counts, CI and merge state
  are never set from it, as a row holds counts and not the checks behind them.
  A main branch row whose tip the fact names is marked and fetched the same way,
  and only a read of that row ends its mark.
  The CI pill draws the flag as a quiet cue and keeps its values
  (`isRechecking` in `web/src/lib/ui/ci-pill-model.ts`).
  A rerun, cancel or reopen the forge accepted from this app arms the same reads
  and sets the same flag with no fact behind it (`action_reread.go`).
- **A linked issue's state** is a fact the server sends (`state` on each
  closing and refs entry: `open`, `closed` or `unknown`) and the page decides
  how to draw. `web/src/lib/data/issue-state.ts` holds that decision: only `closed`
  strikes a pill through, adds the word "closed" and says it in the accessible
  name. `unknown` means the state was not read, so it draws like `open`.
- **The API** is `api/openapi.yaml`, written first, and reviewed as the design.
  Go tests validate the handlers against it, and the client libraries are
  generated from it.
- **The toolbar's forge health** is `web/src/lib/features/forge-health/`:
  `ForgeHealthBar.svelte` draws the chips and the one live region that says each
  forge's state, whose words are `health-announcement.ts`.
  A forge that is down has no banner: the live status details
  (`LiveDetails.svelte`, worded by `live-details.ts`) carry its cause, the
  incident on its status page, how much is older data, the facts of the last
  failed refresh, the sign-in button and Retry. `EarlierDataNotice.svelte`
  draws the one notice about marked rows for every forge that is down or
  starting, told what by `notice-forges.ts`. `rate-limit-banner.ts` works out
  the alerts for a
  spent or low request budget, which lock the rows and re-enable them at the
  reset; the live status details (`live-details.ts`) word them.
  `ErrorBanner.svelte` draws the banner for a failed
  read or write, told its words and what Retry does (`error-banner.ts`); a
  `calm` message, such as the server's restarting event, draws as a status in
  neutral colours; its element id and button word can be set, so the layout's
  Reload prompt reuses it. `lib/data/updating.ts` decides when the board says
  "Updating. Back in a moment.", "Starting up. Back in a moment." or
  "Restarting. Back in a moment.": the restarting event or a `stopping`
  status (Restarting), a
  `starting` status (Starting up), a read of the dashboard that got no answer
  or a 502, 503 or 504, or `firstRefreshDone: false` on a snapshot (Updating).
  `updating-banner.ts` holds that state for the page. `service-status.ts` and
  `service-status.svelte.ts` read `GET /api/v1/status` and keep the phase and
  the release the page loaded with; the `(app)` layout shows the Reload prompt
  when a later answer names another release. Then no
  forge is named (the banner for a forge that is down waits for the first
  refresh), the last data stays and row actions are paused. A restart that
  starts from the saved snapshot sends the flag as true, so only the first two
  can show it. A read that keeps failing is an outage, not a restart: after
  three failed reads in a row, or 60 s since the first, the board shows the real
  error with Retry and its actions open. `nextReadRun` keeps that run: a read
  that works, or fails with a real error, ends it. An answer that is not a 502,
  503 or 504, or that is not JSON, is a real error at once.
  `rate-limit-reset.ts` holds the timer that lifts the rate limit locks at the
  reset time and reads the snapshot again; the page tells it what to redraw.
- **The filter bar** is moving to `web/src/lib/features/filters/`. The note
  under it for saved picks the page doesn't offer is `HeldPicks.svelte`, on the
  dashboard and Insights alike: it keeps a line while its pick is held, and
  finds the focus again itself after a Clear. `AutoMergeSegment.svelte` is the
  Any, On or Off choice, drawn once in the bar and once in the phone sheet.
  `TitleSearch.svelte` is the title box with its slash hint, clear button and
  list of titles; the page fills the list and wires the button and the slash
  key. `ActiveFilters.svelte` is the phone's chips for what is filtered, and
  `active-filters.ts` what each says and clears; the page redraws them only when
  what they show changes, and says how to clear its controls.
  `lib/ui/filter-sheet.ts` is that sheet: it moves the controls into it and
  back, and writes the counts the page gives it. `lib/data/title-rule.ts` is the
  Issues page's "Hide titles matching (regex)" rule: it bounds a pattern's cost
  and matches a title against it. `lib/data/pill-groups.ts` is the quick filter
  pills, the groups they sit in (forge, CI, merge, review), their labels, and
  reading and setting a group's pick; `lib/data/shared-filter-state.ts` is the
  shape of the saved picks. `matching.ts` is what a set of filters lets through
  and which of them exclude a row; `offers.ts` is the choices each control lists
  and which controls are worth drawing over the rows in view. `persistence.ts`
  is what the filters remember: the cookie, the copy saved on the server, the
  picks held aside because the page doesn't offer them, and the keys the user
  touched since the page loaded. They share their state, so it is one module
  with one instance. A saved filter in an old format (the CI status, the single
  quick pill, an author as a bare login) is not converted: it reads as the
  defaults and is not saved back. `filters.ts` is now only the compatibility
  entry that re-exports all of this, so callers and tests keep their imports.
  `lib/ui/SortSelect.svelte`, `GroupSelect.svelte` and `DateFilters.svelte` are
  the sort, grouping, Created and Updated selects, and `list-controls.ts`
  (`drawListControls`) shows or hides them over the rows in view and hands focus
  on from one that hides. The rest of the bar's controls are still the page's.
- **A link to an issue or pull request of a tracked repository opens here.**
  `in-app-links.ts` is the one rule, applied to every plain click nothing else
  handled; `popup-links.ts` opens the item on the list pages, and the Main
  branches and release history pages wire it themselves with `catchItemLinks`.
  The link keeps its forge address, so a middle or modified click still goes
  there. A link that means to leave says so with `data-forge-link`.
- **The dialog that shows an item's details** is
  `web/src/lib/dialogs/PullRequestDetailsDialog.svelte`, moving piece by piece into
  `web/src/lib/features/details/`. The image viewer is the first out:
  `ImageViewer.svelte` owns its own `<dialog>`, the image it shows and where
  focus goes back to. The dialog catches a plain click on an embedded image
  (`imageOpener` in `image-viewer.ts` says which link counts) and calls its
  `show`, and calls its `close` when it closes itself.
  The header is the second: `DetailsHeader.svelte` words the forge, repository,
  number, title, status and filer from what the dialog hands it, adopts the
  row's own status nodes (`adopt` in `header.ts`), and calls `onClose` from its
  Close button. The dialog still decides the state word and the byline.
  `RelatedBand.svelte` and `RelatedPills.svelte` draw what an item is linked
  to, and the modules for release notes, title code spans, patches, references
  and broken images sit in the same folder.
  The description and the comments are the last two: `DetailsDescription.svelte`
  draws the description, or a release's notes, and `DetailsComments.svelte` the
  conversation. Both take the loaded details and the rendered HTML from the
  dialog, which owns the one reaction list on show (so Escape can dismiss it
  first) and the avatars that failed to load. They share `DetailsSection`
  (heading and spacing), `DetailsMarkdown` (the rendered text and its styles)
  and `DetailsReactions` (the thumbs pills).
  Opening an item from an address, a pill or a link is `following.ts`
  (`createFollowing`), which the dashboard page wires to its dialog, board and
  search. The Related band of a pull request's dialog is `pull-related.ts`,
  and `following.ts` hands it out. The CI pill of a linked pull request comes
  from `features/rows/row-chips.ts`, the rules a row's own pill follows.
  What a row waits on, and the timer that turns an unknown merge status into a
  late one, is `features/rows/row-waits.ts`. Which button a row draws in its
  action column, and beside Merge, is `features/rows/row-action-cell.ts`.
  The comment pill is `features/rows/ReviewPill.svelte`: it shows the open
  thread count where the forge reports one and the comment total otherwise,
  and draws 28px with a 44px target on a phone from a pseudo-element.
- **What holds a list update back** while the reader types, scrolls, hovers or
  has a dialog open is `web/src/lib/board-holds.ts`.
- **How the board gets its snapshots** is `web/src/lib/board-reads.ts`
  (`createBoardReads`): it makes the feed below, applies what arrives, runs the
  forced refreshes and holds the drafts toggle.
- **The dialog on a board row** is
  `web/src/lib/features/details/board-dialog.ts` (`createBoardDialog`): it
  opens it, redraws its footer as the pull request changes and offers Reopen
  after a Close. The page hands it the buttons other features draw.
  `web/src/lib/page/wire-details-dialog.ts` (`wireDetailsDialog`) is where the
  page wires it: the cells of the footer, the header, the rerun requests, the
  follower that keeps an open dialog in step with the snapshot, and
  `createFollowing`. It says which of them opens, redraws or reloads which; the
  page passes the rest as functions read when used.
  `web/src/lib/page/wire-details-adapters.ts` (`createDetailsPage`) builds that
  argument: which page function each cell, offer, lock and redraw reads, with
  what the page makes later passed as one function read at each call.
  `web/src/lib/page/wire-rows-adapters.ts` (`createRowsBoardsPage`) does the
  same for the rows, filters and boards wiring: values made earlier pass
  through, and the page's own state and the filter bar made after the boards are
  read at each call.
  `web/src/lib/page/wire-filter-adapters.ts` (`createFilterSurfacePage`) does it
  for the filter bar wiring: it takes the rows wiring's result and the values
  made before it, reads the view at each call, and draws what it writes.
  `web/src/lib/page/wire-snapshot-adapters.ts` (`createSnapshotWiring`) does the
  same for the snapshot wiring, reading the view and the pause when a snapshot
  is applied.
- **Mounting the page** runs `startDashboard` in `Dashboard.svelte`. It makes
  each part, hands it what it needs and returns what stops them.
- **Leaving the page** aborts the dashboard's `leaving` signal. Whatever
  listens on the document, the window or `document.fonts`, watches the DOM or
  holds a timer stops on it. `tests/dashboard-teardown.spec.ts` visits each
  view three times and counts what is left.
- **The dashboard page's data** lives under `web/src/lib/data/`.
  `dashboard-feed.ts` does the reading: the first read, the poll at the pace the
  server advises, and the stream. Each answer goes to one handler,
  `DashboardStore.apply` in `dashboard-store.svelte.ts`, which writes the store
  the page draws from. The stream's `subject` and `board` events are folded into
  the snapshot in hand by `subject-events.ts`, so one change reaches the store
  as one changed row. `row-holds.ts` decides which of those rows the board
  shows now and which wait until nothing is being disturbed. Whether the mouse,
  pen or finger holds the lists still is `lib/ui/pointer-hold.ts`, and keeping
  the scroll position and focus across a redraw is
  `lib/features/rows/keep-place.ts`.
  `stable-rows.ts` orders the rows (last activity, created, repo) and diffs
  what is shown against what the server last sent; `filters.ts` still
  re-exports it. `filterable-item.ts` names the fields a row is filtered by,
  and `row-matching.ts` is what the quick filters, the auto-merge and refs
  choices and the Blocked chip read from them. The row chips and actions use
  both, and `filters.ts` re-exports them too. `repo-ref.ts` is how a repo is
  told apart (`repoKey`) and what a repo group header reads of it.
- **Hiding one pull request** is `web/src/lib/features/hidden-pulls/`: the
  header's "N hidden" (plain text at 0, else a toggle button,
  `HiddenToggle.svelte`, `aria-pressed`),
  the status line with its Undo and the group of hidden ones above the main
  list under a "Hidden (N)" heading (`HiddenPanel.svelte`), which follows the
  page's sort and filters through `lib/hidden-list-lens.ts` (a feature may not
  import the filters feature), and the state and
  requests behind both (`hidden-pulls.svelte.ts`). What goes in the footer
  of the details dialog is `footer.ts`: the two Hide buttons, and for a hidden
  pull request its Restore. The page hands it the count, the read that follows a
  hide, the open details dialog and how to open a pull request from the list.
- **The changelog** is `web/src/lib/features/changelog/`: reading the release
  files (`changelog-feed.ts`), drawing their notes and references, and
  `WhatChanged.svelte`, the card the app frame shows when a newer release is
  served. The page is `routes/(app)/changelog/`, with its component tests.
- **The Insights feature** is `web/src/lib/features/insights/`: the cards and
  charts, and the counts, age buckets and count links behind them
  (`insights.ts`). The page is `routes/(app)/insights/`, with its component
  tests and the unit tests that need another feature too.
- **The Branches page's Scheduled runs and Deployments tabs** are
  `web/src/lib/features/scheduled-runs/` and `web/src/lib/features/deployments/`.
  The page loads the Deployments panel when its tab is first shown, through
  `loadDeploymentsPanel` in the feature's `index.ts`: a dynamic import of the
  index itself moved enough code between chunks to break the changelog page's
  first-load budget. What "Needs you" shares with them stays in `lib`: `ApprovalAsk.svelte`,
  `RunScheduledDialog.svelte`, `scheduled-hand-run.svelte.ts` and
  `scheduled-rerun.svelte.ts`. The test that starts a run by hand on one page
  and reads it on the other is beside the route.
- **Settings' Integrations group** is `web/src/lib/features/integrations/`:
  the API tokens card (`IntegrationsSection.svelte`), which the page only shows
  or hides.
- **Parts two features need** sit below both: the empty state in `lib/ui`, the
  restart retry and the age choices in `lib/data`. A feature that draws rows is
  handed them by the page that mounts it.
- **The audit log** is `web/src/lib/features/audit-log/`: the list and its
  filters, the event dialog and the queries behind them. The page is
  `routes/(app)/audit-log/`. It opens the pull request and pipeline modals
  from `lib/dialogs/`. `lib/text-field.component.ts` mounts its
  target field beside the filters title search, so it sits outside both.
- **The settings page** draws its sections from `web/src/lib/features/settings/`
  (navigation, Display, Issues, pull request behaviour, install help and
  Repositories). The page is `routes/(app)/settings/`, and the component tests
  that mount it sit beside it.
- **The Milestones page and dialog** are `web/src/lib/features/milestones/`.
  `lib/milestone-dialog.ts` stays above it: the chips and rows that open the
  dialog load it from there, and it hands the dialog its row builders.
- **The Releases board** is `web/src/lib/features/releases/`: the board and its
  published list. `releases-view.ts` and `releases-state.svelte.ts` stay in
  `lib`, since the rows and the board wiring read them too.
- **The Branches page's own parts** are `web/src/lib/features/main-branches/`:
  the advisories dialog and notice, a branch's marks and rerun, and its stream.
  `lib/main-branches.ts` stays in `lib`, since other features read it.
- **The app frame** is `web/src/lib/shell/`: the header's account menu and
  nav pills, the bottom nav, the footer, the error page and the text page the
  legal and help pages share. Shell may read a feature through its
  `index.ts`; no feature imports shell. `lib/session-state.svelte.ts` and
  `lib/data/install-prompt.svelte.ts` stay out of it, since features read the
  first and Settings' install help, due to become a feature, reads the second.
  Component tests that mount a route sit beside the route.
- **The shared modals** are `web/src/lib/dialogs/`: the pull request and
  pipeline modals, which several features open, and what only they use. Code
  outside reads the folder through its `index.ts`. The two exceptions are the
  lazy `import()` of a modal's own file, which keeps it out of the first load
  of a page, and the `dialog-axe.ts` test helper, which the index never
  re-exports. `data` and `ui` import nothing from it.
- **The dashboard page** is `web/src/lib/page/`: `Dashboard.svelte`, its
  `wire-*` files and what only they use, with their tests and the
  `pipeline-run-output-harness.ts` component tests share. Routes import its
  files directly: it has no `index.ts`, since one would put the dashboard into
  every page that reads any of it. Component tests that mount a route sit
  beside the route.
- **The Account page** (`routes/(app)/account/`) puts three cards together:
  who is signed in and the linked accounts (`lib/SignedInCard.svelte` and
  `lib/LinkedAccounts.svelte`, built from `features/connections/`), and
  the passkeys (`PasskeysCard.svelte` and `webauthn.ts`, from
  `features/integrations/`). `connections/account.ts` says when there is only
  one way in. Those two cards stay out of the feature:
  the login page reads its `index.ts`, and their styles would take that
  stylesheet past Vite's inline limit, so it would block the first paint. The
  card styles it shares with Settings are `lib/ui/CardStyles.svelte`.
- **The dashboard's rows** are moving to `web/src/lib/features/rows/`. The
  contents of an issue row are one component, and so are a pull request row's.
  Each list is one keyed list, `IssueList.svelte` and `PullList.svelte`: the
  page says what it holds, and a row that stays keeps its element. The list
  keeps the focus through a draw: a moved row gets it back, and a row drawn
  anew in or out of a stack gets it by id or link (`keep-focus.ts`). The row
  draws its own queue button (`QueueButton.svelte`), Merge with its confirm step
  (`MergeButton.svelte`), Close (`CloseButton.svelte`, until it is armed), all
  three of which the footer of the details dialog draws too, from the same
  offers, through `footer-buttons.ts` (which prints the reason of a locked
  Merge beside it, since a hover bubble at the edge would clip), Renovate control
  (`RenovateButton.svelte`, a rebase request or its cancel), Dependabot control
  (`DependabotButton.svelte`, the rebase button with recreate in a menu, or the
  confirm step for recreate in place of both, which the footer draws too, one
  command to a button) and Update branch
  (`UpdateBranchButton.svelte`), the last five in the action bar or, for the
  Renovate and Dependabot controls, the status block's fix slot (Update branch
  is never there), from the words and requests the page offers, and keeps
  them through a draw. A row's other actions, Close's confirm step, a settled
  row's badge, a queued action's wait chip and any other fix button in the
  status block are still built by hand in the page, anew on every draw, and
  handed over to be put into the row. The page finds the focus on one of them
  again itself, as it does when the queue button and a Cancel take each
  other's place, or a Renovate request and its cancel change slot. What a list
  holds, in order (rows, whole
  stacks and groups), is worked out by `list-layout.ts`, which also finds the
  page holding a row, and `Stacks.pagesOf` splits it into pages. The Issues
  page's grouping by milestone is `milestone-groups.ts`, which merges same-named
  milestones; that pick is saved apart from the grouping by repository or forge,
  so it never replaces the Pull requests page's. A group's
  heading and the note under it are `GroupHeading.svelte`, and a stack's list is
  `StackGroup.svelte`, with a member's row in each item. The page buttons under
  a list are a component, `lib/ui/ListPager.svelte`: a button stays as the page
  changes, and focus moves only from one that goes disabled or leaves.
- **What the page needs but keeps no state for** sits beside the feature that
  uses it, so what is left in `Dashboard.svelte` reads or writes the page's own
  state: the wire types, pull request keys and the lookup of one the board
  leaves out in `lib/data/`; element and focus helpers in `lib/ui/dom.ts`; and
  each feature's values, requests and DOM helpers under `lib/features/`
  (`actions`, `details`, `filters`, `pipeline`, `queue`, `rows`), imported
  through the feature's `index.ts`. The row's wait chip is still built by the
  page: it reads the id prefix of the dialog, the actions in flight, and the live
  CI jobs.
- **What follows the live board.** An open dialog for an item's details, a
  pipeline, a milestone or a repository's advisories does: each takes the
  page's newest data and reads again only when the part it shows has moved, so
  an unchanged snapshot costs no forge call. A bulk confirmation (update all,
  rebase all, rerun all) is fixed on purpose: the user confirms exactly what
  they saw.
- **Auth and settings** (`internal/auth`, `internal/settings`) keep the one
  user, its passkeys, and its encrypted credentials in SQLite. A credential
  never reaches the browser. The GitHub App in effect is the one saved in the
  `github_app` table (secrets sealed with `ENCRYPTION_KEY`, write-only), or none:
  no environment variable configures one. `cmd/forge-dashboard` picks it at
  start-up and again whenever one is saved or removed, with no restart: the OAuth
  client is reconfigured, the sources are rebuilt on fresh caches, and the
  aggregator they replace is retired so a refresh still running writes nothing.
  A different app ID, or removing a saved app that couldn't be read, also
  revokes and forgets the old app's sign-in, client id and installations, in
  the same transaction that deletes the saved app.
  The sign-in and installations belong to one App ID, recorded in
  `github_app_binding` in that same transaction. At start-up
  `ReconcileGitHubApp` forgets them when the ID in effect differs, and on a
  first start keeps them and says so.
  `GET /api/v1/connections/github/app` reports which is in use, and `PUT`
  on the same path saves an app entered by hand: the server checks it with
  `GET /app` (the key signs a short-lived token, and the key itself never
  leaves the process) before anything is stored, then applies it as above.
  The board can also create the app with GitHub's manifest flow. `POST
.../github/app/manifest` builds the manifest from `RP_ORIGIN` alone and
  keeps a random, single-use, session-bound, one-hour state in memory (a
  restart costs one click). GitHub redirects the browser to `GET
.../github/app/created`, where the server exchanges the temporary code for
  the app, seals and saves it, and applies it as above. A webhook asked for
  on a public address gets the board's own secret afterwards, signed as the
  app; if that step fails the app stays and the redirect says `webhook=not_set`.
  A return to Settings also says `revoke=not_confirmed` or `not_tried` when a
  removed sign-in's grant may still stand.
  Settings shows it in `GitHubAppCard.svelte`
  (`web/src/lib/features/connections/`), which `GitHubConnection.svelte`
  mounts above the sign-in. It reads that status itself and removes a saved
  app with `DELETE`. With no app, `GitHubAppCreate.svelte` asks the board for
  the manifest (`POST .../github/app/manifest`) and posts it to GitHub from a
  form it builds on the document, since the card sits inside the settings
  form. Under it the card also offers the form that sends the `PUT` for an app
  entered by hand. Its checks and the wording of every answer are pure functions
  in `github-app.ts`; the server's answer decides which field to mark.
  The create flow follows only an address on `https://github.com`. The card also
  reads the way back's `error` and `webhook` query (`create-app.ts`). It reads
  `app_creation_failed`, `apply_failed` and `app_save_failed`, which only the
  app flow sends, and leaves the sign-in's `save_failed` and `invalid_state` to
  the sign-in. `app_invalid_state` lands on the setup page, not here.

### Push notifications

`internal/push` tells the owner's devices about what needs them. A browser
subscribes with the server's VAPID public key and `PUT`s the subscription to
`/api/v1/settings/notifications/subscription`. The sixteen choices (a main branch
goes red, it is green again, a review is requested, a security alert opens, a
run waits for approval, a scheduled run fails, a runner goes offline, a push
mirror starts failing, a deployment fails, your own pull request gets changes
requested, fails its checks or conflicts, a mention or assignment, an
account's included Actions use running low, a private vulnerability report, a
repository's access growing) apply to every device alike.
`GET` and `PUT` on `/api/v1/settings/notifications` read and save them. The
routes take a browser session only. `internal/settings` keeps the devices, the
choices and the key pair, with the private key sealed with `ENCRYPTION_KEY`.
The pair is made on first use.

Triggers hang off the recorder the default-branch tracking already has:
`cmd/forge-dashboard` records each status change as a server event, then hands
it to the service on its own goroutine, so a slow push service never holds up a
refresh. The service sends once when a branch stops passing and not again while
it stays red. Green-again carries the same tag, so it replaces the red
notification. That memory lives in the process: a branch already red when the
server comes up isn't announced. A notification holds a repository name and a
fixed sentence, never a commit, pull request or alert title. A push service
that answers 404 or 410 has dropped the subscription, so the board forgets it.
`RP_ORIGIN` is the VAPID subject. Review requests and security alerts hang off
the same read of the board: each refresh, webhook refresh, CI poll or late read
compares the rows it replaced with the rows it wrote. A reviewer newly asked
becomes a `ReviewRequest`. A repository whose default branch row holds more
open dependency advisories, or a worse worst one, becomes a `SecurityAlert`
(how many, and the severity when the row can tell). The rows must both carry a
known, whole answer, and the repository must have an earlier row, so the first
read after a start announces nothing. Code scanning and secret scanning alerts
are read live and never kept in a snapshot, so their trigger is the delivery:
one that says an alert was `created` (for code scanning, on the default branch)
carries its kind and number and nothing else. The process remembers which it
has told, so a redelivery or a second hook sends nothing more; after a restart a
redelivery is told again. A notice never carries a title, a description or any
text a forge sent: severity is one of four fixed words.

A scheduled run's trigger is its recorder. Webhook deliveries and the Forgejo
read hand each finished run to `cmd/forge-dashboard`, which records it and then
claims the workflow's failing streak in `internal/settings`. Only the first
claim of a streak answers, and it is kept with the streak, so a restart tells
nothing twice. A hidden streak, or a repository ignored for pull requests, is
claimed and not sent.

A rerun of a failed scheduled run takes the run's id from that store, never from
the request. `dashboard.ScheduledRerunOf` says from the stored run, the
workflow's state and the forge's health whether it can go ahead, and the rows,
the list and `POST /api/v1/scheduled-workflows/rerun-checks` all ask it. A
rerun keeps the run's id, so the recorder replaces the failure with its result.

One workflow's run history (`GET /api/v1/scheduled-workflows/runs`) is not
collected: a `ScheduleHistorian` reads it when asked. The `Aggregator` keeps
the answer in memory, and a `workflow_run` or Actions run delivery for that
workflow makes the next ask read it again. An answer with a run that isn't over
is read again after a minute.
[Forge request budget](docs/design/forge-request-budget.md) has the costs.

The list of every scheduled workflow is collected apart from that, so a
repository with no webhook is covered. Every five minutes
`Aggregator.CollectSchedules` reads the workflow files on the default branch of
each repository that isn't ignored for pull requests, then each scheduled
workflow's newest scheduled run, at the same request priority as other
background detail. A rate limit refusal ends the asking for that owner until
the next pass, and three repositories failing in a row ends it for the forge.
Unchanged files are not read again, and GitHub answers an unchanged listing
with a free 304. A repository with no scheduled workflow is left alone until
its default branch's newest commit changes, or for an hour on a forge that
doesn't name it. What was read is kept in `internal/settings`; a read that
fails, or is held back for the budget, marks the rows and keeps them. GitHub
lists a workflow's runs by the `schedule` event. Forgejo's list has no such
filter, so the newest 150 runs of the workflow are searched and an older one is
reported as out of reach. Neither forge gives the next run:
`internal/cronschedule` works it out when asked, with each forge's own `cron`
rules.

A missed run is worked out the same way, on each request, and nothing about it
is kept. The times due since the last scheduled run was made, and since the
workflow was seen with these lines, are counted up to the last read of that run,
so a run made after the read can't be reported as missing. The oldest must be
more than a day old at that read on GitHub, which starts scheduled runs hours
late and drops some ([GitHub's note](https://docs.github.com/en/actions/writing-workflows/choosing-when-your-workflow-runs/events-that-trigger-workflows#schedule)),
and two hours on Forgejo. The count stops at 1000. A rerun keeps
the run's creation time, so it doesn't count as the schedule starting again.

After each collection pass, the newest run by hand is read for workflows that
can be run by hand and are missed or have no scheduled run, and no others.
GitHub lists them by the `workflow_dispatch` event. On Forgejo the search stops
at the first run made before the miss. A failed read keeps what was there.

### Server events

`internal/serverevent` keeps a small, bounded log of what the server did, so the
owner can read what happened around a slow or refused moment. The access log
middleware records each request as one event: the route pattern (never the path
or query), the method (anything unusual folds into `OTHER`), status, duration
and the signed-in account or `anonymous`. No header, address, token or request
body is stored. A request that ended 4xx or 5xx with a JSON error body keeps
that body's `error` and `code` as the `response_message` and
`response_code` attributes. Only the first 4 KiB of the body is read, the text
is masked as a log line is, control characters become a space and each value is
cut to 200 bytes. A body that isn't a JSON object, or is longer, keeps nothing.
Of what a signed-in request named, the event keeps the forge, the
repository (only a value shaped like `owner/repo`) and, on a pull request or
issue route, the number. They are read from the query, the path or the first 64
KiB of the body, and never from an MCP call. Successful page and static-file
loads and the health probes are left out; a failed one is kept. A request
the browser cancelled, which a store reports as `context.Canceled` while the
request's own context is cancelled, is no failure of ours: it is logged at debug
and left out. A deadline running out, or a cancel the request's context doesn't
share, is still a 500 and an error. A client error
is a `warn` event. The exception is a first read from a dialog, sent with
`cached=true` to the pull request, issue and release routes and the pull
request checks: it asks for what is kept and goes on to read live when nothing
is. Its 404 is then a plain `info` event with no code. These four routes carry a
`cached` attribute, `true` or `false`, so a probe can be told from a live read.

Events go through a buffer with one writer, so recording never waits on the
database. When the buffer is full an event is dropped and counted. Rows older
than seven days, and rows past 100,000, are pruned. `SERVER_EVENTS_RETENTION`
and `SERVER_EVENTS_MAX_ROWS` change those two, up to 30 days and a million rows;
a value outside that stops the start.

Each MCP tool call is an event as well, so the owner can see what agents read:
the tool's name, who called it, how long it took and whether it was `done`,
`failed` or `refused`. A name the server doesn't serve is stored as `unknown`,
and no argument or result is kept. A refused call never reaches the MCP server,
so the handler in front of authentication reads the tool's name from the body.
It reads only for a refused request, at most 64 KiB and for two seconds; a body
past either bound is stored as a refused call, with `unknown` as the tool.

`GET /api/v1/server-events`, and the `get_server_events` MCP tool, read them
back a page at a time, the newest page first. A page's cursor holds time and row
id, so events sharing a millisecond are neither missed nor repeated. A
successful read over HTTP records no request event of its own.

Both take `initiator`, repeatable, to keep the events one kind of initiator
caused (`user` or an automation; `none` for events with no initiator). It is
refused together with `type=request`, which records none. Both also take
`repo`, to keep the events naming one repository, and `number` or `branch` to
narrow those to one pull request or issue, or to one branch. The name is matched
whole, ignoring ASCII case, on either forge. There is no index for either: the
store reads the attributes while it scans in time order, and the row limit
bounds that scan.

The audit log page's **By** filter, on the Forge actions tab only, sends
`initiator`. The choice "Anyone" sends nothing, "You" sends `user`, "Automation"
sends the four automation values (`auto_merge`, `auto_update_branch`,
`queued_action`, `merge_stack`) and "Server" sends `none`. It is kept in the
address as `by`, and the API requests tab has no such row.

Its **Target** filter, on both tabs, sends `repo`: a combobox of the tracked
repositories and the ones in the events on screen, where only a listed full
name can be chosen, so a partial name is never sent. It is kept in the address
as `repo`, and as `r_repo` on the API requests tab. It does not search by pull
request or issue number.

Every choice in those filters shows its count. The page asks `GET
/api/v1/server-events/facets` with the filters it has set, once per change, and
the server counts each filter's choices with the others applied and its own left
out. The page sums the levels, subjects and initiators into the pills: warnings
are `warn` plus `error`, a group sums its subjects, Automation sums its four
initiators. A choice with a count of 0 stays, dashed and can still be chosen. Target
lists only repositories with events, and ends with how many it left out. A
chosen value the other filters rule out stays pressed and says so. The phone's
sheet asks for the counts of its draft, so they follow the pills before "Show
results". The old counts stay on screen until the new ones arrive, and counts
that can't be read leave the pills plain. The 15-second poll adds rows without
asking again, so counts can run a little behind until the next change or refresh.

A live dashboard stream is two events: `opened`, then why it ended
(`client_gone`, `restarting`, `write_failed` or `closed`) with how long it was
open. Both carry the signed-in account and the stream's request id, and nothing
of what was sent. The request's own event still follows when the stream ends.

The buffer outlives the shutdown signal and writes what is left once the server
has stopped, so what open streams and last requests record is kept.

The server records its own start and end as `system` events with the build
version, so a restart is on record. A process that is killed records no end.

A dashboard answer still succeeds when one of the things it adds from the store
can't be read: hidden or ignored items, queued actions, auto-merge intents and
so on. Each of those is a `degraded` event naming the part and `failed`,
`timeout` or `invalid`, never the error's text. Every page load and live update
reads them again, so each part and outcome is recorded once every five minutes,
and the next event counts what was left out.

A write the server makes to a pull request with nobody clicking is an event
too: auto-merge, auto-update, a queued action and a merge-stack job. It names
the operation, the repository, the pull request and what did it, and says `done`
or `failed`. The forge's own error text is left out. A call cut off by the
server stopping is not recorded; one that times out is recorded as `failed`,
though the forge may have done it. A failure repeated on every refresh, and the
Renovate label added again while a pull request stays behind, are recorded once
an hour; a success in between lets the next failure through.

A default branch's rolled-up status is followed the same way, as it is written to
the board. When a read moves it, one `system` event with `branch_status` as its
subject records the repository, the branch, the status before and after, and
the source of the read: `webhook` (the scoped refresh a delivery asks for),
`poll` (the CI poll) or `refresh` (any other). A read that leaves the status
alone records nothing, and neither does a row's first read. The board refuses a
read that began before one it has already written. That is recorded too, as
`discarded`, with the dropped read's source and the source and time of the read
that stayed. The events hold names, statuses and times, never a check's name
or output. A full refresh records the same way, with source `refresh`: a
change when it moves the status, `discarded` when a newer scoped read already
wrote the row.

A merge a forge holds is followed from one published board to the next, with no
call to the forge. A `scheduled_merge` event records that it was seen scheduled,
pushed to, cancelled or merged, or that the pull request left the board without
saying which, as a merge only a refresh saw does. When checks have passed and
the forge still hasn't merged five minutes later, one `warn` event records the
head, the merge status and the check state, and the row's auto-merge status says
so. Nothing is repeated while nothing changes. The waits are held in memory, so
a restart starts them again.

A job-list read for the checks stream that takes the forge more than two
seconds is a `forge_call` event with `list_checks` as its subject and `slow` as
its code, with the duration, the forge, the repository, the kind and the pull
request number. The read has no time limit of its own, so this is how a dialog
that waited is tied to the forge call behind it.

A token of a linked account that can't be renewed is a `forge_call` event with
`token_refresh` as its subject, and a line in the server log with a redacted
reason. It names the forge, the step (asking for a new pair or storing it), the
status and OAuth error code, and whether the link was marked as needing a
sign-in. A refused or missing refresh token reads as `signin_expired`, which
makes the board ask for a sign-in, and a forge that can't be reached reads as
unreachable. The token's source hands the kind to the request it stops, so the
Forgejo client, the linked-user GitHub client and the installation reads all
report the same. The same failure is logged and kept once every five minutes,
since every request that wants the token tries again. A refresh that fails
after a sign-in stored a newer pair is neither logged nor kept: the request goes
on with the new one. Forgejo retires the old pair before a sign-in has stored
the new one, so a refresh that fails while a sign-in is under way waits for it
to end before it is judged.

A request stopped this way also carries `TokenNotRenewed` on its
`ClientError`, whatever the kind. Nothing was asked of the forge, so auto-merge,
merge stacks, automatic branch updates and webhook upkeep go by that and try
again rather than record a refusal.

What is decided about automation without writing to a forge is recorded as
`automation`, whether the server decided it or a request to arm, cancel or queue
did, so "why didn't it merge?" has an answer: the app-held auto-merge being
armed or cleared and why, a queued action skipped, postponed or given up, and a
merge stack that stopped or waits out its forge. A change the server couldn't
save is one as well. It holds fixed words only. A wait or a failure that the
refresh or a retry would repeat is recorded once an hour, and at once when it
comes back after clearing up.

Each webhook delivery is an event too, so a stale board can be traced to what
the forge sent: accepted, ignored or refused, and why. It keeps the method and
status, the forge, the event name, the delivery id, the request id and, for a
delivery that is kept, the repository's name. A public App lets anyone install
it, so the name is left out for an installation the account doesn't have. The
event and id headers aren't signed, so a value of an unexpected shape is
dropped. The handler marks the request once it records the delivery, and the
middleware then adds no `request` event: one row per delivery, refused ones
included, so a flood of them doesn't push out the log twice as fast.

A webhook the server can't check during a refresh, create, bring up to date or
give a new secret is a `webhook` event as well, with `hook` as its subject. It
names the forge, the repository, the operation and the kind of error, and says
`unavailable`, `refused` or `failed`. So is storage the pass that maintains the
hooks can't use: loading the webhook credentials, or reading or saving the
record of which secret the hooks carry. That one names no forge and no
repository. The error's text is left out. The same failure, with the same
outcome and kind of error, is recorded once an hour, however often it is tried,
and a success in between lets the next one through. A call cut off by the
server stopping, or by the deadline of a refresh, is not recorded.

Signing in and setting up are events too (`auth`): the step, its outcome and the
provider, with the account (or `anonymous`) and the request id where the step
has them. A 5xx answer is recorded as `error`, any other failure as `warn`. No
code, state, token, credential id or address is kept. The request id can be the
caller's own `X-Request-Id`, kept as for any request. Everything but a success
is recorded once every five minutes for each step, provider and outcome, and the
next event counts what was left out. An anonymous request that left one of these
events gets no `request` event.

The same middleware tags each request with a request id, sends it back in the
`X-Request-Id` header on every answer, errors included, and repeats it as
`request_id` on the request's log line. A caller's own id is kept only when it
is short and plain. The page can print it with the facts of a failure, so the
owner can find that line.

A 5xx line also says why. A handler answers 500 through `serverError`, which keeps
the wrapped error for the line's `error` field, next to the route and the
repository, forge and pull request number the request named. A recovered panic
is logged with its stack and the same route and repository. Secrets are masked
in all of it: query strings, URL credentials, bearer values and token shapes.

An exception the page catches (SvelteKit's `handleError`, a `window` `error`
or `unhandledrejection`) is sent to `POST /api/v1/client-errors`, which logs one
`warn` line, `client exception`: the message, first frame, route, release and
the `failed_request_id` of the last 5xx answer the page saw, next to the report's
own `request_id`. It takes a signed-in browser session only, a 4 KiB body, and
5 reports at once then one every 30 seconds per client address, counted apart
from the sign-in limit. The page scrubs the text, the server masks it again,
joins it onto one line and cuts it to the spec's lengths, and the call does not
count as use of the dashboard. The page sends at most 5 a session and never the
same exception twice.

### Offline runner watch

Neither forge sends a webhook when a runner goes offline, so the dashboard asks.
`RunnerWatch` (`internal/dashboard/runner_watch.go`) keeps, in memory, what the
last reads of each followed repository's runners saw. The answer is
`GET /api/v1/offline-runners`, for a signed-in session only. It is never part of
a snapshot and is not stored, so a restart starts from nothing. The page asks
about once a minute while it is open and visible, and each call is a read of the
watch, not of the forge.

A repository is asked at most once a minute, a few at a time, so a second call in
that minute, or a reload, is answered from what is held. A read that fails
changes nothing, and one failure never hides the others. The GitHub and Forgejo
clients each implement `RunnerReader`, read at most ten pages, and never ask
for a registration token.

A runner is named only once it has been seen offline on two reads in a row, so a
restart stays quiet. `offlineSince` is when the dashboard first saw it offline,
not when it stopped. A runner that comes back online, or is no longer listed,
starts over. A repository that is no longer followed is forgotten, so following
it again starts from nothing.

Three cases are handled apart:

- **Ephemeral runners** remove themselves after one job, so being offline is how
  they normally end. They are never counted or named.
- **Refused reads.** Where the forge answers 401, 403 or 404 (a 403 that is a
  rate limit does not count), the repository is treated as having no runners, and
  is not asked again for an hour. There is no webhook to say a permission was
  granted, so asking again is the only way to find out, and an hour keeps that
  to a few reads a day.
- **The organization's runners.** An organization-level runner can take a
  repository's runs. When none of the repository's own runners is online and an
  organization owns it, the reader adds the organization's online runners. Its
  offline ones are dropped, since they may belong to another repository. If the
  organization's runners can't be listed, the read returns what it has with
  `ErrOrgRunnersUnknown`.

`noRunnerOnline` is true only when the last read found no runner online at any
level and could list them all. Where the organization's runners are unknown it
is false, so the page never claims a run has no runner on a guess. The page
uses it to say that a queued run is waiting for a runner. It can't tell which
runner a run needs, so any online runner silences it.

### Runner and push mirror notifications

With no webhook and maybe no page open, `WaitingWatch`
(`internal/api/waiting_watch.go`) reads the followed repositories' runners and
push mirrors at start-up and then every 15 minutes. It asks only while a device
is subscribed and the kind is on. It shares `RunnerWatch` and `MirrorReads`
with the pages: a second mirror cache could clear the failure record the first
had written, and with it a hide. What it has seen is kept in memory. The first
answer from a repository is silent, and so is anything hidden under Needs you or
on a repository ignored for pull requests. A runner, mirror or failed deployment
notice opens
`/needs-you.html?line=kind:forge:owner/name:item`, its line on the Needs you
page. While a forge is only partly read (unreachable, starting or missing an
installation), only an ignored repository is forgotten, the access change pruning
leaves that forge alone apart from old age, and no auto-update choice is dropped
as stale.

The same watch reads the unread Forgejo notifications for mentions and
assignments (`internal/api/notice_watch.go`), through the cache the page reads,
so a tapped notice finds its line. A review request is skipped. What was told is
kept in the database, so a restart repeats nothing and still tells what arrived
while it was down. An account's first read is silent, and so is the first one
after the switch, the last device or the permission went away. The notice opens
`/needs-you.html?notice=forge:owner/name#number`. A failed scheduled run notice
opens `/needs-you.html`.

The same watch reads the billing for the low-allowance notice, every 6 hours,
only while a device is subscribed and the switch is on, and only for accounts
not yet told this UTC month. It waits until GitHub has been read, since an
unknown repository counts as private. What was told is kept in SQLite.

The watch warns of an organization's expiring access tokens too
(`internal/api/access_token_watch.go`), only while a device is subscribed and
the switch is on. It shares `TokenReads` with
`GET /api/v1/expiring-access-tokens`, which reads each organization's approved
tokens at most every 6 hours. What was seen is kept in SQLite, because a token
may drop off GitHub's list once it expires, and so is what was told. A token
already expired tells nothing.

It reads the private vulnerability reports too (`internal/api/report_watch.go`),
and again when a `repository_advisory` delivery nudges it, after the delivery
dropped what was cached. Told reports and the repositories already read are kept
in the database. A repository's first answer is silent, a refused or failed read
says nothing, and a hidden report is marked told. While GitHub is starting,
unreachable or missing an installation, only an ignored repository is forgotten.
The notice opens the repository's security alerts.

### The `needsYou` event

The Needs you lists aren't in the snapshot, so the stream only says to ask
again. Each connection compares which lines the lists have, as the tally last
read them plus the stored access changes, with what it was last told. A hide,
the order of a read and a failed read that left the lines alone don't count, so
a page reading a list again and finding nothing new sets off no other event. A
read that finds a new line sends one more. A new list
behind a line has to be in the tally, or in `needsTally.lines`, to be heard of.
The access read and the access change retention pass run beside the refresh, so
both republish when they store or remove one.

### The `milestones` event

The milestones list isn't in the snapshot either, so the stream says to ask
again. Each connection compares a fingerprint of the listed milestones, of
which forges can be read and of `filling` with what it was last told, taken from
the same store read as the open count beside the navigation. When each
repository was last read is left out, so
a redelivery or a read that finds nothing new sends nothing, and a store or an
ignored-repositories setting that can't be read counts as no change. Everything
that writes the list republishes: a delivery, a close or reopen, the backfill
and the re-reads a visit begins. The backfill republishes after a failed read
too, since a repository's first one can end `filling`.
The last is what tells the other tabs what one visit found on Forgejo, which
sends no milestone event and so is still read on a timer. The list's reply says
which forges those are: each forge carries `pushed`, from the server-only
capability `MilestonesViaWebhook`, and the Milestones page reads on its timer
only while one of them is false.

### Notices about access changes

`internal/settings` tells an observer of each access change it records for the
first time, so a webhook delivery and the Forgejo read share one trigger, and a
redelivery, a dismissed line or a restart sends nothing again.
`cmd/forge-dashboard` sends the notice off that goroutine; it opens
`/needs-you.html?access=<id>`, its line on the Needs you page. Forgejo sends no
event and scheduled refreshes
rest while no page is open, so the waiting watch also asks for the
hourly access read (`Service.ReadAccess`) while a device is subscribed and the
switch is on. That read takes the repository's visibility itself, because the
board's snapshot can be old. A change made while the server was down is told at
the next read. Replacing the sources stops the pass. A disconnect or a saved
Forgejo address also holds it (`Service.HoldAccessWatch`) from before the rows
are deleted until the new sources are in place.

While no device is subscribed or the switch is off, the watch marks the access
baselines quiet: the next good read of each repository lists what is new and
announces none of it. Rows saved before the notices existed start that way, and
disconnecting Forgejo or moving to another instance deletes them, so the first
read afterwards is silent. Both delete Forgejo's stored lines and their hides
in the same transaction. A GitHub unlink keeps GitHub's: a webhook raised them
and won't again.

### Notices about failed deployments

The board's snapshots carry each default-branch row's deployments, so this asks
no forge anything. A `deployment_status` delivery drops the repository's
kept answer and has the repository fetched, and that fetch reads its
deployments again, whether or not a page is open. An environment is told once,
kept in SQLite until a deployment to it succeeds. A row on saved data, or whose
deployments weren't read, says nothing. The first read of a repository is silent,
with one exception: a repository that a forge connected at start-up listed in its
first full answer tells of a failure dated after the server started. A forge
connected later, a repository followed later and a forge starting over stay
silent. A missing installation doesn't make a repository new again.

### Notices about your own pull requests

`cmd/forge-dashboard` watches every snapshot the board publishes
(`dashboard.WithSnapshotObserver`), so webhooks, reads, and the check poll all
reach it, and it asks no forge anything. A row counts when the forge answered,
your login there is known, and you wrote it. What was told is kept in SQLite,
and forgotten only when the forge says otherwise: checks passing, a different
review decision, or no conflict. Running checks or a merge state still being
worked out change nothing. The first read of a repository after a start is silent.

## Where logic lives

A rule that decides what a pull request may do or which issues count as work
lives in `internal/dashboard`. The API works the answer out and sends it
(`allowedActions`, `housekeeping`), and the write endpoints enforce it. The
page only shows what it was told. The test is whether a second client, a client
library or an agent, would need the same answer. The reasons, and what it
costs, are in [ADR 0001](docs/adr/0001-business-rules-live-behind-the-api.md).

### The one exception: the pill folds in the page

A CI pill is drawn from the jobs, not from a verdict the server computed.
The server sends the facts: each run (`runs` on a default branch, the runs on
the check stream) with its jobs, their status and conclusion, and whether the
job list was cut short. The page folds them once, in `web/src/lib/check-fold.ts`
(a branch) and `web/src/lib/pr-fold.ts` (a pull request, built on the first).
The same jobs fill the pipeline dialog, so a pill and the list under it cannot
disagree, and a live stream changes the pill without a refresh.

The job list itself comes from the server's kept copy of the last full read
while that copy is good, for a pull request and for a default branch alike
(`internal/dashboard/kept_checks.go`). The copy is a whole read, so it keeps
the fields a delivery can't supply: whether a check is required, the run
attempt, the grouping and the failure excerpt. It is good for a minute at most
and only until a check, workflow run or status delivery names the head commit
or the board row changes. Otherwise the stream reads the forge, as it does on
a refresh.

While a pipeline runs, each finished check is a delivery and a changed row, so
that rule alone would read the forge every time. The stream instead brings the
last read up to date from the deliveries (`internal/dashboard/patched_checks.go`,
`Aggregator.PatchedChecks`), and only when that is provably the list a new read
would give. It holds while all of these do: the read began less than ten minutes
ago against the same head commit; something was delivered for the commit since,
since a row that moved with no delivery means one never arrived; every check
delivery since left a held fact, the newest arriving at or after the last
delivery; each fact names exactly one check of the read and moves it forward
(queued, running, finished), so a new check, a later attempt, a state behind the
read, a state it can't grade and a required check nothing had reported are all
misses; every workflow run delivery since names a run the read lists; and no
fact that arrived since the read began was dropped from the fact ledger, since
the facts held could then be missing one. A fact dropped for room or for age
makes every list a miss, and one dropped for a same-named job only the list of
its forge, repository and commit. The fields a
delivery lacks stay as the read had them. Any other case reads the forge once,
and that read is the new base.

A default branch or a pull request with no good kept copy opens on a partial
list first (`internal/dashboard/partial_checks.go`): the checks the held check
facts name for the head commit, sent as the stream's first listing with
`partial: true`. Facts carry no required flag and no failure excerpt, so the
page marks the list as still loading and the read's listing replaces it in
place. Only a listener that asked for it sees the partial list, so a pill never
draws it as the answer. A forge that sends no check events has no facts and
behaves as before. `CheckStateOf` (`internal/dashboard/check_state_of.go`)
grades a fact's words and a GitHub read's alike, so the two lists agree on
every state.

This departs from the preceding rule on purpose. The pill is a display of what
the jobs did and decides nothing. A second client that wants its own pill
folds the same facts. The cost is one fold kept in step with the server's
(the cases in `check-fold.test.ts` and the server's own tests).

What stays on the server, because a rule reads it:

- `ci` and `checks` on a pull request: what it may do (`allowedActions`),
  auto-merge and its status, the quick filters, the navigation counts, the
  CI poll and the auto-update of a branch.
- `status` and `checks` on a default branch: the CI poll reads them. The MCP
  tools only return the row. No server rule reads `failingJobs`, and the page
  needs it for a row with no `runs` or a cut-short job list.

The page draws those fields for a row it has no facts for: a branch with no
`runs` or a cut-short job list, a pull request outside the rows in view.

A default branch's commit can carry many runs of one workflow: the push, then
scheduled or dispatched ones. Only the newest run of a workflow says whether
the code works now, so a higher run number, or a later attempt of the same
run, replaces the older one. A run that was only cancelled replaces nothing.
The rule is held twice, like the fold. The server applies it to the row's
`status`, `checks`, `failingJobs`, times, link and `runs`, and to the
list in the dialog (`dashboard.NewestRuns`), because the CI poll reads `status`.
The page applies it to the jobs it folds (`newestRuns` in `check-fold.ts`),
so jobs from the stream agree with the pill. It picks which facts count and
decides nothing, so the wire carries no new field.

GitHub's rollup stays failed while any run's check failed, and it can lack a
newer run's checks. So the server also reads the newest check suites and
fetches the checks of any newer run the rollup left out, then works the state
and counts out from the newest runs. The rollup can also leave out the waiting
job of a run started by hand, so a waiting check suite, not only a waiting job
in the rollup, makes the server ask for pending deployments. A default branch
reads the suites it already has, and a pull request query reads the status of
the head's newest 10. Checks of other apps past the rollup's
first 100 are not read, and a run with more than 100 jobs lists the first 100
and flags the job list as cut short. The flag also holds when the rollup
counts more checks than it lists, even if the suites it read make up the
difference. A run is cancelled by its own conclusion
where the page has it (the row's `runs`) and by every job being cancelled where
it does not (jobs from the stream). Both sides read the cases in
`internal/dashboard/testdata/newest_runs.json`. On GitHub the row's duration
is the run that finished last, from its own first start to its last finish.

The server tells workflows apart by id where the forge gives one (GitHub),
else by workflow name, and only then by the run's name: a "run-name:" workflow
names each run for its title. The page gets no id, so its copy groups by
workflow name, else by the run's name, and there two workflow files with one
name read as one.

The Forgejo row and its dialog list apply the rule too, to the runs of the
commit once their jobs are read and a run the list calls running, whose jobs
have all finished, is settled. Forgejo's jobs name no finish time, so such a
run is read once more on its own for when it stopped, at most five a row, and
shows none if that read fails or still calls it running. Forgejo's runs list
gives a run's workflow file and its number in the repo, but no attempt: a rerun
is the same run, so it is never listed twice. Forgejo numbers attempts per job,
and a rerun bumps only the job asked for and those that need it. Forgejo names
the number `attempt`, where the SDK reads Gitea's `run_attempt`, so the adapter
decodes a job list itself. It reaches each check as the job's attempt, not the
run's, so jobs of one run on different attempts stay one run and none replaces
another. It names the log excerpt the job has cached. A run without a number,
from an older Forgejo, is never replaced. As on GitHub, the row's duration is
the run that finished last, from its own start. "Rerun failed checks" on a
default branch takes the failed runs among those same ones, so it never restarts
a replaced run.

Forgejo applies the same rule to a pull request's head, keyed on workflow file
and event. An event that posts a commit status names it in the context, so runs
started by two events report side by side. Some post none, such as
`workflow_dispatch`, `schedule` and reviews. The latest statuses on the head
have the last word: a job of a replaced run that one still points at stays
listed, counted and open to a rerun, as when the newer run did not run it or
has not reported it yet. Every other job of that run is dropped. Statuses that
can't be read in full replace nothing, and a rerun that can't read them at all
restarts nothing.

For an event that posts no status, only the job says that an older run was run
again after a newer one finished. A failed job no status points at is listed and
open to a rerun when it is on a second or later attempt and that attempt started
after every run that replaced its run had stopped. The same keeps it from a
partly cancelled newer run that had stopped by then. To find such jobs without
reading every older run, only a run that started after a newer run of its
workflow and event had stopped is looked at, which is what Forgejo does to a
finished run's start when it is rerun. That leaves a limit: a job rerun inside
an older run that was still going doesn't move the run's start, so it stays
dropped when the run had started before the newer one stopped. A job that is
still going again is dropped until it fails, and a Forgejo with no route to read
one job shows none of this.

A Forgejo job list names no times either. Only the route that reads one job has
them, as the start and stop of the latest attempt's steps, so a checks list, of
a pull request or in a default branch's dialog, reads them there for each
finished job that has an attempt. That fills the check's start and finish, which
the page needs for a duration and the log caches need to keep a finished job's
output. One list reads at most 20 jobs, failed ones first, within five seconds.
A job no runner picked up, blocked or without a task, is not read. A read that
fails leaves that job alone for a minute and the others are still read, while a
refused token, a rate limit or no answer ends the list's reads. Running out of
the five seconds ends them too, and isn't counted as the forge failing a
request. A check that couldn't be read is listed without times. What a finished
attempt answered is kept, so it is read once. A running job has no start time,
and the rows the poll reads pay for none of this. A Forgejo without the route
(before 17) answers 404, after which a list reads one job to see whether that
holds, and the rest only once an answer comes.

A partly cancelled run reads as cancelled, so it replaces no run, but what its
jobs did report still counts against the same-named job of an older run. An
older failed job goes, from the list and from a rerun, once a newer run of the
workflow and event has that job passing and no status points at the older one
any more, as one does after it ran again. A job cancelled, skipped or not
reported since says nothing about an older failure. Forgejo writes no new
status when a job's state and description are unchanged, so a job skipped both
times still has its status on the older run: that one goes anyway and the newer
is listed. A name two jobs of one run share is left alone. Statuses that can't
be read in full drop nothing here either. Forgejo grades a run with both a
cancelled and a failed job as cancelled, and one with a failed job beside a
running or waiting one as running or waiting (a blocked or unknown run is
handled like a waiting one), so a rerun on a pull request also reads the jobs
of each such run on the head and restarts the failed ones, by the same two
rules. A replaced run no failure status points at isn't read. It never asks for
a cancelled or still-going job, though Forgejo restarts one that needs a rerun
job. A job list that can't be read restarts nothing. A default branch's rerun
reads the jobs of the cancelled, running, waiting, blocked and unknown runs its
row goes by in the same way, and restarts every failed job of the runs it
takes, as no statuses are read there.

One more server-only fact never reaches the wire: on GitHub, whether held
runs are the only reason CI reads as failing. The menu pill count reads it.

A run that was only cancelled reads as cancelled in the fold, on a branch as
on a pull request. The server's own pull request verdict reads cancelled-only
runs as cancelled too, on GitHub and on Forgejo, but a watched row can still
differ from the field until the next refresh.

## One user per instance

An instance has exactly one user, the owner. There are no invites, no admin
area and no sharing, and one aggregator serves the whole instance. The options
and the cost are in
[ADR 0002](docs/adr/0002-one-user-per-instance.md).

## Design

- **Passkey login, no passwords anywhere.** Registration and sign-in are
  real [WebAuthn](https://webauthn.io) ceremonies — works with Proton
  Pass, 1Password, iCloud Keychain, a platform authenticator, or a
  hardware key, anything that speaks passkeys. Nothing password-shaped is
  ever stored or transmitted.
- **You configure your own forges.** You connect GitHub and Forgejo on the
  setup page or in Settings, and their tokens never leave the backend.
- **Credentials never reach the browser.** The Go backend holds the
  owner's tokens server-side, encrypted at rest, and only ever hands the
  frontend its own already-filtered JSON. Confirm this yourself: open the
  browser's network tab and watch it call only this app's own routes
  (`/api/v1/...` and the static changelog files), never a forge — and that
  `/api/v1/settings` never echoes a forge token back, only whether one is set.
- **The release dialog opens from the release a delivery stated.** A
  `release` delivery carries the release itself, so each forge's
  `webhook_change.go` hands it on in `RepoChange.Release` and the aggregator
  holds it per repository and tag, 256 at most, oldest first
  (`internal/dashboard/held_release.go`).
  `GET /api/v1/releases/details?cached=true` answers from it with no forge read
  and `current` set (`internal/api/release_details.go`), unless a newer live
  read has been kept since. Reactions are the one thing no event carries, so they
  are empty until the live read. A later delivery for the tag replaces the
  held release; a deletion, an unpublish, or a release left a draft
  holds a removal, which answers 404. A pre-release is held and answered like a
  release, marked `prerelease`. Held releases live in memory
  and go with a restart, and a forge that sends no release events holds none:
  the kept read and the live read (`GetReleaseDetails`) answer as before.
- **The pull request and issue details open from the description a delivery
  stated.** A GitHub `pull_request` or `issues` delivery carries the body (and an
  issue's state), so `internal/github/webhook_change.go` hands it on in
  `RepoChange.Item` and the aggregator holds it per repository and number, 256
  at most, oldest first (`internal/dashboard/held_item.go`). A delivery that
  arrives out of order, with an older update time than the one held, is
  ignored. `GET /api/v1/pull-requests/details?cached=true` and
  `/api/v1/issues/details?cached=true` answer from it only where no read is kept,
  with no forge read. The answer sets `partial` and never `current`, because no
  event carries reactions or references: those come back empty and the live read
  fills them in, so a field is never shown as current that no event proved. The
  comments come back empty too, until the comparison record has proven the
  ids, count, author and text of the held ones: then they are listed, counted,
  and `partial` is dropped (see the `commentList` kind above). The proof covers
  ids, count, author and text, so an edit whose delivery was missed withdraws it
  at the next full read. Each full read adds three comparisons (ids, count and
  text), so twenty agreeing ones take about seven reads. The gap and webhook
  checks guard the rest. The reactions on them, and the review comment count,
  are still not read. A deleted or transferred issue drops its held
  description. Held descriptions live in memory and go with a restart.
- **An MCP endpoint for agents, `/api/v1/mcp`, reads the board and acts on
  pull requests.**
  Authenticated the same way any other `/api/v1/*` route already
  is — a personal API token (Settings → API tokens),
  `Authorization: Bearer <token>` — not a separate credential system. Its
  tools so far are `get_dashboard`, which mirrors `GET /api/v1/dashboard`
  (it takes no arguments, and the old `owner` argument is refused;
  it leaves out the main branch runs),
  and `get_main_branches`, which mirrors
  `GET /api/v1/main-branches` (default-branch CI status and open dependency
  advisories, no forge budget), and
  `get_pull_request_details`, which mirrors `GET /api/v1/pull-requests/details`
  (a pull request's description, comments and reactions, and how many review
  comments on lines of code it has, counted but not listed). That one reads the
  forge on demand and spends budget: one GraphQL query on GitHub, up to 53
  requests plus one per page of reviews on Forgejo. `get_issue_details` and
  `get_release_details` mirror `GET /api/v1/issues/details` and
  `GET /api/v1/releases/details` the same way, through one resolver each that
  the handler and the tool share. `list_releases` mirrors
  `GET /api/v1/releases` (every published release and pre-release). Both
  answer from the releases the server keeps in SQLite, with no forge budget:
  each repository is read once, and release deliveries keep the list after
  that. A delivery can be lost, so a GitHub repository is also read again once
  the forge last listed it six hours ago (`ListRereadAfter`). A Forgejo one is
  read again after each full catch-up instead, since its Branches row takes the
  latest release from the same store (`internal/dashboard/release_rows.go`).
  `list_milestones` mirrors `GET /api/v1/milestones` (every milestone, open and
  closed) the same way. It
  filters, sorts, searches and counts them in memory when asked to
  (`internal/dashboard/milestone_query.go`), with the caller's date deciding
  what is overdue, and answers the whole list without `page` or `perPage`. The
  Milestones page asks for one page at a time.
  The server keeps the list in SQLite, reads each repository once, applies a
  GitHub `milestone` delivery with no forge read, and re-reads a repository an
  issue event marked stale within a minute or two. A GitHub repository is also
  read again once the forge last listed it six hours ago, in case a delivery
  was lost. Forgejo sends no milestone event, so each of its repositories is
  read again hourly. A close or reopen made here is written to the stored row
  once the forge accepts it (`SetMilestoneState`), so neither forge needs a read
  to show it. A further tool is
  `get_pull_request_checks`, which reads a pull request's individual CI
  checks. It has no HTTP endpoint: the jobs travel on the dashboard stream.
  It spends budget too: 4 REST
  requests on GitHub (more for failed jobs), 3 plus one per run on Forgejo
  (and one log read per failed job, five at most).
  `get_main_branch_checks` does the same for the jobs of a default branch's
  newest pipeline, in the same shape. It spends
  budget too: one request for the commits plus one per commit until one has
  checks on GitHub, 3 plus one per run on Forgejo (and one log read per
  failed job, five at most).
  `get_repository_advisories` mirrors `GET /api/v1/main-branches/advisories` (a
  repository's open dependency advisories in full, the worst first). A kept
  list costs nothing. Once it has aged out, GitHub spends one REST request per
  page of alerts, and Forgejo reads the repository, its file tree and lock
  files again, then asks OSV. A list that cannot be read is state unknown with
  a reason, never an empty list.
  `get_check_log` mirrors `GET /api/v1/checks/log` (one CI job's output as plain
  text, the last 256 KiB at most, by the `jobId` a check carries). It spends
  one request on Forgejo and one plus a short-lived download on GitHub. It refuses
  a repository you don't track with a 404, before any forge call, and answers
  503 while your repositories haven't loaded yet.
  `get_scheduled_run_failed_jobs` mirrors `GET /api/v1/checks/scheduled-run` (the
  failed jobs of one workflow's failed scheduled run). It finds the run from
  what webhooks recorded, so a workflow or repository that isn't listed costs no
  forge call, then spends one request per page of jobs. A run with no readable
  job list answers 200 with a reason.
  `get_scheduled_run_checks` mirrors `GET /api/v1/checks/scheduled-run/checks`
  (every job of one workflow's last scheduled run, passed ones included). It
  makes the same checks first, then spends one request per page of jobs, plus on
  GitHub one log download for each of the first few failed jobs. A finished run
  is kept in memory for ten minutes, so a second read costs the forge nothing,
  and a rerun from here drops it.
  `get_deployment_run_checks` mirrors `GET /api/v1/checks/deployment-run/checks`
  (every job of a run behind a deployment). It only reads a run that the
  snapshot shows on one of the repository's environments, so any other costs no
  forge call. It then reads the jobs like `get_scheduled_run_checks`, and shares
  its cache: a run with no deployment still under way is kept for ten minutes.
  `list_queued_actions` mirrors `GET /api/v1/queued-actions` (your actions
  waiting on a rate-limited forge, and the finished ones from the last 24
  hours, under a `queuedActions` key). It costs no forge budget.
  `get_version` mirrors `GET /api/version` (the running server's release
  tag, under a `version` key). It costs no forge budget.
  `get_forge_api_stats` mirrors `GET /api/v1/stats/forge-api` (the forge request
  counters and budgets). It costs no forge budget.
  `get_actions_allowance` mirrors `GET /api/v1/actions-allowance` (each
  organization installation's included GitHub Actions use left this UTC month).
  A reading costs the installation at most one read of its permissions, one usage
  report and one organization read, and is kept for 15 minutes (a failure for
  one). GitHub sends no remainder, so it's the plan's published amount less the
  compute discounted on repositories the board doesn't know to be public.
  `get_memory_stats` mirrors `GET /api/v1/stats/memory` (the Go runtime's heap
  and GC figures and the large in-memory stores, biggest first). It costs no
  forge budget.
  `get_webhook_fact_stats` mirrors `GET /api/v1/stats/webhook-facts` (how
  often reads agreed and differed with webhook facts). It costs no forge
  budget.
  `get_server_events` mirrors `GET /api/v1/server-events` (what the server did),
  `get_settings` mirrors `GET /api/v1/settings` without the webhook token and
  secret, which are never sent over MCP; it reports `webhookConfigured`
  instead, and unlike the HTTP read it never creates them. It carries
  `ignoredTitleCounts` too, null per entry until the first refresh ends.
  Over HTTP the same body is `GET /api/v1/settings/summary`, which also
  creates and returns no webhook credentials.
  Among the tools that write, `set_repo_default` mirrors
  `PUT /api/v1/repos/defaults` and changes only this app's own setting.
  `set_pull_request_auto_update` mirrors
  `POST /api/v1/pull-requests/auto-update` and turns the automatic branch update
  on or off for one pull request, or hands it back to its repo with `enabled`
  null or omitted. It changes only this app's own setting, sends nothing to a
  forge and costs no forge budget. `request_pull_request_bot_rebase` and
  `cancel_pull_request_bot_rebase` mirror
  `POST /api/v1/pull-requests/bot-rebase` and its `/cancel`: they write to the
  forge, by running the endpoint's own handler, so the guards and refusal codes
  can't drift. A token that can call a route can call its tool.
  The tools that merge, close, reopen, update a branch, rerun checks, arm or
  cancel auto-merge, and hide or show a pull request mirror their
  `POST /api/v1/pull-requests/…` routes the same way. Merge, close and arming
  auto-merge are annotated destructive. `close_issue`,
  `reopen_issue` and `comment_on_issue` run the handlers of
  `POST /api/v1/issues/close`, `/reopen` and `/comment` the same way. So do
  `close_milestone` and `reopen_milestone`
  (`POST /api/v1/milestones/close` and `/reopen`), and
  `rerun_main_branch_checks` (`POST /api/v1/main-branches/rerun-checks`),
  `rerun_scheduled_run_checks`
  (`POST /api/v1/scheduled-workflows/rerun-checks`) and
  `cancel_workflow_run` (`POST /api/v1/checks/cancel-run`). `queue_action` and
  `cancel_queued_action` mirror `POST /api/v1/queued-actions` and
  `DELETE /api/v1/queued-actions/{id}`. `ignore_repo`, `unignore_repo` and the
  enable and disable tools for one repository's Auto-update and Rebase bots run
  the `POST /api/v1/repos/...` handlers. `refresh_dashboard` runs
  `POST /api/v1/dashboard/refresh` and answers only whether it fetched, never
  the board.
  Each tool shares its code with its handler rather than adding a second,
  parallel path to the same data. Built on the official
  [MCP Go SDK](https://github.com/modelcontextprotocol/go-sdk), over the
  Streamable HTTP transport.
  The aim is that every API operation has a tool, so an agent is
  never blocked by something only the API or the page can do. A test lists
  every `operationId` in `api/openapi.yaml` and fails unless it has a tool,
  a written exclusion (the operation's `x-mcp-excluded` reason in
  `api/openapi.yaml`: sign-in ceremonies, token and account management, forge
  credentials, display preferences, webhook receivers, probes and the
  cookie-only filter state), or a place on the list of tools
  still to come in `internal/api/mcp_operations.go`. Tools arrive in small pull
  requests, one resource each.
- **The SDK spec is a filtered copy.** `internal/sdkspec` drops every
  operation marked `x-sdk-excluded` from `api/openapi.yaml` and writes
  `api/openapi.sdk.yaml`, which the SDKs fetch and the dispatch workflow
  watches. A browser-only change therefore releases no SDK.
- **One Go binary.** The frontend, SvelteKit, is embedded into
  the binary with `//go:embed`; a released binary needs nothing but
  `go build` to run. Building from source needs one extra step first,
  `bun run build:web`, to produce the pages `internal/api/static`
  embeds — run automatically in CI and the Docker build's own
  `web-build` stage, a manual step before a local `go build` otherwise.
  See [CONTRIBUTING.md](CONTRIBUTING.md) for the toolchain either half
  needs. The server sets the cache headers itself: files under
  `/_app/immutable/` (content-hashed) get `Cache-Control: public,
max-age=31536000, immutable`; every other file gets `no-cache` and a weak
  `ETag`, so a browser checks with a cheap 304; the pages behind a
  session get `private, no-cache`. Text responses (HTML, JS, CSS, JSON, SVG,
  plain text) over 1 KiB are sent compressed with brotli or gzip when the client
  accepts it, with `Vary: Accept-Encoding`. Compression covers the static
  files only, not the API, and not its event streams. A reverse proxy in front
  needs no cache or compression rules of its own. A path no page matches
  answers the app's own `404.html` with a real 404, a handler that panics
  answers `500.html` with a 500 (the stack goes to the log, never the page),
  and an unknown `/api/v1/` path stays a JSON error. Errors the proxy makes
  itself (502, 503, 504) need its own static pages.
- **Pages keep their `.html` address, and a click never reloads.** The server
  is a static file server and has a file for each page at `/bots.html`, not a
  route. The header, tab bar and footer links keep those addresses. A universal
  `reroute` hook (`web/src/hooks.ts`) maps `/bots.html` to the `/bots` route
  for the client router, so a click swaps the page inside the `(app)` layout,
  which stays mounted: the pills, the nav-count poll and the session check
  live there. The address bar still shows `.html`, so a reload or a deep link
  gets the file. The server's page gate runs on a page load only, so the layout
  checks the session again on each move to a page behind one, and a 401 sends
  the visitor to sign-in. Each page's own reads and listeners stop when it is
  left.
- **It writes to the forges only when you ask, and for the webhooks.** The
  board reads from GitHub and Forgejo, and every row links out to the real
  thing. What it writes: the pull request actions you press (merge, enable
  or cancel auto-merge, update branch, close, re-run failed checks, the
  Dependabot and Renovate rebase), the same actions it runs for you when you
  queue them or turn on auto-update or auto-merge, and the webhooks it
  creates on its own, plus the events it adds to a webhook it
  created earlier (a Forgejo account needs write access for that, since its
  hooks API has no separate read-only scope).
- **Every forge request is counted.** A counting transport sits under each
  client's HTTP cache, so it sees the real answers, including a `304`. Each
  request is counted by forge, credential, why it was made (a full refresh, a
  webhook's scoped refresh, a CI poll, a detail view, webhook upkeep, a
  button you pressed) and repo, and `GET /api/v1/stats/forge-api` serves the
  rows for your own credentials. The counters are in memory and restart at
  zero. A key carries no user id, only a label for the account or App
  installation.
  [The request budget notes](docs/design/forge-request-budget.md#reading-the-stats)
  says how to read them.
- **Modules taken out of `Dashboard.svelte`.**
  `web/src/lib/page/page-subscriptions.ts` holds two: the redraw on a time zone
  change (`redrawOnTimezoneChange`) and the once-a-second tick
  (`everySecond`). Each takes the page's functions as arguments.
  `web/src/lib/ui/title-search-shortcut.ts` holds the "/" key that
  focuses the title search (`focusTitleSearchOnSlash`); it takes the document
  and the box, and returns what removes the listener.
  `web/src/lib/ui/dismiss-handlers.ts` holds what closes things when the person
  does something else: the Recreate menu (`dismissBotMenu`) and an armed
  confirm step (`dismissArmedConfirm`), each on a click away or Escape. They
  take the document and the page's functions, and return what removes the
  listeners.
  `web/src/lib/features/actions/confirm-pause.ts` holds the pause on an armed
  step's countdown while the pointer is over the group or keyboard focus is in
  it (`watchConfirmPause`). It takes the document and the page's functions, and
  returns `read`, which the page calls after the rows are redrawn.
  `web/src/lib/features/actions/confirm-step.ts` is the armed confirm step
  itself (`createConfirmStep`): the second click of Merge, Close and Recreate,
  built on the two modules above. The page passes the action states and its
  functions, and calls `dropWithItsRow` so a row that leaves the list takes its
  armed step with it.
  `web/src/lib/features/actions/row-wait-chips.ts` is the wait chip of an
  auto-merge (`createRowWaitChips`): the armed state's chip and words, and the
  chip for what an unarmed row waits on. The page passes the row's facts
  (settled, the CI pill gone stale, which actions are open).
  `web/src/lib/features/actions/row-queued-chip.ts` is the chip for an action
  queued for the rate-limit reset (`createRowQueuedChip`), with the Cancel
  button inside it: the button's words, the pending state while the cancel is in
  flight, and the click that sends nothing while it is. The page passes the
  cancel state (`queuedCancels`) and the function that sends the cancel.
  `web/src/lib/features/actions/auto-update.ts` is a pull request's automatic
  branch update (`createAutoUpdate`): the switch in the dialog and the write
  behind it, where the last click wins, and the accepted choice drawn over
  reads that predate it. The page passes its lists and what redraws them.
  `web/src/lib/features/actions/auto-merge-choice.ts` does the same for an
  accepted Enable or Cancel auto-merge (`createAutoMergeChoice`), so the row and
  the dialog don't wait for the forced re-read.
  `web/src/lib/features/actions/auto-merge-requests.ts` makes those two requests
  (`createAutoMergeRequests`): the state each holds while it runs, its feedback
  line, and what follows an answer or one that never arrived. The page passes the
  state maps it walks for locks and holds, and the refusal line.
  `web/src/lib/features/actions/auto-merge-offers.ts` decides what the row's and
  the Auto-merge switch in the dialog offers (`createAutoMergeOffers`): on or off,
  busy, the reason it is unavailable and what a press asks for.
  `web/src/lib/features/actions/rerun-run.ts` (`createRerunRun`) owns the
  rerun itself: its state from request to queued or failed, and the failure
  lines for a rerun, a Hide and an automatic-update change.
  `web/src/lib/features/actions/rerun-cells.ts` draws the Rerun failed checks
  button (`createRerunCells`): the busy and queued labels, the lock or hidden
  state of a read-only forge, and whether a rerun the forge accepted is still
  held. `rerun-run.ts` passes it the state map, the hold length, the lock and
  the request.
  `web/src/lib/features/actions/status-fix.ts` (`createStatusFix`) says which
  action a status block offers to clear it and draws that button.
  `web/src/lib/features/actions/queue-offers.ts` builds the offer to queue a
  safe action for the rate limit reset (`createQueueOffers`): when a row gets
  one, its label, the request that queues it, `forResets` (a bulk run's held
  rows, with one announcement and one refresh for the lot) and the one that
  cancels it. The page passes the cancel state, the lock, the queue's words
  and what to do with a message or a refresh.
  `web/src/lib/features/actions/feedback.ts` builds the action feedback
  (`createActionFeedback`): the store over this tab's `sessionStorage`, the inline
  lines, toasts and Activity panel drawn from it, and `failAction`, the Failed
  line an action ends on. The page passes its live region, countdown text, row
  reveal and the two re-reads.
  `web/src/lib/features/actions/merge-run.ts` sends a Merge and follows it
  (`createMergeRun`), and `close-run.ts` does the same for Close
  (`createCloseRun`). `merge-offer.ts` and `close-offer.ts` say what each button
  is on a row and in the dialog, and `auto-merge-offers.ts` does that for a
  row's auto-merge switch. The page passes the action states, the lock and what
  redraws it. The offers' types are in `web/src/lib/data/offers.ts`, because
  `features/actions` builds them and `features/rows` draws them.
  `web/src/lib/features/actions/update-branch.ts` is a pull request's Update
  branch (`createUpdateBranch`): what the row and the dialog offer, the request
  a press sends and what follows its answer. The page passes the state map, the
  lock, the refusal line and what redraws and re-reads the board.
  `web/src/lib/features/actions/dependabot.ts` is a pull request's Dependabot
  commands (`createDependabot`): what the row and the dialog draw of `Rebase` and
  Recreate, the request a press sends, and the menu of the row. The page registers
  the menu's dismiss handlers.
  `web/src/lib/features/actions/fix-actions.ts` (`wireFixActions`) is where the
  page wires Update branch, the two bot rebases and the record of what each asked
  of the server (`createServerRequests`): their state maps, the order they are
  made in and the dismiss handler of the bot menu. `merge-close.ts`
  (`wireMergeClose`) does the same for Merge, Close, Enable and Cancel
  auto-merge and the confirm step: it makes the state maps and says which factory
  arms, disarms or cancels which. The page passes the rest as functions read when
  used.
  `web/src/lib/features/actions/renovate.ts` asks Renovate to rebase, and cancels
  that (`createRenovate`): what the row and the dialog offer, and what a press
  sends.
  `web/src/lib/features/actions/server-requests.ts` follows those requests and
  Update branch against each snapshot (`createServerRequests`), and
  `queued-announcer.ts` says once how a queued action ended.
  `web/src/lib/page/wire-queued-actions.ts` (`wireQueuedActions`) is where the
  page wires the queued-action pieces that join `features/actions` and
  `features/queue`: the one cancel state, the offer and its request, the wait
  chip with its Cancel and that announcer. The page passes the locks, the
  claims and the reads as functions read when used.
  `web/src/lib/page/wire-row-chips.ts` (`wireRowChips`) is where the page wires
  what a pull request's row says about itself: `createRowChips`, the claims, the
  waits and the wait chips. The four read one another in a ring, so it makes
  them in that order and closes the ring with functions read when used; the page
  passes the locks, the offers and the folds the same way.
  `web/src/lib/features/rows/wire-row-parts.ts` (`wireRowParts`) is where the
  page wires what the lists draw for one item: it makes the row's action cell
  (`createRowActionCell`) and then `createRowParts` on top of it, and returns
  the pull request and issue parts and `placeAllNotes`. The page passes the
  offers and cells it makes further up, and the state it owns, as functions read
  when used.
  `web/src/lib/page/wire-board-reads.ts` (`wireBoardReads`) is where the page
  wires how the board reads: it makes `createBoardReads` with the drafts choice,
  what a failed read does (`createReadFailed`), the stream hooks and the sign-in
  redirect. The page passes the Updating banner, the connection and the store,
  and the saved filters and the snapshot page as functions read when used.
  `web/src/lib/page/wire-snapshot-page.ts` (`wireSnapshotPage`) is where the
  page wires one snapshot: it makes the auto-merge announcer and
  `createSnapshotPage` over the banners, locks, queued actions, choices and rows
  the page has made. The page's own state comes as functions read when a
  snapshot is applied.
  `web/src/lib/page/wire-boards.ts` (`wireBoards`) is where the page wires its
  two boards: the draw of both (`createRenderBoth`), what is done around and
  after one draw, the board each list gets and the live control's pause toggle.
  The board's counters (rows shown, the one-line placement and the fields each
  list leaves off) are one `createBoardState` object that the page and the
  boards share, so a reader asks it when it needs the number. The page passes
  what it has made, and its own state as functions read when used.
  `web/src/lib/page/wire-shared-filters.ts` (`wireSharedFilters`) is where the
  page wires the filters both boards share: it loads the shared state and the
  server's copy of it, and makes the choices the bar offers, the quick pills and
  the bar. The page passes the store, the rows and the board's counters, and
  what it makes later (the render, the board reset and the control syncs) as
  functions read when used.
  `web/src/lib/page/wire-banners.ts` (`wireBanners`) is where the page wires the
  banners above the list: it makes `createBannerDraws` and the calm Updating
  banner (`createUpdatingBanner`), and the message said when a rate limit's
  reset gives the actions back. The page passes the store and its banner slot,
  and the pull requests, lock maps, row redraw, read and notice as functions
  read when used.
  `web/src/lib/page/wire-page-clock.ts` (`wirePageClock`) is where the page
  wires what runs on its own clock and on outside news: the status resource's
  answers, the once-a-second redraws and a changed time zone. It returns one
  stop for each.
  `web/src/lib/page/wire-teardown-steps.ts` (`stopPageInOrder`) holds the order
  the page ends what it started: it hands `createPageTeardown`'s `teardown` the
  steps to run before the window listeners are aborted and after, from what the
  page made. A test pins the order.
  `web/src/lib/page/wire-board-rows.ts` (`wireBoardRows`) is where the page
  wires the rows its two lists show and hold back: `createPullRows` and
  `createIssueRows`, with what each does to draw, adopt, announce and settle
  a change. It returns the rows and their shown lists. The page passes what it
  has made, and its own state, the boards and the holds as functions read
  when used.
  `web/src/lib/page/wire-action-feedback.ts` (`wireActionFeedback`) is where the
  page wires the feedback its actions leave and the locks that keep a row's
  actions off: `createActionFeedback` and `createActionLocks`, joined to the
  forge health lock and the open dialog. It returns the feedback store, its
  UI, `failAction` and the locks. The board dialog, the reruns and the row
  reveal come after it, so the page passes them as functions read when used.
  `web/src/lib/page/wire-board-holds.ts` (`wireBoardHolds`) is where the page
  wires the list status line, the unlock watch and the board holds:
  `createListAnnouncer` (ended with the page), `createUnlockWatch` and
  `createBoardHolds`. It returns the announcer, the watch and the holds. The
  page passes the lists, rows and dialog it has made, and its own view, row
  states, pause and title filter as functions read when used.
  `web/src/lib/page/wire-pull-choices.ts` (`wirePullChoices`) is where the page
  wires the choices made on a pull request row and the redraw after them: the
  hidden pulls and `hideRow`, `createBoardRedraw`, `createAutoUpdate`,
  `createAutoMergeChoice`, the hide buttons and the rebase and fix requests.
  It returns the board redraws, the two choice stores and those readers. The
  page passes what it has made, and its dialog, shared filters and boards as
  functions read when used.
  `web/src/lib/page/wire-filter-surface.ts` (`wireFilterSurface`) is where the
  page wires the hold release, the filter bar, the Show row reveal and the
  group, sort and Clear filters controls: `wireHoldRelease`, `wireFilterBar`,
  `createRevealRow` and `wireFilterControls`, in that order. It returns the
  bar and the reveal. The page passes what it has made, the boards, and the
  writers for its own held picks and chips.
  `web/src/lib/page/wire-pull-actions.ts` (`wirePullActions`) is where the page
  wires the actions on a pull request row: `wireMergeClose`, `createStatusFix`,
  the armed chip fit watch and `wireFixActions`, in that order. It returns
  what they made. The page passes what it has made, and the boards, rows, bulk
  buttons and choice stores as functions read when used.
  `web/src/lib/page/wire-bulk-queue-checks.ts` (`wireBulkQueueChecks`) is where
  the page wires the header bulk actions, the actions queued for a rate limit's
  reset and the row checks: `wireBulkActions`, `wireQueuedActions`,
  `createRowFolds` and `createPullChecks`, in that order. It returns what they
  made. The page passes what it has made, and the bulk buttons, the bulk
  dialog, the pipeline dialog, the view, the pause flag and the boards as
  functions read when used.
  `web/src/lib/page/wire-rows-filters-boards.ts` (`wireRowsFiltersBoards`) is
  where the page wires what its lists draw and filter by: `wireRowParts`,
  `wireSharedFilters` and `wireBoards`, in that order. It returns the issue
  part, the note placer, the shared filter state and controls, the bar and the
  boards. The page passes what it has made, and its view, pause flag, pagers
  and the sync functions made later as functions read when used.
  `web/src/lib/page/wire-row-cells.ts` (`wireRowCells`) is where the page makes
  the merge state, the title hover, the row cells, the footer buttons and the
  two lists, each list only where its container is.
  `web/src/lib/page/wire-pull-row.ts` (`wirePullRow`) composes what makes a
  pull request row act and open its dialog: the feedback, cells, chips, details
  dialog, actions, choices and bulk wiring above, in one order. The page passes
  its rows and holds as a `list` callback and its boards and state as functions
  read when used, so another page can wire the same row's actions and dialog.
  `web/src/lib/page/wire-dialog-handlers.ts` has `wireDialogHandlers` (what
  Escape and closing do for the dialog that shows a pull request, reading the
  confirm step when used) and `wireActionRefusal`. When the page is left, the
  second ends the feedback first and then its subscription to the lock changes.
  It returns the refusal renderer.
  `web/src/lib/page/wire-dialog-hooks.ts` (`createDialogHooks`) makes the hooks
  the dialog markup calls: Escape, closed, the state and references of an issue,
  and a followed reference. Each is inert until `connect` points it at
  the board the page makes later.
  `web/src/lib/page/focus-board-after-close.ts` (`focusBoardAfterClose`) is what
  the page calls once the dialog that shows a pull request has closed: a tick
  later, if focus was lost, it goes to the first row or the list.
  `web/src/lib/data/bulk-run.ts` holds the loop the three header bulk actions share
  (rebase all, update all and rerun all): `runBulk` asks for one row at
  a time, skips a row asked for since the run began, and counts the rest, and
  `createBulkRun` is the progress each button reads.
  `web/src/lib/features/bulk-actions` is those three actions. `createBulkActions`
  holds the listed rows, each action's run and the rerun checks, tells the
  buttons what to show and runs what a dialog confirms. The page passes the
  rows' state and each row's own action. `BulkButtons.svelte` is the three
  header buttons and their hidden blocks: it draws what it is told, moves focus
  off a button that hides under it and answers a press. `BulkDialogs.svelte`
  holds the three confirm steps, each with its status line, and which of them a
  page draws follows its view. `UpdateAllDialog.svelte`, `RebaseAllDialog.svelte`
  and `RerunAllDialog.svelte` fill their own lists and wire their own buttons;
  the last two share the `ConfirmDialog.svelte` frame.

### Which hosts a log download may reach

One policy covers the URL a GitHub job-log request redirects to (Forgejo
answers the log itself). It lives in `logBlobClient` and `logTransport` in
`internal/github/job_log.go`. The request carries no token and times out after
15 seconds. Reading more than 64 megabytes fails the request with an error.

- Every hop must be HTTPS, or share the API's scheme, host, and port. At most
  three redirects are followed. Any public HTTPS host passes, so a separate
  blob host is fine.
- A direct dial is refused when the resolved address is local (127.0.0.0/8 or
  ::1), private, link-local, shared (100.64.0.0/10), a group address,
  unspecified, or in the NAT64 prefix. The check is on the resolved address,
  so DNS rebinding doesn't get around it. The one exception is the API's own
  host and port, so a GitHub Enterprise Server instance on a private network
  can serve its logs itself.
- With a proxy configured, the proxy does the resolving. A request whose host
  is exactly `localhost` or a literal non-public address is refused before it
  is sent. The environment's proxy settings skip localhost, local addresses and
  `NO_PROXY` hosts, so those take the direct path described earlier.
- The proxy's own host and port is dialled without the address check, and so
  is any later direct dial to that same host and port from the same client. A
  proxy URL without a port isn't recognised, so a proxy on a private network
  is refused.

There is no allowlist: a blob host on a private network is refused, by design.

### Which hosts an embedded image may come from

A pull request, issue, or release body can embed an image, and a row or dialog
shows an avatar or a repository logo. The page never loads any of them from the
forge or a third party: it asks `GET /api/v1/images`, which fetches it in
`internal/imageproxy` and passes the bytes on. A private
repository's image then needs no token in the browser, and a stranger's image
can't fire a tracking pixel when the dialog opens.

- The rules are the forge's capabilities (`imageHosts`, `avatarHosts` and
  `signedAttachmentPrefix` in `capabilitiesByForge`, kept server-side and not
  sent in the API), not branches on its name:
  a forge naming fixed hosts is fetched from them with no token, one naming none
  from the saved instance, and a link under the signed prefix gets the lookup
  below. A third forge is one more table entry.
- The allowed hosts are a list, not a pattern. Forgejo: the saved instance's
  host and port, and its token goes there and nowhere else. GitHub: `github.com`,
  `user-images.githubusercontent.com`, `private-user-images.githubusercontent.com`,
  `github-production-user-asset-6210df.s3.amazonaws.com`,
  `raw.githubusercontent.com`, `gist.githubusercontent.com`,
  `avatars.githubusercontent.com` and `repository-images.githubusercontent.com`,
  each matched by its exact name (a lookalike such as
  `gist.githubusercontent.com.evil.example` is refused), fetched with no token (its
  attachment links carry their own signature).
- A `github.com/user-attachments/...` link in a private repository isn't served
  unsigned. This path is built from GitHub's documented behaviour (the
  rendered HTML carries a signed address) and has not been checked against a
  real private repository. When the page names the item it sits in, or the
  comment, the server reads that rendered HTML from the GitHub API. A comment's
  body is a different object, read from `/repos/{owner}/{repo}/issues/comments/{id}`;
  the page sends its numeric id, which wins over the item. The token is
  sent to the API host and nowhere else, and the server fetches the signed
  `private-user-images.githubusercontent.com` address found there. That
  second fetch carries no token and goes through the same host list. If the
  lookup finds nothing or fails, or the signed address is refused or doesn't
  load, the link is fetched as written. The lookup skips the ETag cache, since
  the signature expires. Instead the rendered body is kept in memory for two
  minutes, well under the signature's five. One cache outlives the
  per-request clients, is keyed by credential and item or comment, holds at
  most 256 entries (the one closest to expiring makes room) and never keeps a
  failed read, so every image in one description or comment shares one API
  request. An expired body is read again, never served.
- A `github.com/{owner}/{repo}/blob/{ref}/{path}?raw=true` or `.../raw/{ref}/{path}`
  link answers with a redirect that needs the viewer's session, so it is never
  fetched. `repoFileOf` maps it (capability `RepoFileURL`, server-side) to a
  contents API read with that token, only when the repository the
  request names (`fullName`, sent by the page) matches the link's, the `ref`
  is one plain segment and the path has no `..`, escape or empty segment. A
  `blob` link without `raw=true` and any other refusal answer 415 without a
  request; the page shows its link fallback.
- The scheme must match, user info is refused, and every redirect hop is
  checked against the list again. At most three are followed.
- Like the log download in the preceding section, a dial to a non-public
  address (private, local, link-local, shared 100.64.0.0/10, benchmarking,
  documentation (including 3fff::/20), class E, NAT64, 6to4, and the
  192.88.99.0/24 relay, the 0.0.0.0/8 "this network" block, the 100::/64
  discard prefix, the 100:0:0:1::/64 dummy prefix, the 5f00::/16 segment
  routing block, the fec0::/10 deprecated site-local block, and all of
  2001::/23 except the entries the registry marks globally reachable, plus
  IPv4-mapped forms of these) is refused on the resolved address. The
  reachable entries of 2001::/23 stay allowed: three single addresses
  (2001:1::1, 2001:1::2 and 2001:1::3, not the rest of 2001:1::/32), AMT,
  AS112-v6, ORCHIDv2, and the drone remote ID tags. The
  exception is the configured Forgejo instance, which is often on a private
  network.
- Only PNG, JPEG, GIF and WebP pass, by sniffing the bytes rather than trusting
  the host's header. SVG is refused. Up to 8 MiB for an embedded image, 512 KiB
  for an avatar or logo (the page adds `kind=avatar`), and 10 seconds.
- The cost is bounded. At most 8 upstream fetches run at once; another
  request waits up to 5 seconds for a slot, then gets a 503 with `Retry-After`.
  A fetched image is kept in memory for 5 minutes (at most 512 images and
  32 MiB), so a repeat request costs no upstream fetch. Failures aren't
  cached. The cache is keyed by address, not token, so after a token change an
  image can be served stale for up to 5 minutes.
- A resized thumbnail (`width` set) is also kept on disk by `internal/imagecache`,
  behind the memory cache, so it survives the 5 minutes and a restart. The file
  name is an SHA-256 hash of the forge, kind, address and width, so a changed address
  is a new file and no request text reaches a path. The directory is
  `IMAGE_CACHE_DIR` (default `cache/thumbnails` beside `DB_PATH`), set by the
  operator alone. A file is written to a temporary name and renamed, expires
  after `IMAGE_CACHE_TTL` (24 hours), and the total is capped at
  `IMAGE_CACHE_MAX_MB` (256), deleting the least recently used first. Access is
  decided by what is written, not checked on a read: an image read with
  credentials (the API with the account's token, an address that token's lookup
  signed, or a proxy that carries a token) is marked `Credentialed` and never
  written, so a disk hit is always one a fetch without a token would have
  returned, and a caller the forge refuses gets the same refusal as without
  the cache. A
  disk hit is served before a fetch slot is taken: no fetch, no resize. A
  missing, read-only or full directory logs one warning and the request goes
  on without it. `GET /api/v1/stats/memory` lists it under `diskCaches` with its
  size, cap, hits and misses.
- An optional `width` (320, 640, 960 or 1280, written plainly: `0320` or
  `+320` is a 400, as is anything else) scales the image down in-process with
  `golang.org/x/image/draw`, keeping the aspect ratio. It runs after the type
  and size checks, inside the same fetch slot. The pixel count is read from the
  header first, and a source over 12.5 million pixels, or over 3 million
  with 16 bits a channel, is refused with a 413 before anything is decoded. The
  lower limit exists because a 16-bit source decodes to eight bytes a pixel
  (a 16-bit PNG measured 232 MB at 24 million pixels). At most 2 resizes run at
  once, however many fetch slots are busy. Measured at the limits, two resizes
  add about 86 MiB of heap for a JPEG, 148 MiB for an 8-bit PNG and 69 MiB for
  a 16-bit PNG (`BenchmarkResize_TwoConcurrentAtTheCap`). A request waiting for
  one of those two slots gives up when its own context ends. The original comes
  back unchanged when it is already narrow enough, is a GIF (it may be
  animated), fails to decode (an animated WebP), or would not get smaller. It
  also comes back unchanged for a JPEG, PNG or WebP whose EXIF orientation is
  not upright, and for a PNG or WebP whose orientation metadata can't be read,
  since a resize would drop the tag and turn the picture. A JPEG with an
  unreadable tag counts as untagged and is scaled. The tag comes from the JPEG
  `Exif` segment, the PNG `eXIf` chunk or the WebP `EXIF` chunk. A JPEG stays a
  JPEG, and a PNG or WebP comes back as a PNG. Without `width` the bytes are the
  original, so a viewer can show the full image. The cache is keyed by width
  too.
- The response sets `nosniff`, a `default-src 'none'; sandbox` policy and a
  private cache, and passes nothing else the host sent.
- An avatar or logo is the forge's own HTTPS URL, sent through the same route
  by `web/src/lib/ui/avatar.ts`, which names the forge of the row the image
  belongs to rather than guessing it from the host. The server applies that
  forge's list: GitHub's fixed hosts, or the saved Forgejo instance, which
  refuses a host that isn't its own. An avatar alone may also come from
  Gravatar or Libravatar (`gravatar.com`, `secure.gravatar.com`,
  `seccdn.libravatar.org`, `cdn.libravatar.org`), fetched through a separate
  HTTPS-only proxy with no token and no private addresses. The forge's proxy
  hands that one a redirect to those hosts, for an avatar only.
  `FEDERATED_AVATARS=off` takes that proxy out of both paths. An avatar on any
  other third-party host shows the initial instead.
- The page holds none of these rules. `web/src/lib/ui/image-source.ts` turns any
  absolute web address into a request and names the item; the server decides
  which hosts it fetches from and which links it signs. A refused or failed
  image fires `error`, and
  `web/src/lib/features/details/image-fallback.ts` swaps in a link to the
  original address, which Markdown rendering leaves on the image for that.
- Every response carries `Content-Security-Policy: img-src 'self'`
  (`contentSecurityPolicy` in `internal/api/server.go`), so the browser itself
  refuses a direct image load from any other host. None of the hosts listed earlier
  appears in it, because the server fetches them and the browser never does.
  The image route sends its own stricter policy over it. A Go test checks the
  policy against the proxy's host list, and against the hosts
  `web/src/lib/data/forges.ts` and `web/src/lib/ui/avatar.ts` send through it.

### Merging a stack in order

A merge-stack job holds one stack's pull requests, bottom first, and
merges them one at a time. It is a record in the `merge_stack_jobs` table, so
a restart resumes it. `POST /api/v1/merge-stack-jobs` starts one, and the
server runs it in the background, see below.

- **Data.** `dashboard.MergeStackJob` has a status (`queued`, `running`,
  `done`, `refused`, `failed`), a step (the index of the member it is at; the
  members below it merged) and, while running, a phase: `merging` or
  `retargeting`. A final job carries a `code` and a plain-words `message` that
  name the member and the reason. A repository has one live job per stack:
  `CreateMergeStackJob` refuses a job whose members overlap a live one.
- **One piece of work per `Advance`.** `dashboard.StackMerger.Advance` reads the
  member from the forge, acts, then saves. It never acts on what it saved
  earlier. A restart after a merge that landed but wasn't saved reads the
  member as merged and moves on, so nothing merges twice. The merge is pinned
  to the head commit it read.
- **Retarget after every parent merge.** The child is pointed at the base with
  `RetargetPullRequest` whether or not the forge did it, and the job doesn't
  rely on branch deletion: `DeletePullRequestBranch` keeps a branch another
  open pull request targets, which is the case for a stacked child. The call
  is idempotent, so repeating it after a restart is safe. A child still on the
  parent's branch when its turn comes is retargeted again before the merge.
- **Stops, and says where.** A member with red or cancelled checks, a conflict,
  a close without merging or a forge refusal ends the job as `failed`. Pending
  checks make it wait, with no request in between that a refresh doesn't make,
  but not without end: checks that do not finish in two hours end it as `failed`.
  After a retarget, a read of no checks at all is not believed for two
  minutes, since the forge may not have started them yet.
- **Auto-merge on a child is refused**, not disarmed: the job ends `refused` and
  changes nothing. The endpoint refuses it up front where the board knows the
  flag (`autoMergeEnabled` is set); the job checks every child when it starts
  and each child again before merging it, which is the backstop where the
  board doesn't know.
- **Rate limits back the job off.** A rate limit, or a forge that fails on its
  own side, sets `retryAt`; `Advance` does nothing and sends nothing until
  then. A rate limit says "Rate limited" and waits for the forge's reset, or
  five minutes when it gave none.

- **Starting one.** The endpoint checks the members against the board: each
  must be on it, and together they must be exactly the stack the board shows,
  bottom first. A child with auto-merge on is refused before anything is stored,
  with the `not_mergeable` code and the shared action-error shape. A stack with
  a live job answers 409. It stores the job, wakes the runner and answers 202;
  `GET /api/v1/merge-stack-jobs/{id}` reads progress.
- **Who runs it.** `Aggregator.RunMergeStacks` advances every live job at
  start, when a job is created (`MergeStacksChanged`), at its `retryAt`, when
  a publish of the snapshot changes the row of the member a job is at, and as a
  fallback every five minutes while one waits on checks. A job on a forge with
  no client for it ends as `failed` rather than being logged again and again.
  A pass does at most 64 steps and says so in the log when it stops there, then
  runs again at once. One pass at a time runs, so a job is never advanced twice
  at once, and it stops with the other background
  work when the service drains. The store is scoped to the forge instance, as
  the queued actions are, so a runner for an instance the user left never
  touches the new one's jobs. Finished jobs are pruned after a day.
- **Where the facts come from.** `dashboard.StackForge` reads a member once,
  through the source's `ReadStackMember`, and uses the board's row only when
  its head and branch match what the forge just said, and only for "the checks
  still run". Whether auto-merge is on is never taken from the row, which may
  be stale either way: GitHub's pull request read says it, and Forgejo's
  timeline, which no webhook feeds, is read at the moment of merging. The
  forge's checks are read only when the job needs them. GitHub names a base for
  each check run, so a run for another base than the pull request has now is
  read as pending. GitHub's reference doesn't say when that base is refreshed,
  so this is a hint, and it is unverified. Forgejo has no such fact, so for a
  minute after the app moves a base, or sees that the forge did, the checks
  read as pending, and then the statuses stand. That window is kept in memory
  and is lost on a restart. Forgejo's
  merge-ability flag can't tell a conflict from a check in progress, so the job
  learns of a conflict from the refusal of the merge.

### What the passkey login covers

It covers passkey registration and login gating the dashboard, GitHub/Forgejo
connections (made on the setup page or in Settings).

### Memory limit

`internal/memlimit` reads the container's cgroup memory limit at start and,
unless the operator set `GOMEMLIMIT`, sets the Go soft limit to 50% of it (a
256 MiB container gets 128 MiB). The first log line reports the source as
`cgroup-50pct`. At 90% the heap grew to about twice its live data before each
collection; half starts the collector sooner and leaves room for what the soft
limit does not count, such as SQLite pages. [docs/running.md](docs/running.md)
has the operator's view.

## Where to look next

- A change in flight: `openspec/changes/`. A shipped capability:
  `openspec/specs/`.
- A design for a screen: `docs/design/`.
- How to run it: [docs/running.md](docs/running.md). How to deploy it:
  [docs/deployment.md](docs/deployment.md). How to configure it:
  [docs/configuration.md](docs/configuration.md).
