// The facts behind the pictures in Help (#7564): pull requests with made-up
// names, shaped as the server sends them. help-pictures.ts draws these through
// the real app, and help-pictures.test.ts holds them to the API schema and to
// the words the Help page uses, so a picture can't show a state the server
// never reports.
import { dashboardBody } from '../tests/dashboard-body-helper';
import { forgeHealth } from '../tests/forge-health-helper';
import { mainBranchesBody } from '../tests/main-branches-body-helper';
import {
  branchFields,
  countFields,
  draftFields,
  navCountsFor,
} from '../tests/nav-counts-helper';
import { fullPullRequest } from '../tests/server-fields-helper';

const minutesAgo = (n: number) =>
  new Date(Date.now() - n * 60_000).toISOString();

// What the server sends for a branch that has fallen behind main: the Merge
// action is refused with the code `behind`, and the fix is Update branch.
const behind = {
  code: 'behind',
  message: 'Behind the base branch',
  reason: 'behind',
};

export const BEHIND_MAIN = fullPullRequest({
  forge: 'github',
  repo: 'example-org/shop',
  number: 47,
  title: 'Change the refund period',
  url: 'https://github.com/example-org/shop/pull/47',
  author: 'sam-example',
  draft: false,
  ci: 'success',
  labels: [],
  createdAt: minutesAgo(90),
  updatedAt: minutesAgo(12),
  kind: 'regular',
  mergeStatus: 'blocked',
  behind: true,
  outOfDate: true,
  navBehind: true,
  readyToMerge: false,
  baseBranch: 'main',
  allowedActions: [
    { action: 'merge', blocked: behind },
    { action: 'close' },
    { action: 'update_branch', primary: true },
    { action: 'auto_merge' },
  ],
  status: { ...behind, action: 'update_branch' },
});

// What the server sends for a confirmed conflict on GitHub: Merge is refused
// with the code `conflict`, and the row offers Resolve.
const conflict = {
  code: 'conflict',
  message: 'Merge conflict',
  next: 'Resolve it on the forge to unlock Merge',
  reason: 'conflict',
};

export const CONFLICT = fullPullRequest({
  forge: 'github',
  repo: 'example-org/shop',
  number: 52,
  title: 'Add a gift card option',
  url: 'https://github.com/example-org/shop/pull/52',
  author: 'sam-example',
  draft: false,
  ci: 'success',
  labels: [],
  createdAt: minutesAgo(180),
  updatedAt: minutesAgo(25),
  kind: 'regular',
  mergeStatus: 'conflicting',
  behind: false,
  baseBranch: 'main',
  allowedActions: [{ action: 'merge', blocked: conflict }, { action: 'close' }],
  status: { ...conflict },
});

// What the server sends for a Forgejo pull request whose mergeable flag stayed
// false with no refused merge to prove a conflict: Merge is refused with the
// code `conflict`, and Update branch is how to find out.
const unconfirmed = {
  code: 'conflict',
  message: 'Conflict not confirmed',
  next: "The forge hasn't confirmed it. Update the branch to find out",
  reason: 'conflict_unconfirmed',
};

export const CONFLICT_UNCONFIRMED = fullPullRequest({
  forge: 'forgejo',
  repo: 'example-org/shop',
  number: 58,
  title: 'Sort orders by date',
  url: 'https://forge.example.com/example-org/shop/pulls/58',
  author: 'sam-example',
  draft: false,
  ci: 'success',
  labels: [],
  createdAt: minutesAgo(240),
  updatedAt: minutesAgo(40),
  kind: 'regular',
  mergeStatus: 'conflicting',
  conflictConfirmed: false,
  behind: true,
  baseBranch: 'main',
  allowedActions: [
    { action: 'merge', blocked: unconfirmed },
    { action: 'close' },
    { action: 'update_branch' },
  ],
  status: { ...unconfirmed },
  conflictNotice: {
    level: 'warning',
    title: 'Conflict not confirmed',
    line: 'Update the branch to find out',
    unansweredLine: 'Check again once the forge answers',
  },
});

/** One picture: the row it crops, drawn from these facts. */
export interface Picture {
  /** The file name, without the theme suffix or extension. */
  name: string;
  /** The pull request the row is about. */
  pullRequest: ReturnType<typeof fullPullRequest>;
  /** The row's chip. */
  chip: string;
  /** What the row says where it says more than its chip. */
  words?: string;
}

export const PICTURES: readonly Picture[] = [
  { name: 'behind-main', pullRequest: BEHIND_MAIN, chip: 'Behind main' },
  { name: 'conflict', pullRequest: CONFLICT, chip: 'Conflict' },
  {
    name: 'conflict-not-confirmed',
    pullRequest: CONFLICT_UNCONFIRMED,
    chip: 'Conflict',
    words: 'Conflict not confirmed',
  },
];

// A section needs a repository to list, or the page draws its empty state.
const SECTION_REPO = {
  forge: 'github',
  fullName: 'example-org/shop',
  url: 'https://github.com/example-org/shop',
  hasWebhook: true,
  canManageWebhooks: true,
  ignored: false,
  ignoredPRs: false,
  ignoredIssues: false,
  autoUpdateBranch: false,
  rebaseBots: false,
  autoUpdateBranchOwn: false,
  rebaseBotsOwn: false,
};

/** What the dashboard answers while a section is drawn. */
export const sectionDashboard = () =>
  dashboardWith(BEHIND_MAIN, [SECTION_REPO]);

/** A picture of part of a page, not of a pull request row. */
export const SECTION_PICTURES = [
  {
    name: 'defaults-for-all-repos',
    /** The page that draws the part, and the part itself. */
    page: '/settings.html#repositories',
    selector: '.defaults',
    words: 'Default for all repos',
  },
] as const;

/** What GET /api/v1/dashboard answers with this one pull request. */
export function dashboardWith(
  pullRequest: Picture['pullRequest'],
  repos: readonly unknown[] = [],
) {
  const { forge } = pullRequest as unknown as { forge: 'github' | 'forgejo' };
  const forges = [forgeHealth(forge)];
  const generatedAt = new Date().toISOString();
  const branches = mainBranchesBody({
    generatedAt,
    counts: { failed: 0, running: 0, none: 0, passed: 0, total: 0 },
    branches: [],
    forges,
  });
  return dashboardBody({
    generatedAt,
    readIntervalSeconds: 600,
    firstRefreshDone: true,
    forges,
    repos,
    pullRequests: [pullRequest],
    issues: [],
    hiddenDrafts: 0,
    hideDependencyDashboard: false,
    ignoredTitlesSet: false,
    recentlyStarted: false,
    ...branchFields(branches),
    ...draftFields({ pullRequests: 0, releases: 0, bots: 0 }),
    autoMerged: [],
    queuedActions: [],
    ...countFields(navCountsFor([pullRequest], 0)),
  });
}
