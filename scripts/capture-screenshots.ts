// Captures the README's screenshots (#7547) against a real build of the
// binary: every page in light and dark, the dialogs, the phone views, the
// audit log and the sign-in pages. Dummy data only: every API answer a page
// reads is mocked with fictional repositories, people and tokens, so nothing
// real can reach a picture. It is not a Playwright test (playwright.config.ts
// only looks in tests/), so the e2e suite never runs it.
//
//   BASE_URL=http://localhost:8080 OUT_DIR=docs/screenshots \
//     bun run capture-screenshots
//
// BASE_URL is a running, empty server (the first visit registers its owner
// through a virtual passkey); OUT_DIR defaults to docs/screenshots, which git
// ignores. The nightly screenshots workflow runs this and publishes the files
// to the `screenshots` branch, never to main.
//
// Every shot waits for the content it is about, found by role or visible
// text. A selector that no longer matches fails that shot, the script goes on
// to the rest, and the run exits 1 with the names of every shot that failed,
// so a renamed button shows up on the nightly run, not as a stale picture.
//
// The mock bodies come from tests/*-helper.ts, the same builders the e2e specs
// use, so a field the API schema adds reaches this script when it reaches them.

import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { chromium, type Page, type Route } from '@playwright/test';
import { dashboardBody } from '../tests/dashboard-body-helper';
import {
  issueDetailsBody,
  pullRequestDetailsBody,
} from '../tests/details-body-helper';
import { forgeHealth } from '../tests/forge-health-helper';
import { mainBranchesBody } from '../tests/main-branches-body-helper';
import {
  closedMilestoneIssue,
  fullMilestoneIssue,
  fullMilestoneIssues,
} from '../tests/milestone-issues-body-helper';
import {
  branchFields,
  countFields,
  draftFields,
  navCountsFor,
} from '../tests/nav-counts-helper';
import { fullIssue, fullPullRequest } from '../tests/server-fields-helper';
import {
  settingsBody,
  settingsSummaryBody,
} from '../tests/settings-body-helper';
import { addVirtualAuthenticator } from '../tests/webauthn-helper';
import { compactBody } from '../web/src/lib/data/closed-compact-fixture';
import {
  release,
  body as releasesBody,
} from '../web/src/lib/data/releases-fixture';
import type { SetupFacts } from '../web/src/lib/features/connections/setup';
import type { ListedMilestone } from '../web/src/lib/features/milestones/milestones-view';

const BASE_URL = process.env.BASE_URL || 'http://localhost:8080';
const OUT_DIR =
  process.env.OUT_DIR || path.join(__dirname, '..', 'docs', 'screenshots');

const THEMES = ['light', 'dark'] as const;
type Theme = (typeof THEMES)[number];

const DESKTOP = { width: 1280, height: 900 };
const PHONE = { width: 390, height: 844 };

const minutes = (n: number) => new Date(Date.now() - n * 60_000).toISOString();
const daysAgo = (n: number) => minutes(n * 24 * 60);

// What GET /api/v1/setup answers: the facts, never a verdict. The setup page
// works out its own steps from them.
const SETUP_FACTS: SetupFacts = {
  refreshed: true,
  github: {
    configured: true,
    installUrl: 'https://github.com/apps/demo-board/installations/new',
    authorized: true,
    account: 'demo-user',
    installations: [
      { id: 1, accountLogin: 'demo-user', saved: true, suspended: false },
    ],
    installationsUnavailable: false,
    repositoryCount: 4,
  },
  forgejo: {
    redirectUri:
      'https://board.example.com/api/v1/connections/forgejo/callback',
    scopes: ['write:repository', 'write:issue', 'read:user'],
    instanceUrl: '',
    clientId: '',
    linked: false,
    account: '',
    repositoryCount: 0,
    reachable: true,
    choices: null,
  },
};

const SETUP_SHOTS = [
  {
    name: 'setup-install-app',
    facts: {
      ...SETUP_FACTS,
      github: { ...SETUP_FACTS.github, installations: [], repositoryCount: 0 },
    },
  },
  { name: 'setup-ready', facts: SETUP_FACTS },
];

const GH_APP = 'demo-org/forge-board';
const MILESTONE = {
  number: 3,
  title: 'v1.0',
  state: 'open',
  dueOn: null,
  openCount: 2,
  closedCount: 1,
  complete: true,
  url: `https://github.com/${GH_APP}/milestone/3`,
};

// The Milestones page's list: an overdue one, one due soon, one with no due
// date and one with nothing left open, across both forges. Due dates are
// relative to today, so the picture reads the same every night.
const dueIn = (n: number) => daysAgo(-n).slice(0, 10);

function listed(
  forge: 'github' | 'forgejo',
  repo: string,
  number: number,
  title: string,
  over: Partial<ListedMilestone>,
): ListedMilestone {
  const url =
    forge === 'github'
      ? `https://github.com/${repo}/milestone/${number}`
      : `https://git.example.com/${repo}/milestone/${number}`;
  return {
    forge,
    repo,
    number,
    title,
    description: '',
    state: 'open',
    dueOn: null,
    openCount: 0,
    closedCount: 0,
    url,
    updatedAt: daysAgo(1),
    ...over,
  };
}

const MILESTONE_LIST = [
  listed('forgejo', 'sandbox/proxy-stack', 2, 'Traefik v3 migration', {
    description: 'Move every router and middleware to the new syntax.',
    dueOn: dueIn(-6),
    openCount: 3,
    closedCount: 9,
  }),
  listed('github', GH_APP, MILESTONE.number, MILESTONE.title, {
    description: 'The first release we tell people about.',
    dueOn: dueIn(5),
    openCount: MILESTONE.openCount,
    closedCount: MILESTONE.closedCount,
    updatedAt: daysAgo(0.1),
  }),
  listed('github', 'example-org/api-gateway', 7, 'Rate limiting', {
    description: 'Per-client limits with a clear answer when one is hit.',
    dueOn: dueIn(34),
    openCount: 8,
    closedCount: 4,
    updatedAt: daysAgo(3),
  }),
  listed('github', 'example-org/docs-site', 4, 'Getting started guide', {
    openCount: 0,
    closedCount: 6,
    updatedAt: daysAgo(2),
  }),
  listed('forgejo', 'sandbox/dotfiles', 1, 'One setup for every machine', {
    description: 'The same shell and editor on the laptop and the server.',
    openCount: 5,
    closedCount: 2,
    updatedAt: daysAgo(8),
  }),
];

function pull(
  number: number,
  title: string,
  over: Record<string, unknown> & { ci: string },
) {
  const forge = (over.forge as string) ?? 'github';
  const repo = (over.repo as string) ?? GH_APP;
  const host =
    forge === 'github'
      ? `https://github.com/${repo}/pull/${number}`
      : `https://git.example.com/${repo}/pulls/${number}`;
  return fullPullRequest({
    forge,
    repo,
    number,
    title,
    url: host,
    author: 'demo-user',
    draft: false,
    labels: [],
    createdAt: daysAgo(1),
    updatedAt: daysAgo(0.1),
    ...over,
  });
}

// The server's facts about that stack, the same on both but the position.
const stackStep = (position: number) => ({
  position,
  size: 2,
  id: 's146',
  members: [146, 147],
  state: 'success',
});

const PULL_REQUESTS = [
  pull(142, 'feat: keep repo and author filters scoped to the active forge', {
    ci: 'success',
    labels: [{ name: 'enhancement', color: 'a2eeef' }],
    createdAt: daysAgo(0.2),
  }),
  pull(139, 'fix: SQLITE_BUSY under concurrent writers', {
    ci: 'failure',
    labels: [{ name: 'bug', color: 'd73a4a' }],
    createdAt: daysAgo(2),
  }),
  pull(58, 'chore: bump traefik to v3.2', {
    forge: 'forgejo',
    repo: 'sandbox/proxy-stack',
    ci: 'pending',
    author: 'demo-agent',
    createdAt: daysAgo(0.1),
  }),
  pull(24, 'docs: add architecture diagram', {
    repo: 'example-org/wiki',
    ci: 'success',
    labels: [{ name: 'documentation', color: '0075ca' }],
  }),
  pull(143, 'chore(main): release 0.9.0', {
    ci: 'success',
    kind: 'release',
    author: 'release-please[bot]',
    labels: [{ name: 'autorelease: pending', color: 'ededed' }],
  }),
  pull(60, 'chore(main): release 1.4.2', {
    forge: 'forgejo',
    repo: 'sandbox/proxy-stack',
    ci: 'pending',
    kind: 'release',
    author: 'release-please[bot]',
  }),
  pull(88, 'chore(deps): update dependency vite to v8.1.0', {
    repo: 'example-org/api-gateway',
    ci: 'success',
    kind: 'dependency',
    author: 'renovate[bot]',
    labels: [{ name: 'dependencies', color: '0366d6' }],
  }),
  // The same update in a second repository, which the Bots page boxes as one
  // group.
  pull(17, 'chore(deps): update dependency vite to v8.1.0', {
    repo: 'example-org/docs-site',
    ci: 'success',
    kind: 'dependency',
    author: 'renovate[bot]',
    labels: [{ name: 'dependencies', color: '0366d6' }],
  }),
  // A stack of two, boxed on the Pull requests page.
  pull(146, 'feat: read the settings from one place', {
    ci: 'success',
    createdAt: daysAgo(0.4),
    stack: stackStep(1),
    stackChildren: [147],
  }),
  pull(147, 'feat: show the settings on their own page', {
    ci: 'success',
    createdAt: daysAgo(0.3),
    stack: stackStep(2),
    stackedOn: { number: 146, url: `https://github.com/${GH_APP}/pull/146` },
    baseBranch: 'feat/settings',
  }),
  pull(41, 'Bump astro from 5.2.0 to 5.3.1', {
    repo: 'example-org/docs-site',
    ci: 'failure',
    kind: 'dependency',
    author: 'dependabot[bot]',
    labels: [{ name: 'dependencies', color: '0366d6' }],
  }),
];

const ISSUES = [
  fullIssue({
    forge: 'github',
    repo: GH_APP,
    number: 145,
    title: 'Add a GitLab forge alongside GitHub and Forgejo',
    url: `https://github.com/${GH_APP}/issues/145`,
    author: 'demo-user',
    labels: [{ name: 'enhancement', color: 'a2eeef' }],
    milestone: MILESTONE,
    createdAt: daysAgo(3),
    updatedAt: daysAgo(3),
  }),
  fullIssue({
    forge: 'forgejo',
    repo: 'sandbox/proxy-stack',
    number: 52,
    title: 'Proxy dashboard occasionally 502s right after a redeploy',
    url: 'https://git.example.com/sandbox/proxy-stack/issues/52',
    author: 'demo-agent',
    labels: [{ name: 'bug', color: 'd73a4a' }],
    createdAt: daysAgo(4),
    updatedAt: daysAgo(1.5),
  }),
  fullIssue({
    forge: 'github',
    repo: GH_APP,
    number: 131,
    title: 'Support saved filter presets, not just cookie persistence',
    url: `https://github.com/${GH_APP}/issues/131`,
    author: 'demo-user',
    labels: [{ name: 'documentation', color: '0075ca' }],
    milestone: MILESTONE,
    createdAt: daysAgo(10),
    updatedAt: daysAgo(6),
  }),
];

function mainBranch(
  forge: 'github' | 'forgejo',
  fullName: string,
  status: 'failed' | 'running' | 'passed' | 'none',
  branch = 'main',
  minutesAgo = 45,
) {
  const noCommit = status === 'none';
  return {
    forge,
    fullName,
    url: `https://example.com/${fullName}`,
    branch,
    status,
    commit: noCommit
      ? null
      : {
          sha: 'd98f3c2',
          subject: `fix: handle an empty response in ${fullName.split('/')[1]}`,
          author: 'demo-user',
          committedAt: minutes(minutesAgo),
        },
    failingJobs: status === 'failed' ? ['lint', 'e2e'] : [],
    queuedOnly: false,
    finishedAt: status === 'running' || noCommit ? null : minutes(12),
    durationSeconds: status === 'running' || noCommit ? null : 252,
    runUrl: `https://example.com/${fullName}/actions/runs/1`,
    checks: {
      passed: status === 'passed' ? 6 : 3,
      running: status === 'running' ? 2 : 0,
      waiting: 0,
      failed: status === 'failed' ? 2 : 0,
      skipped: 0,
      unknown: 0,
    },
    latestRelease: null,
    staleSince: null,
  };
}

const BRANCH_ROWS = [
  mainBranch('github', 'example-org/api-gateway', 'failed', 'main', 10),
  mainBranch('forgejo', 'sandbox/dotfiles', 'failed', 'master', 20),
  mainBranch('github', GH_APP, 'running', 'main', 30),
  mainBranch('github', 'example-org/wiki', 'passed', 'main', 40),
  mainBranch('github', 'example-org/docs-site', 'passed', 'main', 50),
  mainBranch('forgejo', 'sandbox/proxy-stack', 'passed', 'main', 60),
  mainBranch('forgejo', 'sandbox/scratch', 'none', 'master'),
];

const FORGES = [
  forgeHealth('github', {
    repoCount: 4,
    graphqlBudget: {
      limit: 5000,
      remaining: 4180,
      resetsAt: new Date(Date.now() + 40 * 60_000).toISOString(),
    },
  }),
  forgeHealth('forgejo', { repoCount: 3 }),
];

const BRANCHES = mainBranchesBody({
  generatedAt: new Date().toISOString(),
  counts: { failed: 2, running: 1, none: 1, passed: 3, total: 7 },
  branches: BRANCH_ROWS,
  forges: FORGES,
});

const repo = (
  forge: 'github' | 'forgejo',
  fullName: string,
  hasWebhook: boolean,
) => ({
  forge,
  fullName,
  url: `https://example.com/${fullName}`,
  hasWebhook,
  canManageWebhooks: true,
  ignored: false,
  ignoredPRs: false,
  ignoredIssues: false,
  autoUpdateBranch: false,
  rebaseBots: false,
  autoUpdateBranchOwn: false,
  rebaseBotsOwn: false,
});

const REPOS = [
  repo('github', GH_APP, true),
  repo('github', 'example-org/wiki', true),
  repo('github', 'example-org/api-gateway', false),
  repo('github', 'example-org/docs-site', false),
  repo('forgejo', 'sandbox/proxy-stack', true),
  repo('forgejo', 'sandbox/dotfiles', false),
];

const DASHBOARD = dashboardBody({
  generatedAt: new Date().toISOString(),
  readIntervalSeconds: 600,
  firstRefreshDone: true,
  forges: FORGES,
  repos: REPOS,
  pullRequests: PULL_REQUESTS,
  issues: ISSUES,
  hiddenDrafts: 0,
  hideDependencyDashboard: false,
  ignoredTitlesSet: false,
  recentlyStarted: false,
  ...branchFields(BRANCHES),
  ...draftFields({ pullRequests: 0, releases: 0, bots: 0 }),
  autoMerged: [],
  queuedActions: [],
  ...countFields(
    navCountsFor(PULL_REQUESTS, ISSUES.length),
    0,
    MILESTONE_LIST.filter((m) => m.state === 'open').length,
  ),
});

// The Published list of the Releases page, newest first.
function published(
  id: number,
  forge: 'github' | 'forgejo',
  repo: string,
  tag: string,
  over: Record<string, unknown>,
) {
  const host =
    forge === 'github' ? 'https://github.com' : 'https://git.example.com';
  return release({
    id,
    forge,
    repo,
    tag,
    name: tag,
    url: `${host}/${repo}/releases/tag/${tag}`,
    ...over,
  });
}

const RELEASES = [
  published(1, 'github', GH_APP, 'v0.8.0', {
    publishedAt: daysAgo(0.1),
    summary: 'Pull request conversations open in a dialog.',
  }),
  published(2, 'github', 'example-org/api-gateway', 'v2.0.0-rc.1', {
    name: 'Per-client rate limits',
    publishedAt: daysAgo(1),
    prerelease: true,
    latest: false,
    summary: 'Try the new limits before they become the default.',
  }),
  published(3, 'forgejo', 'sandbox/proxy-stack', 'v1.4.1', {
    publishedAt: daysAgo(3),
    summary: 'Keeps the host header through a redeploy.',
  }),
  published(4, 'github', 'example-org/docs-site', 'v3.2.0', {
    publishedAt: daysAgo(9),
    summary: 'Adds a getting started guide.',
  }),
  published(5, 'forgejo', 'sandbox/dotfiles', 'v0.3.0', {
    publishedAt: daysAgo(20),
    summary: 'One shell setup for the laptop and the server.',
  }),
];

const RELEASES_PAGE = releasesBody(RELEASES, {
  counts: {
    published: 4,
    prerelease: 1,
    github: 3,
    forgejo: 2,
    latest: 4,
    repositories: RELEASES.map(({ forge, repo }) => ({
      forge,
      repo,
      count: 1,
    })),
  },
});

// The pipeline checks panel of pull request 139: one check in every state the
// panel shows, a required failure with its failed step and log excerpt, and
// one that is advisory.
const CHECKS = [
  {
    name: 'test',
    status: 'completed',
    conclusion: 'failure',
    url: `https://github.com/${GH_APP}/actions/runs/1/job/1`,
    required: true,
    startedAt: minutes(8),
    completedAt: minutes(6),
    failedStep: 'Run go test ./...',
    excerpt: [
      '--- FAIL: TestStore_ConcurrentWriters (0.41s)',
      '    store_test.go:88: database is locked (SQLITE_BUSY)',
      'FAIL',
    ].join('\n'),
  },
  {
    name: 'lint',
    status: 'completed',
    conclusion: 'success',
    url: `https://github.com/${GH_APP}/actions/runs/1/job/2`,
    required: true,
    startedAt: minutes(8),
    completedAt: minutes(7),
  },
  {
    name: 'build',
    status: 'completed',
    conclusion: 'success',
    url: `https://github.com/${GH_APP}/actions/runs/1/job/3`,
    required: true,
    startedAt: minutes(8),
    completedAt: minutes(6),
  },
  {
    name: 'e2e (shard 1/8)',
    status: 'in_progress',
    url: `https://github.com/${GH_APP}/actions/runs/1/job/4`,
    required: true,
  },
  {
    name: 'e2e (shard 2/8)',
    status: 'queued',
    url: `https://github.com/${GH_APP}/actions/runs/1/job/5`,
    required: true,
  },
  {
    name: 'lighthouse',
    status: 'completed',
    conclusion: 'cancelled',
    url: `https://github.com/${GH_APP}/actions/runs/1/job/6`,
    required: false,
    startedAt: minutes(8),
    completedAt: minutes(8),
  },
];

// The Needs you page: one line of every type it lists. The bell on every other
// page shows the same number.
const onGithub = (repo: string, at: string) => ({
  forge: 'github',
  fullName: repo,
  url: `https://github.com/${repo}${at}`,
});
const onForgejo = (repo: string, at: string) => ({
  forge: 'forgejo',
  fullName: repo,
  url: `https://git.example.com/${repo}${at}`,
});

const NEEDS_YOU: Record<string, unknown> = {
  'secret-alerts': {
    alerts: [
      {
        ...onGithub('example-org/api-gateway', '/security/secret-scanning/4'),
        hideId: 'secret-4',
        number: 4,
        secretType: 'Example API Token',
        validity: 'active',
        createdAt: daysAgo(1),
      },
    ],
  },
  'vulnerability-reports': {
    reports: [
      {
        ...onGithub('example-org/docs-site', '/security/advisories/demo'),
        id: 'demo-report',
        hideId: 'report-demo',
        title: 'Path traversal in the preview server',
        reporter: 'demo-reviewer',
        severity: 'high',
        createdAt: daysAgo(2),
      },
    ],
  },
  'offline-runners': {
    runners: [
      {
        ...onForgejo('sandbox/proxy-stack', '/settings/actions/runners'),
        hideId: 'runner-demo',
        name: 'demo-runner-1',
        noRunnerOnline: true,
        offlineSince: minutes(190),
      },
    ],
  },
  'access-changes': {
    changes: [
      {
        ...onGithub('example-org/wiki', '/settings/keys'),
        id: 'demo-key',
        hideId: 'access-demo-key',
        kind: 'deployKey',
        subject: 'demo deploy key',
        canWrite: true,
        at: daysAgo(3),
      },
    ],
  },
  'push-mirrors': {
    mirrors: [
      {
        forge: 'forgejo',
        fullName: 'sandbox/dotfiles',
        host: 'mirror.example.com',
        hideId: 'mirror-demo',
        error: 'remote: repository not found',
        failingSince: daysAgo(2),
        mirrors: 1,
      },
    ],
  },
  'expiring-access-tokens': {
    tokens: [
      {
        forge: 'github',
        organization: 'demo-org',
        hideId: 'token-demo',
        name: 'release-bot',
        owner: 'demo-user',
        expiresAt: new Date(Date.now() + 3 * 86_400_000).toISOString(),
        expired: false,
        url: 'https://github.com/organizations/demo-org/settings/personal-access-tokens',
      },
    ],
  },
  'forge-notifications': {
    notifications: [
      {
        ...onForgejo('sandbox/proxy-stack', '/pulls/58'),
        hideId: 'event-58',
        number: 58,
        title: 'chore: bump traefik to v3.2',
        kind: 'reviewRequest',
        kinds: ['reviewRequest'],
        isPullRequest: true,
        at: minutes(50),
      },
      {
        ...onGithub(GH_APP, '/issues/131'),
        hideId: 'event-131',
        number: 131,
        title: 'Support saved filter presets, not just cookie persistence',
        kind: 'mention',
        kinds: ['mention'],
        isPullRequest: false,
        at: minutes(240),
      },
    ],
  },
};

// A pull request and a default branch whose runs wait to be approved.
const waitingRun = (repo: string, run: number, age: number) => ({
  hideId: `demo-approval-${run}`,
  runs: [
    {
      runId: run,
      name: 'CI',
      url: `https://github.com/${repo}/actions/runs/${run}`,
      headSha: 'a1b2c3d4e5f6a7b8c9d0a1b2c3d4e5f6a7b8c9d0',
      headOwner: repo.split('/')[0],
      deployment: false,
      since: minutes(age),
    },
  ],
});

// The failed scheduled run and the failed deployment are read off the default
// branches.
const NEEDS_YOU_BRANCHES = {
  ...BRANCHES,
  branches: BRANCH_ROWS.map((row) => {
    if (row.fullName === GH_APP) {
      return {
        ...row,
        scheduledFailures: [
          {
            hideId: 'demo-nightly',
            workflow: 'nightly.yml',
            name: 'Nightly tests',
            url: `https://github.com/${GH_APP}/actions/runs/9`,
            commit: 'd98f3c2',
            finishedAt: minutes(300),
            lastRunByHand: null,
          },
        ],
      };
    }
    if (row.fullName === 'example-org/wiki') {
      return { ...row, approval: waitingRun(row.fullName, 12, 35) };
    }
    if (row.fullName === 'example-org/docs-site') {
      return {
        ...row,
        deployments: [
          {
            hideId: 'demo-deployment',
            environment: 'production',
            state: 'failed',
            sha: 'a1b2c3d',
            tag: 'v3.2.0',
            at: minutes(130),
            url: 'https://github.com/example-org/docs-site/deployments',
            live: null,
          },
        ],
      };
    }
    return row;
  }),
};

const NEEDS_YOU_DASHBOARD = {
  ...DASHBOARD,
  pullRequests: PULL_REQUESTS.map((pr) =>
    pr.number === 142
      ? {
          ...pr,
          ci: 'pending',
          runAwaitingApproval: 'waiting',
          checks: {
            passed: 2,
            running: 0,
            waiting: 0,
            failed: 0,
            skipped: 0,
            unknown: 0,
            held: 1,
          },
          approval: waitingRun(pr.repo, 11, 25),
        }
      : pr,
  ),
};

// One line per entry above, the two read off the branches, and the two waiting
// approvals. The notifications, the token and the approvals only warn.
const NEEDS_YOU_COUNT = { total: 12, urgent: 7, unread: [] };
Object.assign(DASHBOARD.countsByKind, { needsYou: NEEDS_YOU_COUNT });

// Placeholder avatars: a flat coloured circle with an initial, served for
// every avatar URL so no real person's picture appears.
const avatarSvg = (initial: string, colour: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><circle cx="32" cy="32" r="32" fill="${colour}"/><text x="32" y="43" font-family="sans-serif" font-size="30" text-anchor="middle" fill="#fff">${initial}</text></svg>`;
const AVATARS: Record<string, string> = {
  'demo-user': avatarSvg('D', '#6f42c1'),
  'demo-colleague': avatarSvg('C', '#0a7d5a'),
  'demo-reviewer': avatarSvg('R', '#b35c00'),
};
const avatarUrl = (login: string) =>
  `https://avatars.example.invalid/${login}.svg`;

const reactions = (up: string[], down: string[]) => ({
  thumbsUp: { count: up.length, logins: up },
  thumbsDown: { count: down.length, logins: down },
});

const comment = (
  id: string,
  login: string,
  text: string,
  ago: number,
  react = reactions([], []),
) => ({
  id,
  author: { login, avatarUrl: avatarUrl(login) },
  createdAt: minutes(ago),
  updatedAt: null,
  edited: false,
  text,
  format: 'markdown',
  truncated: false,
  reactions: react,
});

const body = (text: string, react = reactions([], [])) => ({
  text,
  format: 'markdown',
  truncated: false,
  edited: false,
  reactions: react,
});

const DETAILS: Record<number, unknown> = {
  142: pullRequestDetailsBody({
    description: body(
      [
        'Keeps the repo and author filters scoped to the forge picked in the',
        'header, so a Forgejo-only view stops offering GitHub repos.',
        '',
        '- [x] Scope the repo filter to the active forge',
        '- [x] Scope the author filter to the active forge',
        '- [ ] Drop saved selections for repos that vanish',
      ].join('\n'),
      reactions(['demo-colleague', 'demo-reviewer'], []),
    ),
    comments: [
      comment(
        '1',
        'demo-reviewer',
        'Looks right. Could the saved selection also drop repos that vanish?',
        180,
        reactions(['demo-user'], []),
      ),
      comment(
        '2',
        'demo-user',
        'Good catch, **fixed** in the latest push.',
        95,
        reactions(['demo-reviewer', 'demo-colleague'], []),
      ),
      comment(
        '3',
        'demo-colleague',
        'Approved from my side. Merging once CI is green.',
        20,
      ),
    ],
    commentCount: 3,
    commentsTruncated: false,
    releaseNotes: null,
  }),
  143: pullRequestDetailsBody({
    description: body('Release pull request.'),
    comments: [],
    commentCount: 0,
    commentsTruncated: false,
    releaseNotes: body(
      [
        '## 0.9.0',
        '',
        '### Features',
        '',
        '* keep repo and author filters scoped to the active forge',
        '* show a pull request conversation in a dialog',
        '',
        '### Bug fixes',
        '',
        '* fix SQLITE_BUSY under concurrent writers',
      ].join('\n'),
      reactions(['demo-colleague'], []),
    ),
  }),
  88: pullRequestDetailsBody({
    description: body(
      [
        'Bumps [vite](https://example.com/vite) from 8.0.3 to 8.1.0.',
        '',
        '## Release notes',
        '',
        '* Faster dependency pre-bundling',
        '* Fixes a regression in the dev server proxy',
        '',
        '## Commits',
        '',
        '* `a1b2c3d` chore: release 8.1.0',
        '* `e4f5a6b` fix(proxy): keep the host header',
      ].join('\n'),
    ),
    comments: [],
    commentCount: 0,
    commentsTruncated: false,
    releaseNotes: null,
  }),
};

// Closed issues for the Backlog and Time to close cards: some every
// day for ninety days, closing in anything from an hour to a fortnight.
const CLOSED_ISSUES = Array.from({ length: 140 }, (_, i) => {
  const closedAgo = (i % 60) * 1.2 + (i % 7) * 0.05;
  const took = [0.05, 0.3, 1, 2, 3, 5, 9, 14][i % 8];
  return {
    forge: i % 4 === 0 ? 'forgejo' : 'github',
    repo: i % 4 === 0 ? 'sandbox/proxy-stack' : GH_APP,
    number: 1000 + i,
    title: `Closed issue ${i}`,
    url: `https://github.com/${GH_APP}/issues/${1000 + i}`,
    author: 'demo-user',
    authorAvatarUrl: '',
    labels: [],
    createdAt: daysAgo(closedAgo + took),
    closedAt: daysAgo(closedAgo),
    closeReason: i % 9 === 0 ? 'not_planned' : 'completed',
  };
});

// The audit log's two tabs: the calls the board made to a forge and the
// requests it served.
const forgeCall = (
  id: number,
  subject: string,
  code: string,
  severity: string,
  initiator: string,
) => ({
  id,
  at: minutes(id * 7),
  type: 'forge_call',
  severity,
  subject,
  code,
  attrs: {
    forge: id % 3 === 0 ? 'forgejo' : 'github',
    repo: id % 3 === 0 ? 'sandbox/proxy-stack' : GH_APP,
    number: String(100 + id),
    initiator,
  },
});

const FORGE_CALLS = [
  forgeCall(1, 'merge', 'done', 'info', 'user'),
  forgeCall(2, 'update_branch', 'done', 'info', 'auto_update'),
  forgeCall(3, 'rerun', 'done', 'info', 'user'),
  forgeCall(4, 'merge', 'refused', 'warn', 'auto_merge'),
  forgeCall(5, 'close', 'done', 'info', 'user'),
  forgeCall(6, 'update_branch', 'failed', 'error', 'auto_update'),
  forgeCall(7, 'rebase', 'done', 'info', 'user'),
  forgeCall(8, 'merge', 'done', 'info', 'auto_merge'),
];

const REQUESTS = Array.from({ length: 8 }, (_, i) => ({
  id: 100 + i,
  at: minutes((i + 1) * 5),
  type: 'request',
  severity: i % 4 === 3 ? 'warn' : 'info',
  subject: i % 2 ? '/api/v1/pull-requests/merge' : '/api/v1/settings',
  method: i % 2 ? 'POST' : 'GET',
  status: i % 4 === 3 ? 409 : 200,
  durationMs: 40 + i * 37,
  actor: 'demo-user',
}));

const json = (route: Route, payload: unknown) =>
  route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify(payload),
  });

async function mockApi(page: Page) {
  await page.route('**/api/v1/setup', (route) => json(route, SETUP_FACTS));
  // The live stream is aborted so nothing replaces the fixture after load.
  await page.route('**/api/v1/dashboard/stream*', (route) => route.abort());
  await page.route('**/api/v1/main-branches', (route) => json(route, BRANCHES));
  await page.route('**/api/v1/dashboard*', (route) => json(route, DASHBOARD));
  // The query mark keeps the details of one release out of this.
  await page.route('**/api/v1/releases?*', (route) =>
    json(route, RELEASES_PAGE),
  );
  await page.route('**/api/v1/issues/closed/compact*', (route) =>
    json(route, compactBody(route.request().url(), CLOSED_ISSUES)),
  );
  await page.route('**/api/v1/server-events*', (route) => {
    const type = new URL(route.request().url()).searchParams.get('type');
    return json(route, {
      events: type === 'request' ? REQUESTS : FORGE_CALLS,
      cut: false,
    });
  });
  await page.route('**/api/v1/pull-requests/details*', (route) => {
    const number = Number(
      new URL(route.request().url()).searchParams.get('number'),
    );
    return json(route, DETAILS[number]);
  });
  await page.route('**/api/v1/issues/details*', (route) =>
    json(
      route,
      issueDetailsBody({
        ...(DETAILS[142] as object),
        state: 'open',
      }),
    ),
  );
  // The page asks for one page of the open ones, which is all of them here.
  await page.route('**/api/v1/milestones*', (route) => {
    const count = (forge: string) =>
      MILESTONE_LIST.filter((m) => m.forge === forge).length;
    const n = MILESTONE_LIST.length;
    return json(route, {
      milestones: MILESTONE_LIST,
      forges: [
        { forge: 'github', readable: true },
        { forge: 'forgejo', readable: true },
      ],
      filling: false,
      total: n,
      all: n,
      page: 1,
      perPage: 25,
      counts: {
        state: { open: n, closed: 0, all: n },
        due: { any: n, overdue: 1, soon: 1, none: 2 },
        forge: { all: n, github: count('github'), forgejo: count('forgejo') },
      },
    });
  });
  await page.route('**/api/v1/milestones/**', (route) => {
    const closed = route.request().url().includes('state=closed');
    const items = closed
      ? [
          closedMilestoneIssue({
            repo: GH_APP,
            number: 120,
            title: 'Show the version in the footer',
          }),
        ]
      : [
          fullMilestoneIssue({
            repo: GH_APP,
            number: 145,
            title: 'Add a GitLab forge alongside GitHub and Forgejo',
            author: 'demo-user',
            labels: [{ name: 'enhancement', color: 'a2eeef' }],
          }),
          fullMilestoneIssue({
            repo: GH_APP,
            number: 131,
            title: 'Support saved filter presets, not just cookie persistence',
            author: 'demo-colleague',
            labels: [{ name: 'documentation', color: '0075ca' }],
          }),
        ];
    return json(
      route,
      fullMilestoneIssues({
        repo: GH_APP,
        milestone: {
          number: 3,
          title: 'v1.0',
          state: 'open',
          dueOn: null,
          url: MILESTONE.url,
        },
        openCount: 2,
        closedCount: 1,
        items,
      }),
    );
  });
  await page.route('https://avatars.example.invalid/*', (route) => {
    const login = path.basename(
      new URL(route.request().url()).pathname,
      '.svg',
    );
    return route.fulfill({
      status: 200,
      contentType: 'image/svg+xml',
      body: AVATARS[login] ?? AVATARS['demo-user'],
    });
  });
}

// The pipeline panel reads its job list off the stream, so a stand-in stream
// answers the page's watch with the fixture.
async function mockChecks(page: Page) {
  const { serveChecks } = await import('../tests/checks-feed-helper');
  // Every other pull request and every branch row is watched too, and what
  // they get decides the pill they show: a pass for all but the two that are
  // meant to fail and the one that is meant to run.
  const ok = (name: string) => ({
    name,
    status: 'completed',
    conclusion: 'success',
    url: `https://github.com/${GH_APP}/actions/runs/2/job/9`,
    required: true,
    startedAt: minutes(8),
    completedAt: minutes(7),
  });
  const FAILING_BRANCHES = ['example-org/api-gateway', 'sandbox/dotfiles'];
  await serveChecks(page, (subject) => {
    if (subject.kind === 'pull_request') {
      return subject.number === 139 ? CHECKS : [ok('test'), ok('lint')];
    }
    if (FAILING_BRANCHES.includes(subject.fullName)) return [CHECKS[0]];
    if (subject.fullName === GH_APP) return [CHECKS[3]];
    return [ok('test'), ok('lint')];
  });
}

// What the Account page reads: one owner with two passkeys and both forges
// linked. It is routed for that shot alone and taken away again, so the
// Settings shots keep showing what the server itself answers.
const ACCOUNT_LINKS = {
  githubAppConfigured: true,
  githubAppInstalled: true,
  githubOAuthConfigured: true,
  githubOAuthConnected: true,
  githubSignInEnabled: true,
  githubLogin: 'demo-user',
  githubAvatarUrl: avatarUrl('demo-user'),
  forgejoUrl: 'https://git.example.com',
  forgejoOAuthConnected: true,
  forgejoLogin: 'demo-user',
};

const PASSKEYS = [
  { id: 'demo-laptop', label: 'Laptop', createdAt: daysAgo(90) },
  { id: 'demo-phone', label: 'Phone', createdAt: daysAgo(30) },
];

async function mockAccount(page: Page, theme: Theme) {
  const settings = { ...ACCOUNT_LINKS, theme };
  const answers: Record<string, (route: Route) => Promise<void>> = {
    '**/api/v1/auth/session': (route) =>
      json(route, {
        username: 'demo-user',
        displayName: 'Demo User',
        kind: 'passkey',
      }),
    '**/api/v1/auth/credentials': (route) => json(route, PASSKEYS),
    '**/api/v1/settings': (route) => json(route, settingsBody(settings)),
    '**/api/v1/settings/summary': (route) =>
      json(route, settingsSummaryBody(settings)),
    // The page asks the server's image proxy for a picture.
    '**/api/v1/images*': (route) =>
      route.fulfill({
        contentType: 'image/svg+xml',
        body: AVATARS['demo-user'],
      }),
  };
  for (const [url, answer] of Object.entries(answers)) {
    await page.route(url, answer);
  }
  return async () => {
    for (const [url, answer] of Object.entries(answers)) {
      await page.unroute(url, answer);
    }
  };
}

// Answers routed for one page's shots, over the ones every page gets.
async function mockOnly(page: Page, answers: Record<string, unknown>) {
  const routes = Object.entries(answers).map(([name, payload]) => ({
    url: `**/api/v1/${name}`,
    answer: (route: Route) => json(route, payload),
  }));
  for (const { url, answer } of routes) await page.route(url, answer);
  return async () => {
    for (const { url, answer } of routes) await page.unroute(url, answer);
  };
}

const failures: string[] = [];

const mockNeedsYou = (page: Page) =>
  mockOnly(page, {
    ...NEEDS_YOU,
    'main-branches': NEEDS_YOU_BRANCHES,
    'dashboard*': NEEDS_YOU_DASHBOARD,
  });

// One row of each of the three pages carries the "Needs you" mark.
// One workflow of each kind the Scheduled runs tab draws.
const scheduledRun = (
  status: string,
  ago: number,
): Record<string, unknown> => ({
  id: ago,
  status,
  url: 'https://git.example.com/example-org/api-gateway/actions/runs/1',
  commit: 'd98f3c2',
  startedAt: minutes(ago),
  finishedAt: minutes(ago - 4),
});
const scheduled = (over: Record<string, unknown>) => ({
  forge: 'github',
  // Each row's own, so its repository name draws as a link.
  url: `https://git.example.com/${over.fullName}/actions`,
  schedules: [{ cron: '0 3 * * *' }],
  state: 'active',
  dispatchable: false,
  since: daysAgo(90),
  nextRunAt: minutes(-600),
  lastRunStatus: 'run',
  lastRunReadAt: minutes(2),
  failingSince: null,
  missed: null,
  rerun: null,
  runByHand: null,
  lastRunByHand: null,
  ...over,
});
const SCHEDULED = {
  unread: [],
  workflows: [
    scheduled({
      fullName: 'example-org/api-gateway',
      workflow: 'nightly.yml',
      name: 'Nightly tests',
      lastRun: scheduledRun('failure', 540),
      failingSince: daysAgo(3),
    }),
    scheduled({
      forge: 'forgejo',
      fullName: 'example-org/billing',
      workflow: 'backup.yml',
      name: 'Database backup',
      schedules: [{ cron: '30 1 * * 1-5', timezone: 'Europe/Amsterdam' }],
      state: 'unknown',
      nextRunAt: minutes(-240),
      lastRun: scheduledRun('success', 660),
    }),
    scheduled({
      forge: 'forgejo',
      fullName: 'example-org/billing',
      workflow: 'invoices.yml',
      name: 'Send invoices',
      state: 'unknown',
      nextRunAt: minutes(-840),
      lastRun: scheduledRun('success', 34 * 60),
      missed: {
        lastRunAt: minutes(34 * 60),
        firstDueAt: minutes(10 * 60),
        dueCount: 1,
      },
    }),
    scheduled({
      fullName: 'example-org/web-app',
      workflow: 'dependencies.yml',
      name: 'Dependency report',
      schedules: [{ cron: '15 */6 * * *' }],
      nextRunAt: minutes(-90),
      lastRun: scheduledRun('running', 6),
    }),
    scheduled({
      fullName: 'example-org/docs',
      workflow: 'links.yml',
      name: 'Link check',
      schedules: [{ cron: '0 6 1 * *' }],
      nextRunAt: minutes(-11 * 24 * 60),
      lastRunStatus: 'none',
      lastRun: null,
    }),
    scheduled({
      fullName: 'example-org/legacy-importer',
      workflow: 'sync.yml',
      name: 'Catalogue sync',
      state: 'disabledInactivity',
      nextRunAt: null,
      lastRun: scheduledRun('success', 75 * 24 * 60),
    }),
  ],
};

const mockScheduled = (page: Page) =>
  mockOnly(page, { 'scheduled-workflows': SCHEDULED });

// One environment in each state the Deployments tab draws.
const deployed = (version: string, ago: number, login = 'sam-example') => ({
  ...(version.startsWith('v') ? { tag: version } : {}),
  sha: version.startsWith('v') ? 'd98f3c2' : version,
  fullSha: 'd98f3c2000000000000000000000000000000000',
  at: minutes(ago),
  actor: { login },
  runUrl: 'https://git.example.com/example-org/api-gateway/actions/runs/1',
});
const environment = (name: string, over: Record<string, unknown>) => ({
  name,
  historyUrl: `https://git.example.com/example-org/api-gateway/deployments/${name}`,
  ...over,
});
const succeeded = (version: string, ago: number, login?: string) => ({
  live: deployed(version, ago, login),
  finished: { ...deployed(version, ago, login), state: 'success' },
});
const ENVIRONMENTS: Record<string, unknown[]> = {
  'example-org/api-gateway': [
    environment('production', {
      behind: 9,
      live: {
        ...deployed('v2.4.1', 3 * 24 * 60),
        address: 'https://api.shop.example',
      },
      finished: { ...deployed('v2.5.0', 20), state: 'failed' },
    }),
    environment('staging', {
      behind: 0,
      ...succeeded('v2.5.0', 45, 'alex-example'),
    }),
  ],
  [GH_APP]: [
    environment('production', {
      behind: 3,
      ...succeeded('v4.0.0', 26 * 60, 'alex-example'),
      attempt: { ...deployed('v4.1.0', 3), state: 'running' },
    }),
  ],
  'example-org/wiki': [
    environment('production', {
      behind: 2,
      ...succeeded('a41c9e2', 5 * 24 * 60),
      attempt: {
        ...deployed('b07d1f4', 120, 'alex-example'),
        state: 'approval',
        runId: 1,
        canApprove: true,
        environments: ['production'],
      },
    }),
  ],
  'example-org/docs-site': [
    environment('github-pages', {
      behind: 0,
      ...succeeded('e5f1a2b', 9 * 24 * 60),
    }),
  ],
};
const mockDeployments = (page: Page) =>
  mockOnly(page, {
    'main-branches': {
      ...BRANCHES,
      branches: BRANCH_ROWS.map((row) =>
        ENVIRONMENTS[row.fullName]
          ? {
              ...row,
              environments: {
                total: ENVIRONMENTS[row.fullName].length,
                historyComplete: true,
                items: ENVIRONMENTS[row.fullName],
              },
            }
          : row,
      ),
    },
  });

const mockMarkedBranch = (page: Page) =>
  mockOnly(page, {
    'main-branches': {
      ...BRANCHES,
      branches: NEEDS_YOU_BRANCHES.branches.map((row, i) =>
        row.fullName === GH_APP ? BRANCH_ROWS[i] : row,
      ),
    },
  });
const notified = (over: Record<string, unknown>) => (page: Page) =>
  mockOnly(page, { 'forge-notifications': { notifications: [over] } });
const mockMarkedPull = notified({
  ...onForgejo('sandbox/proxy-stack', '/pulls/58'),
  hideId: 'event-58',
  number: 58,
  title: 'chore: bump traefik to v3.2',
  kind: 'reviewRequest',
  kinds: ['reviewRequest', 'mention'],
  isPullRequest: true,
  at: minutes(50),
});
const mockMarkedIssue = notified({
  ...onForgejo('sandbox/proxy-stack', '/issues/52'),
  hideId: 'event-52',
  number: 52,
  title: 'Proxy dashboard occasionally 502s right after a redeploy',
  kind: 'assigned',
  kinds: ['assigned'],
  isPullRequest: false,
  at: minutes(90),
});

// Runs one shot. A failure is kept and reported at the end, so one stale
// selector doesn't hide the others.
async function shot(name: string, run: () => Promise<void>) {
  try {
    await run();
    console.log(`ok   ${name}`);
  } catch (err) {
    failures.push(name);
    console.error(`FAIL ${name}: ${(err as Error).message.split('\n')[0]}`);
  }
}

async function save(page: Page, name: string, fullPage = false) {
  await page.waitForLoadState('networkidle');
  await page.screenshot({ path: path.join(OUT_DIR, `${name}.png`), fullPage });
}

async function setTheme(page: Page, theme: Theme) {
  await page.evaluate(
    (t) =>
      fetch('/api/v1/settings/theme', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({ theme: t }),
      }),
    theme,
  );
}

async function openPage(page: Page, url: string, theme: Theme) {
  // Going from one tab's address to another's only changes the hash, which
  // keeps the document and what it last read. A blank page first loads anew.
  await page.goto('about:blank');
  await page.goto(`${BASE_URL}${url}`);
  await page.waitForFunction(
    (t) => document.documentElement.getAttribute('data-theme') === t,
    theme,
  );
}

type Ready = (page: Page) => Promise<void>;

const rows =
  (selector: string): Ready =>
  async (page) => {
    await page.locator(selector).first().waitFor();
  };
const heading =
  (name: string | RegExp): Ready =>
  async (page) => {
    await page.getByRole('heading', { name }).first().waitFor();
  };

// One entry per page, in menu order, which is the order the README lists them
// in. `ready` only matches once the page shows real content, so a spinner or
// an error state is never shot.
const PAGES: {
  name: string;
  url: string;
  ready: Ready;
  phone?: boolean;
  full?: boolean;
  // Answers only this page needs. It returns what takes them away again.
  mock?: (page: Page, theme: Theme) => Promise<() => Promise<void>>;
}[] = [
  {
    name: 'branches',
    url: '/',
    mock: mockMarkedBranch,
    ready: async (page) => {
      await rows('[data-testid="main-branch-row"] .needs-red')(page);
    },
    phone: true,
  },
  {
    name: 'scheduled-runs',
    url: '/#scheduled',
    mock: mockScheduled,
    ready: rows('ul[aria-label="Scheduled runs"] li'),
    phone: true,
  },
  {
    name: 'deployments',
    url: '/#deployments',
    mock: mockDeployments,
    ready: rows('ul[aria-label="Environments"] li'),
    phone: true,
  },
  {
    name: 'needs-you',
    url: '/needs-you.html',
    mock: mockNeedsYou,
    full: true,
    ready: async (page) => {
      await page
        .getByText('Leaked secret in example-org/api-gateway.')
        .waitFor();
      await page.getByText('Scheduled run of “Nightly tests” failed').waitFor();
      await page.getByText('release-bot').waitFor();
      await page.getByRole('link', { name: /^Needs you: 12/ }).waitFor();
      await page.getByText('Run waiting for approval on').first().waitFor();
    },
    phone: true,
  },
  {
    name: 'pull-requests',
    url: '/pull-requests.html',
    mock: mockMarkedPull,
    ready: rows('#pr-rows .row .needs-amber'),
  },
  {
    name: 'issues',
    url: '/issues.html',
    mock: mockMarkedIssue,
    ready: rows('#issue-rows .row .needs-amber'),
  },
  {
    name: 'releases',
    url: '/releases.html',
    ready: rows('#pr-rows .row'),
  },
  {
    name: 'releases-published',
    url: '/releases.html#published',
    ready: rows('.releases-published .release-row'),
  },
  { name: 'bots', url: '/bots.html', ready: rows('#pr-rows .row') },
  {
    name: 'milestones',
    url: '/milestones.html',
    ready: rows('.mile-row .forge-mark'),
  },
  {
    name: 'insights',
    full: true,
    url: '/insights.html',
    ready: async (page) => {
      await heading('Backlog')(page);
      await heading('Time to close')(page);
      await heading('Busiest repos')(page);
    },
  },
  {
    name: 'audit-log',
    url: '/audit-log.html',
    ready: async (page) => {
      // A table on a desktop, a list of cards below 1024px.
      await page
        .locator('table tbody tr, [data-testid="audit-card"]')
        .first()
        .waitFor();
    },
    phone: true,
  },
  { name: 'settings', url: '/settings.html', ready: heading('Settings') },
  {
    name: 'repositories',
    url: '/settings.html#repositories',
    ready: rows('#repositories-rows tr'),
    phone: true,
  },
  {
    name: 'account',
    url: '/account.html',
    mock: mockAccount,
    full: true,
    ready: async (page) => {
      await heading('Account')(page);
      await page.locator('#passkey-list li').nth(1).waitFor();
      await page.getByText('demo-user on git.example.com').waitFor();
      // Pictures are plain <img>s: wait until each has decoded.
      await page.waitForFunction(() => {
        const images = [...document.querySelectorAll('main img')];
        return (
          images.length > 0 &&
          images.every((i) => (i as HTMLImageElement).naturalWidth > 0)
        );
      });
    },
  },
];

async function pipelineChecks(page: Page, theme: Theme) {
  const row = page.locator('#pr-rows .row', { hasText: '#139' }).first();
  await row
    .getByRole('button', { name: /pipeline|checks|CI/i })
    .first()
    .click();
  const dialog = page.getByRole('dialog', { name: 'Pipeline checks' });
  await dialog.waitFor();
  await dialog.getByText('SQLITE_BUSY').first().waitFor();
  await save(page, `pipeline-checks-${theme}`);
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'hidden' });
}

async function milestoneDialog(page: Page, theme: Theme) {
  const row = page.locator('#issue-rows .row', { hasText: '#145' }).first();
  await row.getByRole('button', { name: /^Milestone: / }).click();
  const dialog = page.getByRole('dialog', { name: /v1\.0/ });
  await dialog.waitFor();
  await dialog.getByText('Support saved filter presets').waitFor();
  await save(page, `milestone-dialog-${theme}`);
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'hidden' });
}

async function detailsDialog(
  page: Page,
  number: number,
  name: string,
  theme: Theme,
  ready: string,
) {
  const row = page.locator('#pr-rows .row', { hasText: `#${number}` }).first();
  await row.getByRole('button', { name: new RegExp(`^#${number} `) }).click();
  const dialog = page.getByRole('dialog', { name: /^Pull request details/ });
  await dialog.waitFor();
  await dialog.locator(ready).first().waitFor();
  // Avatars are plain <img>s: wait until each has decoded.
  await page.waitForFunction(() =>
    [...document.querySelectorAll('dialog[open] img')].every(
      (i) => (i as HTMLImageElement).complete,
    ),
  );
  await save(page, `${name}-${theme}`);
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'hidden' });
}

async function main() {
  mkdirSync(OUT_DIR, { recursive: true });
  const browser = await chromium.launch();
  const context = await browser.newContext({
    viewport: DESKTOP,
    timezoneId: 'UTC',
    locale: 'en-US',
  });
  const page = await context.newPage();

  // The first visit registers the owner, through a virtual passkey.
  await addVirtualAuthenticator(page);
  await page.goto(`${BASE_URL}/login.html`);
  await page.click('#register-submit');
  await page.waitForURL(`${BASE_URL}/setup`, { timeout: 15_000 });

  await mockApi(page);
  await mockChecks(page);

  for (const theme of THEMES) {
    await setTheme(page, theme);
    for (const { name, url, ready, phone, full, mock } of PAGES) {
      await shot(`${name}-${theme}`, async () => {
        await page.setViewportSize(DESKTOP);
        const unmock = await mock?.(page, theme);
        try {
          await openPage(page, url, theme);
          await ready(page);
          await save(page, `${name}-${theme}`, full);
        } finally {
          await unmock?.();
        }
      });
      if (name === 'pull-requests') {
        await shot(`pipeline-checks-${theme}`, () =>
          pipelineChecks(page, theme),
        );
        await shot(`pull-request-dialog-${theme}`, async () => {
          // Taller than a page shot, so all three comments fit.
          await page.setViewportSize({ width: 1280, height: 1330 });
          await detailsDialog(
            page,
            142,
            'pull-request-dialog',
            theme,
            '.markdown',
          );
        });
        await shot(`pull-request-sheet-${theme}`, async () => {
          await page.setViewportSize({ width: 360, height: 1150 });
          await detailsDialog(
            page,
            142,
            'pull-request-sheet',
            theme,
            '.markdown',
          );
        });
      }
      if (name === 'issues') {
        await shot(`milestone-dialog-${theme}`, async () => {
          await page.setViewportSize(DESKTOP);
          await milestoneDialog(page, theme);
        });
      }
      if (name === 'releases') {
        await shot(`release-dialog-${theme}`, () =>
          detailsDialog(page, 143, 'release-dialog', theme, '.markdown'),
        );
      }
      if (name === 'bots') {
        await shot(`bot-dialog-${theme}`, () =>
          detailsDialog(page, 88, 'bot-dialog', theme, '.details-collapsed'),
        );
      }
      if (phone) {
        await shot(`${name}-phone-${theme}`, async () => {
          await page.setViewportSize(PHONE);
          const unmock = await mock?.(page, theme);
          try {
            await openPage(page, url, theme);
            await ready(page);
            await save(page, `${name}-phone-${theme}`);
          } finally {
            await unmock?.();
          }
        });
      }
    }
  }

  // The setup page sits outside the app layout, so the theme reaches it
  // through the cookie the layout writes: visit a page under the layout first.
  for (const theme of THEMES) {
    await setTheme(page, theme);
    await page.setViewportSize(DESKTOP);
    await openPage(page, '/issues.html', theme);
    for (const { name, facts } of SETUP_SHOTS) {
      await page.unroute('**/api/v1/setup');
      await page.route('**/api/v1/setup', (route) => json(route, facts));
      for (const [suffix, size] of [
        ['', DESKTOP],
        ['-phone', PHONE],
      ] as const) {
        await shot(`${name}${suffix}-${theme}`, async () => {
          await page.setViewportSize(size);
          // The page before it may still be navigating, which aborts a goto.
          await page.waitForLoadState('networkidle');
          await page.goto(`${BASE_URL}/setup`);
          await page
            .getByRole('heading', { level: 1, name: 'Set up your board' })
            .waitFor();
          await page.locator('[aria-current="step"]').first().waitFor();
          await save(page, `${name}${suffix}-${theme}`, true);
        });
      }
    }
  }
  await context.close();

  // Login is shot signed out: a fresh context with no session.
  for (const theme of THEMES) {
    await shot(`login-${theme}`, async () => {
      const signedOut = await browser.newContext({
        viewport: DESKTOP,
        colorScheme: theme,
      });
      try {
        const loginPage = await signedOut.newPage();
        await loginPage.goto(`${BASE_URL}/login.html`);
        await loginPage.locator('#login-submit').waitFor();
        await save(loginPage, `login-${theme}`);
      } finally {
        await signedOut.close();
      }
    });
  }

  await browser.close();

  if (failures.length > 0) {
    console.error(
      `\n${failures.length} screenshot(s) failed, likely a selector that no longer matches:\n  ${failures.join('\n  ')}`,
    );
    process.exit(1);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
