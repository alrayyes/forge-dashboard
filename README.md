# forge-dashboard

[![CI](https://github.com/alrayyes/forge-dashboard/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/alrayyes/forge-dashboard/actions/workflows/ci.yml)
[![release](https://img.shields.io/github/v/release/alrayyes/forge-dashboard?sort=semver)](https://github.com/alrayyes/forge-dashboard/releases/latest)
[![licence](https://img.shields.io/badge/licence-AGPL--3.0-blue)](LICENSE)
[![coverage](https://codecov.io/gh/alrayyes/forge-dashboard/branch/main/graph/badge.svg)](https://codecov.io/gh/alrayyes/forge-dashboard)
[![Go Reference](https://pkg.go.dev/badge/github.com/alrayyes/forge-dashboard.svg)](https://pkg.go.dev/github.com/alrayyes/forge-dashboard)

A dashboard of open pull requests, issues, and CI status across every repository
you have write access to on **GitHub** and a **Forgejo** instance — one page
instead of two forge UIs. It has passwordless login and you connect each forge
by signing in.

## Quick start

Generate the encryption key once and keep it somewhere safe, such as a password
manager. It needs `openssl`; any base64-encoded 32 random bytes work too.

```sh
export ENCRYPTION_KEY="$(openssl rand -base64 32)"
docker run --rm -p 8080:8080 -v forge-dashboard-data:/data \
  -e RP_ID=localhost -e RP_ORIGIN=http://localhost:8080 \
  -e ENCRYPTION_KEY \
  ghcr.io/alrayyes/forge-dashboard:latest
```

Open <http://localhost:8080>, create a passkey, then link GitHub or Forgejo on
the setup page that opens, or skip that and do it later in Settings
([set up your board](docs/set-up-your-board.md)). Forgejo needs only an OAuth
app on your instance ([connect Forgejo](docs/connect-forgejo.md)). GitHub needs
a GitHub App first, and
[creating one](docs/create-a-github-app-from-settings.md) asks for an HTTPS
address. Settings keeps the other options. On the next run, export the same key
again: a new one can't decrypt the credentials saved in the volume. The full
command with hardening flags, building from source and the health check are in
[Running it](docs/running.md).

`RP_ID` and `RP_ORIGIN` default to `localhost` and `http://localhost:8080`. For
any other deployment, set them to your real domain and its `https://` origin;
see [Configuration](docs/configuration.md).

The pages:

- **Needs you**. One list of what waits for you. A bell next to your picture
  says how many, and only shows when something does. See
  [Open what needs you](docs/open-what-needs-you.md). A run or deployment
  waiting for your approval gets an **Approve** button there
  ([Approve from Needs you](docs/approve-from-needs-you.md)). Lines about a pull
  request or a default branch show its
  [CI pill](docs/approve-from-needs-you.md#the-ci-pill). The rows that wait
  for you carry a "Needs you" [mark](docs/open-what-needs-you.md#marks-on-rows)
  on the other pages too, and **Needs you** under **Show** in their filters
  [keeps only those rows](docs/open-what-needs-you.md#only-the-rows-that-need-you).
- **Branches**. The CI status of every default branch, latest commit first, and
  the GitHub ones with merged work that isn't released yet. A **Scheduled
  runs** tab lists every scheduled workflow with its last and next run. With
  GitHub connected, a **Deployments** tab lists every environment with what is
  live, failed or waiting, a press on an environment's row opens its recent deployments,
  and a row's status opens the checks of the run that deployed. A scheduled
  workflow whose last run failed, or that stopped starting runs, or that GitHub
  turned off, shows under **Needs you**, and the API and MCP server report it
  too.
- **Pull requests**. Open pull requests across both forges, with CI status,
  filters, sorting, and an update-all action. A row someone else wrote is marked
  "Outside contributor" or "First-time contributor", and so is its details
  pop-up. On GitHub the mark adds how long they have waited for a reply. On a
  GitHub repository that requires a merge queue, Merge adds the pull request to
  the queue. A queued row shows its position, and one the queue drops says why.
- **Pull request details**. A pull request's description, comments, and thumbs
  reactions.
- **Phone sheet**. The same details on a 360px screen.
- **Pipeline checks**. A pull request's checks grouped by status, those needing
  attention first, skipped ones hidden until asked for and passed ones folded
  while the run isn't done. Each has its time, failure excerpt, a Copy log
  button for the whole log of a failed or timed-out check and each run's output
  with a Copy button. Rerun failed checks, or Cancel run behind a confirm step.
  It opens from a row's CI pill.
- **Issues**. Open issues across both forges. Close one from its dialog,
  commenting if you like. Someone else's issue is marked the same way as a pull
  request. A Forgejo issue with a due date says when, or since when it's
  overdue, and its dialog says how much time is logged on it. Group by milestone
  for each one's progress and due date, overdue first.
- **Milestone details**. A milestone's progress and issues: those with an open
  pull request first, then the other open ones, then the closed. Opened from the
  milestone chip on an issue or pull request row. On an issue the chip fills
  green to the share of closed issues, with the count beside it.
- **Milestones**. Every milestone of your tracked repositories in one list, with
  its progress and due date. Open ones by due date, an amber edge on the overdue
  and a green one on those with everything closed. Filter by state, due date,
  forge and search. Close or reopen one from its row.
- **Releases**. Two tabs: **Waiting**, the release pull requests waiting to
  ship, and **Published**, the releases already out.
- **Release details**. The release notes a release pull request publishes.
- **Bots**. Dependabot and Renovate pull requests, with a rebase-all action.
- **Bot details**. A bot pull request, its generated text collapsed.
- **Insights**. Three tabs. **Issues** charts the open backlog with what opened
  and closed each day, how long issues take to close, their age and the busiest
  repos. **Pull requests** charts its own open backlog, how long pull requests
  take to merge, their age, CI state and busiest repos. Both tabs share one set
  of filters, and the forge counts and dropdown choices follow the tab you're
  on. The **Limits** tab shows each forge's rate limits and what's left of the
  included GitHub Actions use. A link such as
  `/insights.html#pull-requests` opens a tab. All charts but the rate limits grow
  their bars and count their numbers up, unless your device asks for reduced
  motion.
- **Audit log**. What the server did, newest first: the merges, closes, re-runs
  and other actions it took on your forges, and the API requests it served, with
  who asked for each. Filter by action, outcome, target, who asked and time;
  each choice shows how many events it would keep with the other filters on (new
  rows arriving on their own don't change the counts until you change a filter
  or refresh). Open an event to see every field it holds, and for a request that
  failed, the reason the server gave, and jump to its pull request; copy one
  event, or all the results with the query that asked, as JSON.
- **Settings**. Five groups, one at a time: display, connections, behaviour,
  integrations, and repositories (per-repo auto-update, rebase bots and ignore).
- **Account**. Who is signed in, the passkeys, and the linked forge accounts
  with their sign-in switch and Disconnect.
- **Repositories**. The per-repo controls in Settings: auto-update, rebase bots
  and ignore as icon toggles, one default each for auto-update and rebase bots,
  filters, and a notice for repos that refresh on a schedule.
- **Repositories on a phone**. The same list as cards at 390px, with the label
  on the left and the toggle on the right.
- **Branches on a phone**. A "Polling only" chip marks repos without a webhook,
  linking to Settings.
- **Login**. Passkey sign-in.
- **First-login setup**. Opens once, after the first passkey. For GitHub or
  Forgejo: link your account, install, then see the repositories.
  Shown waiting on the GitHub install.
- **First-login setup, ready**. The same page once GitHub shows its repositories
  and Continue opens, at 390px.

## Screenshots

Every picture below is the real interface filled with made-up data. A nightly
job rebuilds them from the latest code and publishes them to the `screenshots`
branch, which holds one commit and is replaced each time, so they never add to
the history of `main`.

| Page                                     | Light                                                                                                                                                                   | Dark                                                                                                                                                                  |
| ---------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Branches                                 | ![Screenshot of Branches in light mode](https://raw.githubusercontent.com/alrayyes/forge-dashboard/screenshots/branches-light.png)                                      | ![Screenshot of Branches in dark mode](https://raw.githubusercontent.com/alrayyes/forge-dashboard/screenshots/branches-dark.png)                                      |
| Branches on a phone                      | ![Screenshot of Branches on a phone in light mode](https://raw.githubusercontent.com/alrayyes/forge-dashboard/screenshots/branches-phone-light.png)                     | ![Screenshot of Branches on a phone in dark mode](https://raw.githubusercontent.com/alrayyes/forge-dashboard/screenshots/branches-phone-dark.png)                     |
| Scheduled runs                           | ![Screenshot of Scheduled runs in light mode](https://raw.githubusercontent.com/alrayyes/forge-dashboard/screenshots/scheduled-runs-light.png)                          | ![Screenshot of Scheduled runs in dark mode](https://raw.githubusercontent.com/alrayyes/forge-dashboard/screenshots/scheduled-runs-dark.png)                          |
| Scheduled runs on a phone                | ![Screenshot of Scheduled runs on a phone in light mode](https://raw.githubusercontent.com/alrayyes/forge-dashboard/screenshots/scheduled-runs-phone-light.png)         | ![Screenshot of Scheduled runs on a phone in dark mode](https://raw.githubusercontent.com/alrayyes/forge-dashboard/screenshots/scheduled-runs-phone-dark.png)         |
| Deployments                              | ![Screenshot of Deployments in light mode](https://raw.githubusercontent.com/alrayyes/forge-dashboard/screenshots/deployments-light.png)                                | ![Screenshot of Deployments in dark mode](https://raw.githubusercontent.com/alrayyes/forge-dashboard/screenshots/deployments-dark.png)                                |
| Deployments on a phone                   | ![Screenshot of Deployments on a phone in light mode](https://raw.githubusercontent.com/alrayyes/forge-dashboard/screenshots/deployments-phone-light.png)               | ![Screenshot of Deployments on a phone in dark mode](https://raw.githubusercontent.com/alrayyes/forge-dashboard/screenshots/deployments-phone-dark.png)               |
| Needs you                                | ![Screenshot of Needs you in light mode](https://raw.githubusercontent.com/alrayyes/forge-dashboard/screenshots/needs-you-light.png)                                    | ![Screenshot of Needs you in dark mode](https://raw.githubusercontent.com/alrayyes/forge-dashboard/screenshots/needs-you-dark.png)                                    |
| Needs you on a phone                     | ![Screenshot of Needs you on a phone in light mode](https://raw.githubusercontent.com/alrayyes/forge-dashboard/screenshots/needs-you-phone-light.png)                   | ![Screenshot of Needs you on a phone in dark mode](https://raw.githubusercontent.com/alrayyes/forge-dashboard/screenshots/needs-you-phone-dark.png)                   |
| Pull requests                            | ![Screenshot of Pull requests in light mode](https://raw.githubusercontent.com/alrayyes/forge-dashboard/screenshots/pull-requests-light.png)                            | ![Screenshot of Pull requests in dark mode](https://raw.githubusercontent.com/alrayyes/forge-dashboard/screenshots/pull-requests-dark.png)                            |
| Pull request details                     | ![Screenshot of Pull request details in light mode](https://raw.githubusercontent.com/alrayyes/forge-dashboard/screenshots/pull-request-dialog-light.png)               | ![Screenshot of Pull request details in dark mode](https://raw.githubusercontent.com/alrayyes/forge-dashboard/screenshots/pull-request-dialog-dark.png)               |
| Phone sheet                              | ![Screenshot of Phone sheet in light mode](https://raw.githubusercontent.com/alrayyes/forge-dashboard/screenshots/pull-request-sheet-light.png)                         | ![Screenshot of Phone sheet in dark mode](https://raw.githubusercontent.com/alrayyes/forge-dashboard/screenshots/pull-request-sheet-dark.png)                         |
| Pipeline checks                          | ![Screenshot of Pipeline checks in light mode](https://raw.githubusercontent.com/alrayyes/forge-dashboard/screenshots/pipeline-checks-light.png)                        | ![Screenshot of Pipeline checks in dark mode](https://raw.githubusercontent.com/alrayyes/forge-dashboard/screenshots/pipeline-checks-dark.png)                        |
| Issues                                   | ![Screenshot of Issues in light mode](https://raw.githubusercontent.com/alrayyes/forge-dashboard/screenshots/issues-light.png)                                          | ![Screenshot of Issues in dark mode](https://raw.githubusercontent.com/alrayyes/forge-dashboard/screenshots/issues-dark.png)                                          |
| Milestone details                        | ![Screenshot of Milestone details in light mode](https://raw.githubusercontent.com/alrayyes/forge-dashboard/screenshots/milestone-dialog-light.png)                     | ![Screenshot of Milestone details in dark mode](https://raw.githubusercontent.com/alrayyes/forge-dashboard/screenshots/milestone-dialog-dark.png)                     |
| Releases                                 | ![Screenshot of Releases in light mode](https://raw.githubusercontent.com/alrayyes/forge-dashboard/screenshots/releases-light.png)                                      | ![Screenshot of Releases in dark mode](https://raw.githubusercontent.com/alrayyes/forge-dashboard/screenshots/releases-dark.png)                                      |
| Published releases                       | ![Screenshot of Published releases in light mode](https://raw.githubusercontent.com/alrayyes/forge-dashboard/screenshots/releases-published-light.png)                  | ![Screenshot of Published releases in dark mode](https://raw.githubusercontent.com/alrayyes/forge-dashboard/screenshots/releases-published-dark.png)                  |
| Release details                          | ![Screenshot of Release details in light mode](https://raw.githubusercontent.com/alrayyes/forge-dashboard/screenshots/release-dialog-light.png)                         | ![Screenshot of Release details in dark mode](https://raw.githubusercontent.com/alrayyes/forge-dashboard/screenshots/release-dialog-dark.png)                         |
| Bots                                     | ![Screenshot of Bots in light mode](https://raw.githubusercontent.com/alrayyes/forge-dashboard/screenshots/bots-light.png)                                              | ![Screenshot of Bots in dark mode](https://raw.githubusercontent.com/alrayyes/forge-dashboard/screenshots/bots-dark.png)                                              |
| Bot details                              | ![Screenshot of Bot details in light mode](https://raw.githubusercontent.com/alrayyes/forge-dashboard/screenshots/bot-dialog-light.png)                                 | ![Screenshot of Bot details in dark mode](https://raw.githubusercontent.com/alrayyes/forge-dashboard/screenshots/bot-dialog-dark.png)                                 |
| Milestones                               | ![Screenshot of Milestones in light mode](https://raw.githubusercontent.com/alrayyes/forge-dashboard/screenshots/milestones-light.png)                                  | ![Screenshot of Milestones in dark mode](https://raw.githubusercontent.com/alrayyes/forge-dashboard/screenshots/milestones-dark.png)                                  |
| Insights, with Backlog and Time to close | ![Screenshot of Insights, with Backlog and Time to close in light mode](https://raw.githubusercontent.com/alrayyes/forge-dashboard/screenshots/insights-light.png)      | ![Screenshot of Insights, with Backlog and Time to close in dark mode](https://raw.githubusercontent.com/alrayyes/forge-dashboard/screenshots/insights-dark.png)      |
| Audit log                                | ![Screenshot of Audit log in light mode](https://raw.githubusercontent.com/alrayyes/forge-dashboard/screenshots/audit-log-light.png)                                    | ![Screenshot of Audit log in dark mode](https://raw.githubusercontent.com/alrayyes/forge-dashboard/screenshots/audit-log-dark.png)                                    |
| Audit log on a phone                     | ![Screenshot of Audit log on a phone in light mode](https://raw.githubusercontent.com/alrayyes/forge-dashboard/screenshots/audit-log-phone-light.png)                   | ![Screenshot of Audit log on a phone in dark mode](https://raw.githubusercontent.com/alrayyes/forge-dashboard/screenshots/audit-log-phone-dark.png)                   |
| Settings                                 | ![Screenshot of Settings in light mode](https://raw.githubusercontent.com/alrayyes/forge-dashboard/screenshots/settings-light.png)                                      | ![Screenshot of Settings in dark mode](https://raw.githubusercontent.com/alrayyes/forge-dashboard/screenshots/settings-dark.png)                                      |
| Repositories                             | ![Screenshot of Repositories in light mode](https://raw.githubusercontent.com/alrayyes/forge-dashboard/screenshots/repositories-light.png)                              | ![Screenshot of Repositories in dark mode](https://raw.githubusercontent.com/alrayyes/forge-dashboard/screenshots/repositories-dark.png)                              |
| Repositories on a phone                  | ![Screenshot of Repositories on a phone in light mode](https://raw.githubusercontent.com/alrayyes/forge-dashboard/screenshots/repositories-phone-light.png)             | ![Screenshot of Repositories on a phone in dark mode](https://raw.githubusercontent.com/alrayyes/forge-dashboard/screenshots/repositories-phone-dark.png)             |
| Account                                  | ![Screenshot of Account in light mode](https://raw.githubusercontent.com/alrayyes/forge-dashboard/screenshots/account-light.png)                                        | ![Screenshot of Account in dark mode](https://raw.githubusercontent.com/alrayyes/forge-dashboard/screenshots/account-dark.png)                                        |
| Login                                    | ![Screenshot of Login in light mode](https://raw.githubusercontent.com/alrayyes/forge-dashboard/screenshots/login-light.png)                                            | ![Screenshot of Login in dark mode](https://raw.githubusercontent.com/alrayyes/forge-dashboard/screenshots/login-dark.png)                                            |
| First-login setup                        | ![Screenshot of First-login setup in light mode](https://raw.githubusercontent.com/alrayyes/forge-dashboard/screenshots/setup-install-app-light.png)                    | ![Screenshot of First-login setup in dark mode](https://raw.githubusercontent.com/alrayyes/forge-dashboard/screenshots/setup-install-app-dark.png)                    |
| First-login setup, ready, on a phone     | ![Screenshot of First-login setup, ready, on a phone in light mode](https://raw.githubusercontent.com/alrayyes/forge-dashboard/screenshots/setup-ready-phone-light.png) | ![Screenshot of First-login setup, ready, on a phone in dark mode](https://raw.githubusercontent.com/alrayyes/forge-dashboard/screenshots/setup-ready-phone-dark.png) |

Images embedded in a description, a comment, or release notes load through the
server, from the item's own forge only. The server holds the token for a private
repository, so the browser never gets it, and no third party sees the page open.
A GitHub image linked by its `raw.githubusercontent.com` address in a private
repository the app can read loads too: when GitHub refuses the link as written,
the server reads the file through the API with the installation's token. So does
a `github.com/owner/repo/blob/<commit>/path.webp?raw=true` link (or `/raw/`) to
a file in the repository the request names, which must match the link. It never
uses the `token` in the link, which belongs to your browser session. A file the
app can't read, or one that isn't a PNG, JPEG, GIF or WebP image, shows its alt
text. Any other image shows as a link. Clicking an image opens it larger in a
viewer over the dialog, with a Close button, Escape, and a link to open the
original in a new tab; a tall image is capped in height in the text, with a
"View larger" button under it that opens the same viewer, and holds its space
with a placeholder while it loads.

## Install it on a phone or desktop

Forge Board can sit on a home screen or in an app launcher, with its own icon
and no browser bar. In Chrome, choose the install option in the address bar or
menu. On an iPhone, choose Share, then Add to Home Screen, in Safari. The
installed iOS app keeps its own sign-in, so you sign in there once even if
Safari already has a session. Where it can help, Settings shows an Install the
app card under Display: an Install button when your browser offers one, or the
steps for an iPhone, iPad or Android. Other browsers, and the installed app, get
no card.

There is no offline mode: a cached page would show stale pull request state, so
the app needs the server to be reachable. The one service worker only shows
notifications; it caches nothing. To turn them on, see
[Turn on notifications](docs/turn-on-notifications.md).

## Requirements

- **Go 1.27 or newer**, to build.
- **[bun](https://bun.sh)**, to build from source — `bun run build:web` has to
  run before `go build` picks up its output (see
  [Architecture](ARCHITECTURE.md#design)). Not needed to run a pre-built release
  binary or the Docker image, both of which already have that step baked in.
- **256 MiB of memory** for the container (`--memory=256m`). A 64 MiB limit can
  be too little for an instance tracking many repos. See
  [Memory](docs/running.md#memory) for why this is a recommendation and how to
  measure your own peak, and `GET /api/v1/stats/memory` to see what the process
  holds.
- **A passkey-capable browser** to sign in at all — any current Chrome, Safari,
  Firefox or Edge; a phone counts too. Nothing else to install.
- **Somewhere writable for the database** (`DB_PATH`, default
  `/data/forge-dashboard.db`) that survives a restart — registered passkeys,
  sessions, and the owner's encrypted forge credentials live there. In Docker
  that means a mounted volume at `/data`; see [Docker](docs/running.md#docker).
- **`ENCRYPTION_KEY`**, a base64-encoded 32-byte key the process refuses to
  start without — see [Configuration](docs/configuration.md) for how to generate
  one. It's what encrypts the forge tokens at rest; there's no sensible default
  for a secret like this one.
- You link your forges by signing in to them on the setup page, after
  registering, or later on the Account page (Forgejo also in Settings). See
  [Connect GitHub](docs/connect-github.md) and
  [Connect Forgejo](docs/connect-forgejo.md). GitHub sign-in needs a GitHub App:
  set it in the [configuration](docs/configuration.md), or create one from
  Settings.
- **Optional: leaked secrets.** With **`Secret scanning alerts: Read-only`**,
  the **Needs you** page lists open secret scanning alerts. The
  dashboard never asks for the secret. Without the permission, or with secret
  scanning off, nothing is drawn. See
  [Leaked secrets under Needs you](docs/leaked-secrets-under-needs-you.md).
- **Optional: expiring access tokens.** With the organization permission
  **`Personal access tokens: Read-only`**, a fine-grained token an organization
  approved shows under **Needs you** from 7 days before it expires, and can
  notify you once. See
  [Expiring access tokens under Needs you](docs/expiring-access-tokens-under-needs-you.md).
- **Failed scheduled runs.** A scheduled workflow whose last run failed shows
  under **Needs you** with an **Open run** link, until a later run passes.
  **Copy error details** copies the run and its failed jobs' output. On GitHub
  this needs the webhook.
  **Rerun failed checks**, here and on the Scheduled runs tab, reruns the run's
  failed jobs, as can the API and an AI client. See
  [Failed scheduled runs under Needs you](docs/failed-scheduled-runs-under-needs-you.md)
  and
  [Schedules turned off under Needs you](docs/schedules-turned-off-under-needs-you.md).
- **Scheduled workflows.** The server keeps every scheduled workflow with its
  `cron` lines, last scheduled run and next run time, webhook or not, and serves
  them at `GET /api/v1/scheduled-workflows` and to an AI client. One workflow's
  newest scheduled runs and runs by hand are read when asked for. It says when a
  run was due and never started (over a day ago on GitHub, two hours on
  Forgejo), and the **Needs you** count
  lists it, with **Run workflow** where you can, until you hide it or the next
  scheduled run starts. It sends no notification for that. For such a workflow,
  and one with no scheduled run yet, it also says whether you can run it by
  hand, and shows the newest run you started. A schedule GitHub turned off after
  60 days without activity is listed there too, with **Open workflow**, until
  you hide it or turn the workflow on again. One turned off by hand or in a
  fork isn't. The **Scheduled runs** tab of the Branches page shows the list.
  It runs such a workflow from its row, and a row's status pill opens that
  run's jobs. A repository's Branches row carries one chip for its runs that need
  you, which [opens that tab](docs/open-scheduled-runs-from-a-branch-row.md). See
  [Read the Scheduled runs tab](docs/read-the-scheduled-runs-tab.md).
- **Counts on the Branches tabs.** Branches, Scheduled runs, and Deployments each
  show how many of theirs are failing, running or waiting, with the menu's
  icons. See
  [Read the counts on the Branches tabs](docs/read-the-counts-on-the-branches-tabs.md).
- **Hide what you've seen.** Hide one line under **Needs you**, all of a kind or
  the lot, for good or for 7 days, and restore it later. See
  [Hide lines](docs/leaked-secrets-under-needs-you.md#hide-lines).
- **Optional: vulnerability reports.** With
  **`Repository security advisories: Read-only`**, a vulnerability someone
  reported to you privately and that awaits your answer shows under **Needs
  you** with its repository, severity and age, never its title or description.
  See [Leaked secrets under Needs you](docs/leaked-secrets-under-needs-you.md).
- **Optional: code scanning alerts.** With
  **`Code scanning alerts: Read-only`**, the server can read a repository's open
  code scanning alerts. It keeps the rule, severity and link, never the code or
  the message. The Security alerts dialog lists them and the pill counts them.
- **Optional: failing push mirrors.** A Forgejo repository whose push mirror
  fails shows under **Needs you** with the mirror's host, the reason and how
  long it has failed, never the mirror's address. **Sync now** asks Forgejo to
  sync it. Your account must own or administer the repository. See
  [Failing push mirrors under Needs you](docs/failing-push-mirrors-under-needs-you.md).
- **Optional: mentions and review requests.** An unread Forgejo notification
  that mentions you, is assigned to you or asks for your review shows under
  **Needs you** until you read it there, or until it is merged or closed and
  doesn't mention you. Turn it on from **Account**. GitHub
  notifications aren't shown. A new mention or assignment can notify your
  devices too. See
  [Mentions and review requests under Needs you](docs/mentions-and-review-requests-under-needs-you.md).
- **Optional: offline runners.** A self-hosted runner on a followed repository,
  on GitHub or Forgejo, that two checks in a row saw offline shows under **Needs
  you**. GitHub needs **Administration: Read-only**, which the App already asks
  for. For an organization's runners, add the optional **Self-hosted runners:
  Read-only** organization permission, as
  [Which runners it checks](docs/running.md#which-runners-it-checks) explains.
  When no runner of the repository or its organization is online, the line also
  counts the runs waiting for it, and those rows say so. See
  [Offline runners under Needs you](docs/offline-runners-under-needs-you.md).
- **Optional: access changes.** A new deploy key, a new collaborator or a
  repository made public shows under **Needs you** with an **Open** link. On
  GitHub these come from the webhook and need the **`Deployments: Read-only`**
  and **`Members: Read-only`** (organization) permissions for the first two. On
  Forgejo they come from an hourly read of repositories the account owns or
  administers. Nothing of a key is stored. A new line can
  [notify your devices](docs/turn-on-notifications.md). See
  [Review new access](docs/review-new-access.md).
- **Optional: package pills.** A repo's row shows a small pill beside its
  release tag for each kind of package (npm, container, …) published for that
  version, linked to the package. These come from the webhook, on GitHub and on
  Forgejo, and need the **`Packages`** event ticked on GitHub; there is no extra
  permission. A package published before the webhook was set up shows after the
  next release. See [Read the package pill](docs/read-the-package-pill.md).
- **Shipped in.** An issue or pull request that a release's notes name shows a
  **Shipped in v1.4.0** pill that opens the release dialog; a modified click
  goes to the forge. See
  [Read the shipped-in pill](docs/read-the-shipped-in-pill.md).
- **Optional: deployments.** With **`Deployments: Read-only`**, a GitHub repo's
  row gets a **Deployed** line with each environment, what it runs and how long
  ago, and a failed deploy shows what is still live, also under **Needs you**
  until the next one succeeds. Without the permission nothing is drawn. An App
  created from Settings asks for **Read and write**, which also lets the board
  approve a waiting deployment, from its row on the Deployments tab among other
  places; add it by hand on an older one. A deployment you can approve gets a
  line with an **Approve** button under **Needs you**, whatever tag or branch
  started it. See
  [Read the Branches page](docs/read-the-branches-page.md) and
  [Read the Deployed line](docs/read-the-deployed-line.md).
- **Optional: included Actions use.** With the **`Administration: Read-only`**
  and **`Organization plan: Read-only`** organization permissions, Insights, the
  API and MCP report what an organization has left of this month's
  included GitHub Actions use. The **`Plan: Read-only`** account permission does
  the same for your linked personal account, and an App created from Settings asks
  for it; add it by hand on an older one. See
  [Read the GitHub Actions allowance](docs/actions-allowance.md).
- **Optional: advisories.** Read-only access is enough. The GitHub App reads
  Dependabot alerts with **`Dependabot alerts: Read-only`**. Alerts must also be
  switched on for the repo. Without access the page shows advisories as unknown,
  not zero; a rate limit or a GitHub error does the same. Answers are cached for
  fifteen minutes, so a fix can take that long to show unless you click Refresh
  now. A GitHub App can take longer. See
  [When advisories can't be read](docs/fix-advisories-that-cant-be-read.md).
  Forgejo has no alerts of its own. Its advisories come from the repo's lock
  files, matched against [OSV](https://osv.dev), and only if you switch that on:
  see [Privacy](#privacy). If OSV can't be reached or a lock file can't be read,
  the Branches page says so instead of showing nothing. When some packages were
  left out for not being public, the count reads "at least".

## Privacy

The dashboard talks to your forges and to nothing else, with three exceptions.
The first isn't optional but sends nothing about you: when GitHub can't be
reached, it reads GitHub's public status page (`www.githubstatus.com`) to say
whether GitHub reports an incident, at most once a minute and never while GitHub
works. That request carries no token, account, or repo name, but
githubstatus.com still sees the server's IP address and the `User-Agent` of the
request, and there is no setting to turn it off.

The second is avatars. When a forge gives an avatar address on Gravatar
(`gravatar.com`, `secure.gravatar.com`) or Libravatar (`seccdn.libravatar.org`,
`cdn.libravatar.org`), or one that redirects there, the server fetches that
image. Those services receive the avatar hash in the address, the server's IP
address and the `User-Agent` of the request, and no token. Your browser still
only talks to the dashboard. This is on by default. Set `FEDERATED_AVATARS=off`
and the server asks none of those four hosts; the author shows an initial
instead. A Forgejo instance you saved that is itself on one of them still serves
its own images.

The third is opt-in. Forgejo has no dependency alerts, so the dashboard can
match a repo's lock files against the public [OSV](https://osv.dev) database
instead. That is off by default. Set `OSV_ADVISORIES=on` to turn it on.

When it is on, **the package names and versions in each Forgejo repo's lock
files, in the root or any subdirectory (`package-lock.json`, `bun.lock`,
`composer.lock`, `poetry.lock`, `uv.lock`, `Cargo.lock` and `go.mod`) are sent
to `api.osv.dev`**, private repos included. Only some things are kept out,
namely Go modules on the Forgejo host itself, and packages that a lock file
shows don't come from the public registry of their ecosystem (Composer's doesn't
say, so its packages are all sent). A private Go module on another host, or a
private scoped package on the public npm registry, is still sent by name, which
is why this is off by default, so think before enabling it on a server that
holds private repos. Nothing else is sent: no repo name, URL, or token. The
dashboard logs a line at startup when it is on, and a warning when the value is
neither `on` nor `off`, which leaves it off. While it is off, Forgejo rows say
the repo was not checked. GitHub repos are not affected: they read Dependabot
alerts from GitHub. See
[Check advisories on Forgejo](docs/check-advisories-on-forgejo.md).

Images in descriptions and comments, and avatars, come from the forge's own
hosts through the server. The app's Privacy page lists what it stores, seals,
logs and sends.

## Documentation

The app shows the pages for people who use it at `/help`, signed in or not: an
index of task groups (Get connected, Merge pull requests, Fix a problem,
Understand the board), then the full docs on GitHub. The pages are the files
below that [`docs-list.ts`](web/src/lib/help/docs-list.ts) names, built into the
binary, so the pages themselves fetch nothing from GitHub. A new page is 500
words or fewer ([how to add one](CONTRIBUTING.md#add-a-help-page)); the longer
pages below are being rewritten as short ones. A link in them to another site
opens in a new tab, and says so with an icon and, for a screen reader, "(opens
in a new tab)". The footer, the phone More sheet and (on a desktop) the account
menu link to it, and so do Privacy, Settings and the board's notices: nothing in
`web/src` links to a docs file on a code host (`web/src/help-links.test.ts`
checks it).

- [Who is marked as an outside contributor](docs/who-is-marked-as-an-outside-contributor.md)
- [Read a pull request row](docs/read-a-pull-request-row.md),
  [open a pull request pop-up](docs/open-a-pull-request-pop-up.md),
  [read the pull request details](docs/read-the-pull-request-details.md),
  [when the pop-up can't reach the forge](docs/when-the-pop-up-cant-reach-the-forge.md),
  [labels on a row](docs/labels-on-a-row.md),
  [repositories on a row](docs/repositories-on-a-row.md),
  [find a pull request by number](docs/find-a-pull-request-by-number.md),
  [read the result bar](docs/read-the-result-bar.md),
  [see which issues a pull request closes](docs/see-which-issues-a-pull-request-closes.md),
  [how references and mentions are read](docs/how-references-and-mentions-are-read.md),
  [use the Releases and Bots pages](docs/use-the-releases-and-bots-pages.md),
  [find and open a release](docs/find-and-open-a-release.md),
  [merge the same update in several repositories](docs/merge-the-same-update-in-several-repositories.md),
  [filter pull requests by status](docs/filter-pull-requests-by-status.md),
  [when no pull request matches](docs/when-no-pull-request-matches.md) and
  [hide a pull request](docs/hide-a-pull-request.md).
- [Close a pull request](docs/close-a-pull-request.md): from the pop-up's state
  pill, with a comment if you like, and undo it.
- [Pull request pages: how they work](docs/design/pull-request-pages.md): the
  long reference behind those pages.
- [What every control is for, and how it looks](docs/design/control-roles.md):
  which one button in a row is solid accent, and what the rest look like.
- [Read the Issues page](docs/read-the-issues-page.md),
  [read an issue's pop-up](docs/read-an-issue-pop-up.md),
  [close an issue](docs/close-an-issue.md),
  [find an issue](docs/find-an-issue.md),
  [hide issues you don't want](docs/hide-issues-you-dont-want.md),
  [read a milestone dialog](docs/read-a-milestone-dialog.md) and
  [which pull requests fix an issue](docs/which-pull-requests-fix-an-issue.md).
- [Issues: how the page works](docs/design/issues.md): the long reference for
  the Issues page and its API.
- [Read the Milestones page](docs/read-the-milestones-page.md),
  [close or reopen a milestone](docs/close-or-reopen-a-milestone.md) and
  [Milestones: how the page works](docs/design/milestones.md).
- [Read the Branches page](docs/read-the-branches-page.md),
  [read its Scheduled runs tab](docs/read-the-scheduled-runs-tab.md),
  [open it from a branch row](docs/open-scheduled-runs-from-a-branch-row.md),
  [read its Deployments tab](docs/read-the-deployments-tab.md),
  [open a deployment's checks](docs/open-a-deployments-checks.md),
  [approve from it](docs/approve-from-the-deployments-tab.md),
  [filter it](docs/filter-the-branches-page.md),
  [read the advisory dialog](docs/read-the-advisory-dialog.md),
  [check advisories on Forgejo](docs/check-advisories-on-forgejo.md),
  [fix advisories that can't be read](docs/fix-advisories-that-cant-be-read.md),
  [rerun or cancel a branch pipeline](docs/rerun-or-cancel-a-branch-pipeline.md)
  and [run a workflow by hand](docs/run-a-workflow-by-hand.md).
- [Main branches: how the page works](docs/design/main-branches.md): the
  reference behind the page and `GET /api/v1/main-branches`.
- [How the board stays current](docs/how-the-board-stays-current.md),
  [read the live control](docs/read-the-live-control.md),
  [when a forge is slow or can't be reached](docs/when-a-forge-is-slow-or-cant-be-reached.md),
  [after a restart](docs/after-a-restart.md),
  [read the navigation counts](docs/read-the-navigation-counts.md) and
  [follow a pipeline live](docs/follow-a-pipeline-live.md).
- Filters:
  [which choices a page offers](docs/which-filter-choices-a-page-offers.md),
  [what a filter shows with nothing picked](docs/what-a-filter-shows-with-nothing-picked.md),
  [the label, repo and author filters](docs/use-the-label-repo-and-author-filters.md),
  [remember your filters](docs/remember-your-filters.md),
  [link to a filtered page](docs/link-to-a-filtered-page.md) and
  [filter on a phone](docs/filter-on-a-phone.md).
- [Live updates and filters: how it works](docs/design/live-updates.md): the
  long reference, with the stream, the status endpoint and the failure rules.
- [API](docs/api.md): the HTTP endpoints, the OpenAPI contract, and the MCP
  endpoint.
- Rate limits:
  [why a forge limits your requests](docs/why-the-forge-limits-your-requests.md),
  [how to read the gauges](docs/read-the-rate-limit-gauges.md),
  [what to do when the limit is reached](docs/when-the-rate-limit-is-reached.md)
  and
  [the reserve for your own actions](docs/the-reserve-for-your-own-actions.md).
- Insights: [read the age charts](docs/read-the-age-charts.md).
- [Keep a whole page up to date](docs/keep-a-page-up-to-date.md): one setting
  for every pull request on the Pull requests or Bots page.
- Accounts and sign-in:
  [sign in with a passkey](docs/sign-in-with-a-passkey.md),
  [when sign-in says to wait](docs/when-sign-in-says-to-wait.md),
  [set up your board](docs/set-up-your-board.md),
  [set up with GitHub](docs/set-up-with-github.md),
  [set up with Forgejo](docs/set-up-with-forgejo.md),
  [connect GitHub](docs/connect-github.md),
  [connect Forgejo](docs/connect-forgejo.md),
  [disconnect a forge](docs/disconnect-a-forge.md),
  [move to another Forgejo instance](docs/move-to-another-forgejo-instance.md),
  [sign in with a forge account](docs/sign-in-with-a-forge-account.md),
  [use an API token](docs/use-an-api-token.md) and
  [connect an AI client](docs/connect-an-ai-client.md).
- [Configuration](docs/configuration.md): every environment variable, how
  repositories are discovered and the GitHub App option.
- [Create a GitHub App from Settings](docs/create-a-github-app-from-settings.md)
  and [by hand](docs/create-a-github-app-by-hand.md): make the App, then
  [set its permissions](docs/set-the-github-app-permissions.md),
  [save it in the board](docs/use-a-github-app-you-already-have.md),
  [install it](docs/install-the-github-app.md),
  [replace or reset it](docs/replace-or-reset-a-github-app.md) and fix what goes
  wrong ([creation](docs/fix-github-app-creation-errors.md),
  [sign-in](docs/fix-github-app-sign-in-errors.md)).
- [Running it](docs/running.md): building and starting the app, and running the
  Docker image with its health check.
- [Deployment](docs/deployment.md): where the project's own instance runs.
- [The changelog page](docs/changelog-page.md): the page the footer version
  links to.
- [Why a repo has no webhook](docs/why-a-repo-has-no-webhook.md),
  [let the dashboard manage webhooks](docs/let-the-dashboard-manage-webhooks.md),
  [which events they listen for](docs/which-events-the-webhook-listens-for.md),
  [how the dashboard looks after them](docs/how-the-dashboard-looks-after-its-webhooks.md),
  [how fast the board reacts](docs/how-fast-the-board-reacts-to-a-webhook.md)
  and
  [fixing one that isn't updating](docs/fix-a-webhook-that-isnt-updating.md).
- [Webhooks: how deliveries are used](docs/design/webhooks.md): the reference
  for how the dashboard reads each delivery.
- [What works differently on each forge](docs/what-works-differently-on-each-forge.md):
  where GitHub and Forgejo differ, and what the dashboard does instead.
- [What the dashboard estimates](docs/what-the-dashboard-estimates.md): what
  neither forge states, and where a guess can be wrong.
- [When a Forgejo conflict isn't confirmed](docs/when-a-forgejo-conflict-isnt-confirmed.md):
  why Forgejo can only guess at a conflict, and what settles it.
- [Error pages](docs/error-pages.md): the app's own 404 and 500 pages and what
  they show.
- [Component catalogue](docs/storybook.md): the Storybook stories, and the
  screenshots and accessibility scan that run over them, and the component tests
  (`bun run test:components`). `bun run storybook:screenshots` writes a desktop,
  a phone and a dark PNG per story to `docs/storybook/`. CI keeps the same
  pictures from every push to `main`.
- [Reports](docs/reports.md): the test, coverage, and Lighthouse reports
  published after every green push to `main`.
- [Architecture](ARCHITECTURE.md#design): the design choices behind the app,
  from passkey login to the MCP endpoint and the single binary.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md) for the toolchain, the hooks, and how a
change gets reviewed and released. [ARCHITECTURE.md](ARCHITECTURE.md) is the
one-page map of how the pieces fit, and [the decision records](docs/adr/) record
why the big choices went the way they did.

## Licence

[AGPL-3.0](LICENSE). Chosen over the plain GPL-3.0 this project started under
because AGPL's network-use clause also covers running a modified copy as a
hosted service, which GPL alone doesn't.

### Fonts

The app serves its own fonts, so a page never contacts another host to render
text. IBM Plex Sans (400, 500, 600, 700) and IBM Plex Mono (400, 500, 600) come
from the pinned `@fontsource/ibm-plex-sans` and `@fontsource/ibm-plex-mono`
packages, bundled by the web build in the Latin and Latin Extended subsets, with
`font-display: swap`. IBM Plex is released under
[OFL-1.1](https://openfontlicense.org/), the SIL open font licence, which allows
bundling and redistribution with this app.

### Forge logos

The GitHub and Forgejo logos are copies from Simple Icons. The Forgejo logo is
by Caesar Schinas, under CC BY-SA 4.0. See
[the third-party notices](THIRD-PARTY-NOTICES.md).
