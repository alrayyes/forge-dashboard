// The large made-up board the performance check measures: every answer the
// measured pages read, built from nothing real. The sizes are made-up round
// numbers, large enough to make a page work hard: thousands of open and closed
// items over 100 repositories.
import { dashboardBody } from '../../tests/dashboard-body-helper';
import { forgeHealth } from '../../tests/forge-health-helper';
import { mainBranchesBody } from '../../tests/main-branches-body-helper';
import {
  branchFields,
  countFields,
  draftFields,
  navCountsFor,
} from '../../tests/nav-counts-helper';
import { fullIssue, fullPullRequest } from '../../tests/server-fields-helper';
import {
  settingsBody,
  settingsSummaryBody,
} from '../../tests/settings-body-helper';
import { compactBody } from '../../web/src/lib/data/closed-compact-fixture';

export const SIZES = {
  repos: 100,
  openIssues: 5000,
  openPulls: 2000,
  closedIssues: 6000,
  closedPulls: 22_000,
  milestones: 10_000,
};

// What the Milestones page asks for at a time, and what its search types.
const PER_PAGE = 25;
export const MILESTONE_SEARCH = '4321';

const many = <T>(length: number, of: (i: number) => T): T[] =>
  Array.from({ length }, (_, i) => of(i));

const DAY = 86_400_000;
const daysAgo = (n: number) => new Date(Date.now() - n * DAY).toISOString();

const AUTHORS = ['demo-user', 'demo-colleague', 'demo-bot', 'demo-reviewer'];
const LABELS = [
  'bug',
  'idea',
  'docs',
  'chore',
  'dependencies',
  'frontend',
  'backend',
].map((name) => ({ name, color: '0075ca' }));

const REPOS = many(SIZES.repos, (i) => ({
  forge: i % 3 ? ('github' as const) : ('forgejo' as const),
  repo: `demo-org/example-${i}`,
}));

// Spread with a step so neighbouring rows don't share a repository.
const repoOf = (i: number, step: number) => REPOS[(i * step) % REPOS.length];
const labelsOf = (i: number) => [LABELS[i % 7], LABELS[(i + 3) % 7]];
const urlOf = (repo: string, kind: string, number: number) =>
  `https://github.com/${repo}/${kind}/${number}`;

function openPulls() {
  return many(SIZES.openPulls, (i) => {
    const { forge, repo } = repoOf(i, 7);
    // Mostly ordinary rows, with enough bot and release rows to fill those
    // two pages.
    const kind =
      i % 40 === 0 ? 'release' : i % 8 === 0 ? 'dependency' : 'regular';
    return fullPullRequest({
      forge,
      repo,
      number: 10_000 + i,
      title: `Example change ${i} with a title of an ordinary length`,
      url: urlOf(repo, 'pull', 10_000 + i),
      kind,
      author: AUTHORS[i % 4],
      draft: false,
      labels: labelsOf(i),
      ci: ['success', 'failure', 'pending', 'none'][i % 4],
      mergeStatus: 'mergeable',
      behind: false,
      createdAt: daysAgo(i % 20),
      updatedAt: daysAgo(i % 5),
    });
  });
}

function openIssues() {
  return many(SIZES.openIssues, (i) => {
    const { forge, repo } = repoOf(i, 3);
    return fullIssue({
      forge,
      repo,
      number: 100 + i,
      title: `Example issue ${i} with a title of an ordinary length`,
      url: urlOf(repo, 'issues', 100 + i),
      author: AUTHORS[i % 4],
      labels: labelsOf(i),
      createdAt: daysAgo(i % 60),
      updatedAt: daysAgo(i % 9),
    });
  });
}

function mainBranches() {
  return mainBranchesBody({
    generatedAt: new Date().toISOString(),
    forges: [forgeHealth('github'), forgeHealth('forgejo')],
    branches: REPOS.map(({ forge, repo }, i) => ({
      forge,
      fullName: repo,
      url: `https://github.com/${repo}`,
      branch: 'main',
      status: i < 4 ? 'failed' : 'passed',
      commit: null,
      failingJobs: [],
      queuedOnly: false,
      finishedAt: daysAgo(i % 9),
      durationSeconds: 60 + i,
      runUrl: '',
      checks: {
        passed: 3,
        skipped: 0,
        running: 0,
        waiting: 0,
        failed: 0,
        unknown: 0,
      },
      latestRelease: null,
      staleSince: null,
    })),
  });
}

function closed(kind: 'issue' | 'pull') {
  const count = kind === 'issue' ? SIZES.closedIssues : SIZES.closedPulls;
  return {
    filling: false,
    windowDays: 90,
    items: many(count, (i) => {
      const { forge, repo } = repoOf(i, 11);
      const closedAt = daysAgo((i % 85) + 0.5);
      return {
        forge,
        repo,
        number: 1000 + i,
        title: `Closed example ${kind} ${i} with a title of an ordinary length`,
        url: urlOf(repo, kind === 'issue' ? 'issues' : 'pull', 1000 + i),
        author: AUTHORS[i % 4],
        authorAvatarUrl: '',
        labels: [LABELS[i % 7], LABELS[(i + 1) % 7]],
        createdAt: daysAgo((i % 85) + 2),
        closedAt,
        ...(kind === 'issue'
          ? { closeReason: 'completed' }
          : { mergedAt: i % 12 ? closedAt : null }),
      };
    }),
  };
}

function milestone(i: number) {
  const { forge, repo } = repoOf(i, 11);
  return {
    forge,
    repo,
    number: 1 + i,
    title: `Example milestone ${i} for a release`,
    description:
      'An ordinary description of what this milestone is meant to deliver, long enough to wrap on a phone.',
    state: 'open',
    dueOn: i % 3 ? daysAgo(45 - (i % 90)).slice(0, 10) : null,
    openCount: i % 7,
    closedCount: i % 30,
    url: urlOf(repo, 'milestone', 1 + i),
    updatedAt: daysAgo(i % 300),
  };
}

// The page asks the server for one page at a time, so an answer is a page's
// worth of a list this large, with the figures for the whole of it.
function milestonePage(rows: number[], total: number) {
  const forge: Record<string, number> = { all: total };
  for (let i = 0; i < total; i++) {
    const id = repoOf(i, 11).forge;
    forge[id] = (forge[id] ?? 0) + 1;
  }
  return {
    filling: false,
    forges: [
      { forge: 'github', readable: true },
      { forge: 'forgejo', readable: true },
    ],
    milestones: rows.map(milestone),
    total,
    all: SIZES.milestones,
    page: 1,
    perPage: PER_PAGE,
    counts: {
      state: { open: total, closed: 0, all: total },
      due: { any: total, overdue: 0, soon: 0, none: 0 },
      forge,
    },
  };
}

function dashboard() {
  const pullRequests = openPulls();
  const issues = openIssues();
  const branches = mainBranches();
  return dashboardBody({
    generatedAt: new Date().toISOString(),
    forges: branches.forges,
    repos: REPOS.map(({ forge, repo }) => ({
      forge,
      fullName: repo,
      url: `https://github.com/${repo}`,
      hasWebhook: true,
      canManageWebhooks: true,
      ignored: false,
      ignoredPRs: false,
      ignoredIssues: false,
      autoUpdateBranch: false,
      rebaseBots: false,
    })),
    pullRequests,
    issues,
    firstRefreshDone: true,
    ...branchFields(branches as never),
    ...countFields(
      navCountsFor(pullRequests, issues.length),
      0,
      SIZES.milestones,
    ),
    hiddenDrafts: 0,
    ...draftFields({ pullRequests: 0, releases: 0, bots: 0 }),
    autoMerged: [],
    queuedActions: [],
    readIntervalSeconds: 60,
    recentlyStarted: false,
    hideDependencyDashboard: false,
    ignoredTitlesSet: false,
  });
}

// A closed list in the compact form the page reads, with and without titles.
function closedLists(kind: string, { items }: { items: object[] }) {
  const path = `/api/v1/${kind}/closed/compact`;
  return Object.fromEntries(
    [path, `${path}?titles=true`].map((key) => [key, compactBody(key, items)]),
  );
}

// Path to JSON text, built once so serving an answer costs nothing while the
// browser is measured. A path with a search answers only that search; the
// server falls back to the path alone.
export function bodies(): Record<string, string> {
  const settings = settingsBody({});
  const answers = {
    '/api/v1/dashboard': dashboard(),
    '/api/v1/main-branches': mainBranches(),
    ...closedLists('issues', closed('issue')),
    ...closedLists('pull-requests', closed('pull')),
    '/api/v1/milestones': milestonePage(
      many(PER_PAGE, (i) => i),
      SIZES.milestones,
    ),
    [`/api/v1/milestones?q=${MILESTONE_SEARCH}`]: milestonePage(
      [Number(MILESTONE_SEARCH)],
      1,
    ),
    '/api/v1/auth/session': {
      username: 'demo-owner',
      displayName: 'Demo Owner',
      kind: 'passkey',
    },
    '/api/v1/settings': settings,
    '/api/v1/settings/summary': settingsSummaryBody(settings),
  };
  return Object.fromEntries(
    Object.entries(answers).map(([path, body]) => [path, JSON.stringify(body)]),
  );
}
