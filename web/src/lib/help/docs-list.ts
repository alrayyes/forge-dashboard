// The end-user docs Help ships. Each slug is a file in docs/. Only docs listed
// here are built into the app (vite.config.ts), and scripts/check-help-docs.ts
// fails on a file under docs/ that is neither here nor in NOT_IN_HELP, so a new
// doc needs a decision. Plain data: the Vite config and the check script read
// it too.
//
// USER_DOCS holds short pages grouped by task, the ones the index shows. The
// check script fails on one over MAX_WORDS words. OLD_ADDRESSES keeps the
// address of each long page they replaced.
// To add a page, see "Add a Help page" in CONTRIBUTING.md.
export interface UserDoc {
  slug: string;
  title: string;
  description: string;
}

export const HELP_GROUPS = [
  { id: 'connect', title: 'Get connected' },
  { id: 'merge', title: 'Merge pull requests' },
  { id: 'fix', title: 'Fix a problem' },
  { id: 'understand', title: 'Understand the board' },
] as const;

export type GroupId = (typeof HELP_GROUPS)[number]['id'];

export interface WrittenDoc extends UserDoc {
  group: GroupId;
}

// The longest a page of USER_DOCS may be, in words.
export const MAX_WORDS = 500;

export const USER_DOCS: readonly WrittenDoc[] = [
  {
    slug: 'why-cant-i-merge-this',
    title: "Why can't I merge this?",
    description: 'Each reason a row is blocked or waiting, and what to press.',
    group: 'merge',
  },
  {
    slug: 'what-a-row-offers',
    title: 'What a row offers',
    description: 'The buttons and switches a row draws for each state.',
    group: 'merge',
  },
  {
    slug: 'merge-when-checks-pass',
    title: 'Merge when checks pass',
    description: 'Turn on Auto-merge, and what it waits for.',
    group: 'merge',
  },
  {
    slug: 'use-a-merge-queue',
    title: 'Use a merge queue',
    description: 'What a queued row says, and what happens when it drops out.',
    group: 'merge',
  },
  {
    slug: 'bring-a-branch-up-to-date',
    title: 'Bring a branch up to date',
    description: 'Update a branch that is behind, or ask a bot to rebase it.',
    group: 'merge',
  },
  {
    slug: 'rerun-failed-checks',
    title: 'Rerun failed checks',
    description: "Start failed jobs again, and what to do when you can't.",
    group: 'merge',
  },
  {
    slug: 'run-a-workflow-by-hand',
    title: 'Run a workflow by hand',
    description: 'Start a workflow that only runs when you ask.',
    group: 'understand',
  },
  {
    slug: 'merge-stacked-pull-requests',
    title: 'Merge stacked pull requests',
    description: 'Spot a stack, and merge its pull requests in order.',
    group: 'merge',
  },
  {
    slug: 'defaults-for-every-repository',
    title: 'Defaults for every repository',
    description: 'Set Auto-update and Rebase bots once for all repositories.',
    group: 'merge',
  },
  {
    slug: 'update-branches-automatically',
    title: 'Update branches automatically',
    description: 'Let the dashboard bring behind branches up to date.',
    group: 'merge',
  },
  {
    slug: 'keep-a-page-up-to-date',
    title: 'Keep a whole page up to date',
    description: 'One setting for every pull request on a page.',
    group: 'merge',
  },
  {
    slug: 'act-on-many-pull-requests',
    title: 'Act on many pull requests',
    description: 'Update, rebase or rerun every pull request a page lists.',
    group: 'merge',
  },
  {
    slug: 'merge-the-same-update-in-several-repositories',
    title: 'Merge the same update in several repositories',
    description: 'One bot update across repositories, merged in one run.',
    group: 'merge',
  },
  {
    slug: 'read-the-pipeline-panel',
    title: 'Read the pipeline panel',
    description: 'What the states mean, failed output, and which run opens.',
    group: 'understand',
  },
  {
    slug: 'delete-the-source-branch',
    title: 'Delete the source branch',
    description:
      'When a merge through the API deletes the branch, and when not.',
    group: 'merge',
  },
  {
    slug: 'fix-a-missing-token-permission',
    title: 'Fix a missing token permission',
    description: 'What to grant when the forge refuses an action.',
    group: 'merge',
  },
  {
    slug: 'when-a-forge-cant-be-reached',
    title: "When a forge can't be reached",
    description: 'What the board shows while a forge is down, and what to do.',
    group: 'fix',
  },
  {
    slug: 'when-an-action-is-refused',
    title: 'When an action is refused',
    description: 'Why a button locks or stays clickable after a refusal.',
    group: 'fix',
  },
  {
    slug: 'when-a-run-is-held-or-doesnt-start',
    title: "When a run is held or doesn't start",
    description: 'Runs waiting for approval, and runs that end before a job.',
    group: 'fix',
  },
  {
    slug: 'when-a-pull-request-is-empty',
    title: 'When a pull request is empty',
    description:
      'Why auto-merge was cancelled on a pull request with nothing left.',
    group: 'fix',
  },
  {
    slug: 'when-a-bot-rebase-is-waiting',
    title: 'When a bot rebase is waiting',
    description: 'What the row shows while Dependabot or Renovate rebases.',
    group: 'fix',
  },
  {
    slug: 'queue-an-update-for-the-rate-limit',
    title: 'Queue an update for the rate limit',
    description: 'Run Update branch when the forge budget comes back.',
    group: 'fix',
  },
  {
    slug: 'when-a-forgejo-conflict-isnt-confirmed',
    title: "When a Forgejo conflict isn't confirmed",
    description:
      'Why Forgejo can only guess at a conflict, and what settles it.',
    group: 'fix',
  },
  {
    slug: 'what-the-dashboard-estimates',
    title: 'What the dashboard estimates',
    description:
      "What the forge doesn't state, and where a guess can be wrong.",
    group: 'understand',
  },
  {
    slug: 'what-works-differently-on-each-forge',
    title: 'What works differently on each forge',
    description: 'The differences between GitHub and Forgejo that you notice.',
    group: 'understand',
  },
  {
    slug: 'why-the-forge-limits-your-requests',
    title: 'Why a forge limits your requests',
    description:
      'How GitHub and Forgejo limit requests, and why a budget runs out.',
    group: 'understand',
  },
  {
    slug: 'read-the-rate-limit-gauges',
    title: 'Read the rate limit gauges',
    description: 'What each level means and what the dashboard does meanwhile.',
    group: 'understand',
  },
  {
    slug: 'read-the-age-charts',
    title: 'Read the age charts',
    description: 'What a row on an Insights age chart shows when you pick it.',
    group: 'understand',
  },
  {
    slug: 'actions-allowance',
    title: 'Read the GitHub Actions allowance',
    description:
      "What's left of the free Actions use, and why a figure is missing.",
    group: 'understand',
  },
  {
    slug: 'the-reserve-for-your-own-actions',
    title: 'The reserve for your own actions',
    description: 'The part of a budget background work leaves for you.',
    group: 'understand',
  },
  {
    slug: 'when-the-rate-limit-is-reached',
    title: 'When the rate limit is reached',
    description: 'What stays open when a budget is spent, and what to change.',
    group: 'fix',
  },
  {
    slug: 'sign-in-with-a-passkey',
    title: 'Sign in with a passkey',
    description:
      'Your first passkey, more of them, and what to do if you lose them.',
    group: 'connect',
  },
  {
    slug: 'when-sign-in-says-to-wait',
    title: 'When sign-in says to wait',
    description: 'Why sign-in limits one address, and how a proxy changes it.',
    group: 'connect',
  },
  {
    slug: 'turn-on-notifications',
    title: 'Turn on notifications',
    description: 'Get a notice on this device, and choose what it is for.',
    group: 'connect',
  },
  {
    slug: 'set-up-your-board',
    title: 'Set up your board',
    description: 'Link GitHub or Forgejo the first time you sign in.',
    group: 'connect',
  },
  {
    slug: 'set-up-with-github',
    title: 'Set up with GitHub',
    description: 'Own a new board with your GitHub account, no passkey.',
    group: 'connect',
  },
  {
    slug: 'set-up-with-forgejo',
    title: 'Set up with Forgejo',
    description: 'Own a new board with your Forgejo account, no passkey.',
    group: 'connect',
  },
  {
    slug: 'connect-github',
    title: 'Connect GitHub',
    description: 'Link an account or an App installation.',
    group: 'connect',
  },
  {
    slug: 'connect-forgejo',
    title: 'Connect Forgejo',
    description: 'Link an account on your instance.',
    group: 'connect',
  },
  {
    slug: 'disconnect-a-forge',
    title: 'Disconnect a forge',
    description: 'What Disconnect unlinks, and what it keeps.',
    group: 'connect',
  },
  {
    slug: 'move-to-another-forgejo-instance',
    title: 'Move to another Forgejo instance',
    description: 'Which choices go when the instance address changes.',
    group: 'connect',
  },
  {
    slug: 'sign-in-with-a-forge-account',
    title: 'Sign in with a forge account',
    description:
      'Let a connected GitHub or Forgejo account open the dashboard.',
    group: 'connect',
  },
  {
    slug: 'use-an-api-token',
    title: 'Use an API token',
    description: 'Create, use and revoke a token for scripts.',
    group: 'connect',
  },
  {
    slug: 'connect-an-ai-client',
    title: 'Connect an AI client',
    description:
      "Point Claude or another client at the dashboard's MCP endpoint.",
    group: 'connect',
  },
  {
    slug: 'what-an-ai-client-can-do',
    title: 'What an AI client can do',
    description: 'The tools the MCP endpoint offers, and which of them write.',
    group: 'connect',
  },
  {
    slug: 'create-a-github-app-from-settings',
    title: 'Create a GitHub App from Settings',
    description: 'Let the dashboard make its own GitHub App for you.',
    group: 'connect',
  },
  {
    slug: 'create-a-github-app-by-hand',
    title: 'Create a GitHub App by hand',
    description: 'Make the App on GitHub and fill in each setting.',
    group: 'connect',
  },
  {
    slug: 'set-the-github-app-permissions',
    title: "Set the GitHub App's permissions",
    description: 'Which permissions the App needs, and what each is for.',
    group: 'connect',
  },
  {
    slug: 'install-the-github-app',
    title: 'Install the GitHub App',
    description:
      'Link your account and install the App there or on an organization.',
    group: 'connect',
  },
  {
    slug: 'use-a-github-app-you-already-have',
    title: 'Use a GitHub App you already have',
    description: 'Save an existing App in the board, or swap the saved one.',
    group: 'connect',
  },
  {
    slug: 'delete-and-recreate-a-github-app',
    title: 'Delete and recreate a GitHub App',
    description: 'Start over with a new App from the board.',
    group: 'connect',
  },
  {
    slug: 'replace-or-reset-a-github-app',
    title: 'Replace or reset a GitHub App',
    description: 'Rotate a secret, forget a saved App or disconnect.',
    group: 'connect',
  },
  {
    slug: 'github-app-webhooks',
    title: 'GitHub App webhooks and addresses',
    description:
      'Why the App webhook stays off, and what needs a public address.',
    group: 'connect',
  },
  {
    slug: 'fix-github-app-creation-errors',
    title: 'Fix GitHub App creation errors',
    description: 'What each message from Create a GitHub App means.',
    group: 'fix',
  },
  {
    slug: 'fix-github-app-webhook-errors',
    title: 'Fix a GitHub App webhook that was not set',
    description:
      'Why saving an App could not set its webhook, and what to check.',
    group: 'fix',
  },
  {
    slug: 'fix-github-app-sign-in-errors',
    title: 'Fix GitHub App sign-in and install errors',
    description: 'What to do when connecting or installing the App fails.',
    group: 'fix',
  },
  {
    slug: 'why-a-repo-has-no-webhook',
    title: 'Why a repo has no webhook',
    description: 'What each reason means, and what to do about it.',
    group: 'fix',
  },
  {
    slug: 'let-the-dashboard-manage-webhooks',
    title: 'Let the dashboard manage webhooks',
    description: 'The token scopes and permissions it needs on each forge.',
    group: 'connect',
  },
  {
    slug: 'which-events-the-webhook-listens-for',
    title: 'Which events the webhook listens for',
    description: 'What each live update depends on, on GitHub and Forgejo.',
    group: 'understand',
  },
  {
    slug: 'how-the-dashboard-looks-after-its-webhooks',
    title: 'How the dashboard looks after its webhooks',
    description: 'What it creates, repairs and rewrites on its own.',
    group: 'understand',
  },
  {
    slug: 'how-fast-the-board-reacts-to-a-webhook',
    title: 'How fast the board reacts to a webhook',
    description: 'The wait after a push, and what fetches nothing.',
    group: 'understand',
  },
  {
    slug: 'fix-a-webhook-that-isnt-updating',
    title: "Fix a webhook that isn't updating",
    description: 'Start from the symptom and find the cause.',
    group: 'fix',
  },
  {
    slug: 'read-the-branches-page',
    title: 'Read the Branches page',
    description: 'What a row shows, how it is ordered and when it is stale.',
    group: 'understand',
  },
  {
    slug: 'read-the-counts-on-the-branches-tabs',
    title: 'Read the counts on the Branches tabs',
    description: 'What the icons and numbers on each tab stand for.',
    group: 'understand',
  },
  {
    slug: 'read-the-scheduled-runs-tab',
    title: 'Read the Scheduled runs tab',
    description: 'Every scheduled workflow, its last run and its next one.',
    group: 'understand',
  },
  {
    slug: 'open-scheduled-runs-from-a-branch-row',
    title: 'Open scheduled runs from a branch row',
    description: "What a row's chip counts, and where pressing it lands.",
    group: 'understand',
  },
  {
    slug: 'read-the-deployments-tab',
    title: 'Read the Deployments tab',
    description: 'What is live, failed or waiting in every environment.',
    group: 'understand',
  },
  {
    slug: 'approve-from-the-deployments-tab',
    title: 'Approve from the Deployments tab',
    description: 'Approve a waiting deployment from its row.',
    group: 'understand',
  },
  {
    slug: 'open-a-deployments-checks',
    title: "Open a deployment's checks",
    description: 'The jobs and failed step of the run that deployed.',
    group: 'understand',
  },
  {
    slug: 'open-a-scheduled-runs-checks',
    title: "Open a scheduled run's checks",
    description: "A run's jobs, its failed step and the rerun button.",
    group: 'understand',
  },
  {
    slug: 'read-the-deployed-line',
    title: 'Read the Deployed line',
    description: 'Where a repo is deployed, and what a failed deploy shows.',
    group: 'understand',
  },
  {
    slug: 'filter-the-branches-page',
    title: 'Filter the Branches page',
    description:
      'Narrow the list by status, forge, advisories, author or date.',
    group: 'understand',
  },
  {
    slug: 'open-what-needs-you',
    title: 'Open what needs you',
    description: 'The bell, when it shows, the page it opens and its filter.',
    group: 'understand',
  },
  {
    slug: 'approve-from-needs-you',
    title: 'Approve a waiting run from Needs you',
    description: 'One button for the runs that wait for you.',
    group: 'understand',
  },
  {
    slug: 'leaked-secrets-under-needs-you',
    title: 'Leaked secrets under Needs you',
    description: 'What a line says, hiding lines and what it needs.',
    group: 'understand',
  },
  {
    slug: 'failed-scheduled-runs-under-needs-you',
    title: 'Failed scheduled runs under Needs you',
    description: 'When the line shows, and when it goes.',
    group: 'understand',
  },
  {
    slug: 'schedules-turned-off-under-needs-you',
    title: 'Schedules turned off under Needs you',
    description: 'Why the line shows, and when it goes.',
    group: 'understand',
  },
  {
    slug: 'what-a-schedule-line-shows',
    title: 'What a schedule line shows',
    description: 'The schedule, runs and actions under a Needs you line.',
    group: 'understand',
  },
  {
    slug: 'offline-runners-under-needs-you',
    title: 'Offline runners under Needs you',
    description:
      'Spot a self-hosted runner that is offline, and the runs it holds up.',
    group: 'understand',
  },
  {
    slug: 'expiring-access-tokens-under-needs-you',
    title: 'Expiring access tokens under Needs you',
    description: 'Which tokens are listed, and what it needs.',
    group: 'understand',
  },
  {
    slug: 'failing-push-mirrors-under-needs-you',
    title: 'Failing push mirrors under Needs you',
    description: 'Spot a Forgejo push mirror that fails, and sync it now.',
    group: 'understand',
  },
  {
    slug: 'mentions-and-review-requests-under-needs-you',
    title: 'Mentions and review requests under Needs you',
    description: 'Turn on Forgejo notifications, and when a line goes.',
    group: 'understand',
  },
  {
    slug: 'review-new-access',
    title: 'Review new access',
    description:
      'New deploy keys, collaborators and public repositories under Needs you.',
    group: 'understand',
  },
  {
    slug: 'read-the-package-pill',
    title: 'Read the package pill',
    description: 'The package kinds beside a release tag, and what they need.',
    group: 'understand',
  },
  {
    slug: 'read-the-shipped-in-pill',
    title: 'Read the shipped-in pill',
    description: 'Which release carried an issue or pull request.',
    group: 'understand',
  },
  {
    slug: 'read-the-advisory-dialog',
    title: 'Read the advisory dialog',
    description: 'The advisories behind a count, and how fresh they are.',
    group: 'understand',
  },
  {
    slug: 'check-advisories-on-forgejo',
    title: 'Check advisories on Forgejo',
    description: 'Turn on lock-file checks and learn what they send.',
    group: 'connect',
  },
  {
    slug: 'fix-advisories-that-cant-be-read',
    title: "Fix advisories that can't be read",
    description: 'Give the token the Dependabot permission it lacks.',
    group: 'fix',
  },
  {
    slug: 'rerun-or-cancel-a-branch-pipeline',
    title: 'Rerun or cancel a branch pipeline',
    description: 'Start failed jobs again or stop a run from the panel.',
    group: 'fix',
  },
  {
    slug: 'read-the-issues-page',
    title: 'Read the Issues page',
    description: 'What a row shows and the pull request pills on it.',
    group: 'understand',
  },
  {
    slug: 'read-the-milestones-page',
    title: 'Read the Milestones page',
    description: 'Every milestone in one list, with its progress and due date.',
    group: 'understand',
  },
  {
    slug: 'close-or-reopen-a-milestone',
    title: 'Close or reopen a milestone',
    description: 'Do it from its row on the Milestones page.',
    group: 'understand',
  },
  {
    slug: 'read-an-issue-pop-up',
    title: "Read an issue's pop-up",
    description: 'The description, the Related band and how pop-ups chain.',
    group: 'understand',
  },
  {
    slug: 'close-an-issue',
    title: 'Close an issue',
    description: 'Close or reopen from the pop-up, and what the token needs.',
    group: 'merge',
  },
  {
    slug: 'find-an-issue',
    title: 'Find an issue',
    description: 'Search by title, number or milestone, and hide titles.',
    group: 'understand',
  },
  {
    slug: 'hide-issues-you-dont-want',
    title: "Hide issues you don't want",
    description: 'Settings that keep issues and the Dependency Dashboard out.',
    group: 'understand',
  },
  {
    slug: 'read-a-milestone-dialog',
    title: 'Read a milestone dialog',
    description: 'The counts, the sections and the issues inside a milestone.',
    group: 'understand',
  },
  {
    slug: 'which-image-addresses-work',
    title: 'Which image addresses work',
    description: 'What the details dialog shows, and what stays a link.',
    group: 'understand',
  },
  {
    slug: 'which-pull-requests-fix-an-issue',
    title: 'Which pull requests fix an issue',
    description: 'Closed by, Refs and Mentioned by, and how each is decided.',
    group: 'understand',
  },
  {
    slug: 'how-the-board-stays-current',
    title: 'How the board stays current',
    description: 'When rows land, what holds them and the live switch.',
    group: 'understand',
  },
  {
    slug: 'read-the-live-control',
    title: 'Read the live control',
    description:
      'What each status word means and what the status details show.',
    group: 'understand',
  },
  {
    slug: 'when-a-forge-is-slow-or-cant-be-reached',
    title: "When a forge is slow or can't be reached",
    description: 'What the board keeps showing and when it recovers.',
    group: 'fix',
  },
  {
    slug: 'after-a-restart',
    title: 'After a restart',
    description:
      'What you see until the first read finishes, and the new version prompt.',
    group: 'understand',
  },
  {
    slug: 'read-the-navigation-counts',
    title: 'Read the navigation counts',
    description: 'The pill parts, which links show and how they stay current.',
    group: 'understand',
  },
  {
    slug: 'follow-a-pipeline-live',
    title: 'Follow a pipeline live',
    description: 'How the pipeline panel and the CI pills follow the stream.',
    group: 'understand',
  },
  {
    slug: 'which-filter-choices-a-page-offers',
    title: 'Which filter choices a page offers',
    description: 'Why a choice is missing or dimmed, and Show drafts.',
    group: 'understand',
  },
  {
    slug: 'what-the-filters-on-insights-offer',
    title: 'What the filters on Insights offer',
    description: 'How the choices and forge counts follow the tab.',
    group: 'understand',
  },
  {
    slug: 'what-a-filter-shows-with-nothing-picked',
    title: 'What a filter shows with nothing picked',
    description: 'Why a filter can show one value in place of All.',
    group: 'understand',
  },
  {
    slug: 'use-the-label-repo-and-author-filters',
    title: 'Use the label, repo and author filters',
    description: 'Pick several values and how the choices narrow each other.',
    group: 'understand',
  },
  {
    slug: 'remember-your-filters',
    title: 'Remember your filters',
    description:
      'What is saved, what is not and what happens when the cookie is full.',
    group: 'understand',
  },
  {
    slug: 'link-to-a-filtered-page',
    title: 'Link to a filtered page',
    description: "Set a page's filters from its address.",
    group: 'understand',
  },
  {
    slug: 'filter-on-a-phone',
    title: 'Filter on a phone',
    description: 'The Filters sheet and the chips on a narrow screen.',
    group: 'understand',
  },
  {
    slug: 'read-a-pull-request-row',
    title: 'Read a pull request row',
    description: 'Checks, who and when, avatars and the phone buttons.',
    group: 'understand',
  },
  {
    slug: 'who-is-marked-as-an-outside-contributor',
    title: 'Who is marked as an outside contributor',
    description: 'The mark on rows that someone else wrote.',
    group: 'understand',
  },
  {
    slug: 'open-a-pull-request-pop-up',
    title: 'Open a pull request pop-up',
    description:
      'The footer actions, opening from a link and the comment pill.',
    group: 'understand',
  },
  {
    slug: 'read-the-pull-request-details',
    title: 'Read the pull request details',
    description:
      'The header, the description text and the issue numbers in it.',
    group: 'understand',
  },
  {
    slug: 'when-the-pop-up-cant-reach-the-forge',
    title: "When the pop-up can't reach the forge",
    description: 'What it shows from its kept copy and when it is current.',
    group: 'fix',
  },
  {
    slug: 'labels-on-a-row',
    title: 'Labels on a row',
    description: 'How labels show and what the +N button opens.',
    group: 'understand',
  },
  {
    slug: 'repositories-on-a-row',
    title: 'Repositories on a row',
    description: 'Logos, long names and the fields a filter settles.',
    group: 'understand',
  },
  {
    slug: 'find-a-pull-request-by-number',
    title: 'Find a pull request by number',
    description: 'Type a number in the title box and clear it again.',
    group: 'understand',
  },
  {
    slug: 'read-the-result-bar',
    title: 'Read the result bar',
    description: 'The count, the Filtered tag and what short lists hide.',
    group: 'understand',
  },
  {
    slug: 'see-which-issues-a-pull-request-closes',
    title: 'See which issues a pull request closes',
    description: 'The Closes and Refs pills on a row and in the pop-up.',
    group: 'understand',
  },
  {
    slug: 'how-references-and-mentions-are-read',
    title: 'How references and mentions are read',
    description: 'Which tickets a pull request closes, refs or mentions.',
    group: 'understand',
  },
  {
    slug: 'use-the-releases-and-bots-pages',
    title: 'Use the Releases and Bots pages',
    description: 'Release pull requests and dependency updates.',
    group: 'understand',
  },
  {
    slug: 'find-and-open-a-release',
    title: 'Find and open a release',
    description: 'Published releases, their search box and filters.',
    group: 'understand',
  },
  {
    slug: 'filter-pull-requests-by-status',
    title: 'Filter pull requests by status',
    description: 'The CI, merge and review pills, and Auto-merge.',
    group: 'understand',
  },
  {
    slug: 'when-no-pull-request-matches',
    title: 'When no pull request matches',
    description: 'What the empty list says and how to undo each filter.',
    group: 'fix',
  },
  {
    slug: 'hide-a-pull-request',
    title: 'Hide a pull request',
    description: 'Hide one for now, see it again and restore it.',
    group: 'fix',
  },
  {
    slug: 'close-a-pull-request',
    title: 'Close a pull request',
    description: 'Close from the state pill, with a comment, and undo it.',
    group: 'fix',
  },
];

// An address that used to be a long page. /help/<slug> opens a short page that
// lists its replacements and is not in the index, so no address breaks.
export interface OldAddress {
  /** What the page was called, for its title and breadcrumb. */
  title: string;
  /** The slugs that replace it, in the order to list them. */
  replacedBy: readonly string[];
}

export const OLD_ADDRESSES: Readonly<Record<string, OldAddress>> = {
  'github-app': {
    title: 'Set up a GitHub App',
    replacedBy: [
      'create-a-github-app-from-settings',
      'create-a-github-app-by-hand',
      'set-the-github-app-permissions',
      'install-the-github-app',
      'use-a-github-app-you-already-have',
      'replace-or-reset-a-github-app',
      'delete-and-recreate-a-github-app',
      'github-app-webhooks',
      'fix-github-app-creation-errors',
      'fix-github-app-sign-in-errors',
    ],
  },
  'give-the-server-your-github-app': {
    title: 'Give the server your GitHub App',
    replacedBy: ['use-a-github-app-you-already-have'],
  },
  issues: {
    title: 'Issues',
    replacedBy: [
      'read-the-issues-page',
      'read-an-issue-pop-up',
      'close-an-issue',
      'find-an-issue',
      'hide-issues-you-dont-want',
      'read-a-milestone-dialog',
      'which-pull-requests-fix-an-issue',
    ],
  },
  milestones: {
    title: 'Milestones',
    replacedBy: ['read-the-milestones-page', 'read-a-milestone-dialog'],
  },
  'live-updates': {
    title: 'Live updates and filters',
    replacedBy: [
      'how-the-board-stays-current',
      'read-the-live-control',
      'when-a-forge-is-slow-or-cant-be-reached',
      'after-a-restart',
      'read-the-navigation-counts',
      'follow-a-pipeline-live',
      'which-filter-choices-a-page-offers',
      'what-a-filter-shows-with-nothing-picked',
      'use-the-label-repo-and-author-filters',
      'remember-your-filters',
      'link-to-a-filtered-page',
      'filter-on-a-phone',
    ],
  },
  'pull-request-pages': {
    title: 'Pull request pages',
    replacedBy: [
      'read-a-pull-request-row',
      'open-a-pull-request-pop-up',
      'read-the-pull-request-details',
      'when-the-pop-up-cant-reach-the-forge',
      'labels-on-a-row',
      'repositories-on-a-row',
      'find-a-pull-request-by-number',
      'read-the-result-bar',
      'see-which-issues-a-pull-request-closes',
      'how-references-and-mentions-are-read',
      'use-the-releases-and-bots-pages',
      'filter-pull-requests-by-status',
      'when-no-pull-request-matches',
      'hide-a-pull-request',
    ],
  },
  'main-branches': {
    title: 'Main branches',
    replacedBy: [
      'read-the-branches-page',
      'read-the-deployed-line',
      'filter-the-branches-page',
      'read-the-advisory-dialog',
      'check-advisories-on-forgejo',
      'fix-advisories-that-cant-be-read',
      'rerun-or-cancel-a-branch-pipeline',
    ],
  },
  webhooks: {
    title: 'Webhooks',
    replacedBy: [
      'why-a-repo-has-no-webhook',
      'let-the-dashboard-manage-webhooks',
      'which-events-the-webhook-listens-for',
      'how-the-dashboard-looks-after-its-webhooks',
      'how-fast-the-board-reacts-to-a-webhook',
      'fix-a-webhook-that-isnt-updating',
    ],
  },
  accounts: {
    title: 'Accounts',
    replacedBy: [
      'sign-in-with-a-passkey',
      'when-sign-in-says-to-wait',
      'set-up-your-board',
      'connect-github',
      'connect-forgejo',
      'disconnect-a-forge',
      'move-to-another-forgejo-instance',
      'sign-in-with-a-forge-account',
      'use-an-api-token',
      'connect-an-ai-client',
    ],
  },
  'rate-limits': {
    title: 'Rate limits',
    replacedBy: [
      'why-the-forge-limits-your-requests',
      'read-the-rate-limit-gauges',
      'when-the-rate-limit-is-reached',
      'the-reserve-for-your-own-actions',
    ],
  },
  'forge-differences': {
    title: 'What works differently on each forge',
    replacedBy: [
      'when-a-forgejo-conflict-isnt-confirmed',
      'what-works-differently-on-each-forge',
    ],
  },
  'how-merge-is-held-back': {
    title: 'How Merge is held back',
    replacedBy: [
      'why-cant-i-merge-this',
      'what-a-row-offers',
      'merge-when-checks-pass',
      'when-an-action-is-refused',
    ],
  },
  'pull-request-actions': {
    title: 'Pull request actions',
    replacedBy: [
      'why-cant-i-merge-this',
      'merge-when-checks-pass',
      'bring-a-branch-up-to-date',
      'rerun-failed-checks',
      'merge-stacked-pull-requests',
      'update-branches-automatically',
      'act-on-many-pull-requests',
      'fix-a-missing-token-permission',
      'when-a-forge-cant-be-reached',
      'when-an-action-is-refused',
      'when-a-run-is-held-or-doesnt-start',
      'when-a-pull-request-is-empty',
      'when-a-bot-rebase-is-waiting',
      'what-a-row-offers',
      'read-the-pipeline-panel',
      'delete-the-source-branch',
      'queue-an-update-for-the-rate-limit',
    ],
  },
};

// The groups the index shows: a group with no written page is left out.
export function indexGroups(
  docs: readonly WrittenDoc[] = USER_DOCS,
): { id: GroupId; title: string; docs: WrittenDoc[] }[] {
  return HELP_GROUPS.map((g) => ({
    ...g,
    docs: docs.filter((d) => d.group === g.id),
  })).filter((g) => g.docs.length > 0);
}

// The written pages that replace an old address, in the order it names them.
export function replacementsFor(
  slug: string,
  written: readonly WrittenDoc[] = USER_DOCS,
  old: Readonly<Record<string, OldAddress>> = OLD_ADDRESSES,
): WrittenDoc[] {
  return (old[slug]?.replacedBy ?? []).flatMap(
    (s) => written.find((d) => d.slug === s) ?? [],
  );
}

// Whether every replacement of an old address is written.
function isReplaced(
  slug: string,
  written: readonly WrittenDoc[],
  old: Readonly<Record<string, OldAddress>>,
): boolean {
  const names = old[slug]?.replacedBy ?? [];
  return (
    names.length > 0 && names.every((n) => written.some((d) => d.slug === n))
  );
}

export interface Layout {
  written: readonly WrittenDoc[];
  old: Readonly<Record<string, OldAddress>>;
}

const LAYOUT: Layout = {
  written: USER_DOCS,
  old: OLD_ADDRESSES,
};

export type Resolved =
  | { kind: 'doc'; doc: UserDoc; previous?: UserDoc; next?: UserDoc }
  | { kind: 'moved'; title: string; replacements: WrittenDoc[] };

// What /help/<slug> opens: a page (with its neighbours), the
// list of what replaced an old address, or nothing.
export function resolveSlug(
  slug: string,
  layout: Layout = LAYOUT,
): Resolved | null {
  const old = layout.old[slug];
  if (old && isReplaced(slug, layout.written, layout.old)) {
    const replacements = replacementsFor(slug, layout.written, layout.old);
    return { kind: 'moved', title: old.title, replacements };
  }
  const at = layout.written.findIndex((d) => d.slug === slug);
  if (at === -1) return null;
  return {
    kind: 'doc',
    doc: layout.written[at],
    previous: layout.written[at - 1],
    next: layout.written[at + 1],
  };
}

// Every slug that opens something, for the build to prerender.
export function helpSlugs(layout: Layout = LAYOUT): string[] {
  const all = [
    ...layout.written.map((d) => d.slug),
    ...Object.keys(layout.old),
  ];
  return [...new Set(all)].filter((s) => resolveSlug(s, layout) !== null);
}

// Everything else under docs/: a file, or a directory ending in "/". These are
// for people who run or work on the dashboard, and none of it is shipped.
export const NOT_IN_HELP: readonly string[] = [
  'adr/',
  'api/',
  'design/',
  'e2e-audit/',
  'api.md',
  'changelog-page.md',
  'configuration.md',
  'deployment.md',
  'e2e-audit.md',
  'error-pages.md',
  // How the request counts were measured, and the table a Go test keeps in
  // step with the code: for contributors, and it names no real account.
  'rate-limit-measurements.md',
  'reports.md',
  'running.md',
  'storybook.md',
];
