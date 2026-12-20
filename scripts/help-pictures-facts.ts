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
  message: 'Merge conflict. Resolve it on the forge, then merge.',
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

/** One picture: the row it crops, drawn from these facts. */
export interface Picture {
  /** The file name, without the theme suffix or extension. */
  name: string;
  /** The pull request the row is about. */
  pullRequest: ReturnType<typeof fullPullRequest>;
  /** The words the picture is of, found in the row. */
  chip: string;
}

export const PICTURES: readonly Picture[] = [
  { name: 'behind-main', pullRequest: BEHIND_MAIN, chip: 'Behind main' },
  { name: 'conflict', pullRequest: CONFLICT, chip: 'Conflict' },
];

/** What GET /api/v1/dashboard answers with this one pull request. */
export function dashboardWith(pullRequest: Picture['pullRequest']) {
  const forges = [forgeHealth('github')];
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
    repos: [],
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
