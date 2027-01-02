// A whole GET /api/v1/dashboard body around a list of pull requests, with every
// field api/openapi.yaml marks required, for component tests that mock the read.
// tests/server-fields-helper.ts does the same for the e2e specs, but it imports
// Playwright, which a browser test cannot. The counts are all zero: no test that
// uses this is about the nav.
import table from '../../../../tests/generated/forge-capabilities.json';

type Row = { ci: string; draft?: boolean };

function fullPullRequest<T extends Row>(row: T) {
  return {
    authorAvatarUrl: '',
    authorUrl: '',
    awaitingWorkflowApproval: false,
    runAwaitingApproval: 'not_waiting',
    baseBranch: 'main',
    headBranch: 'feature',
    headSha: 'd98f3c2',
    behind: false,
    kind: 'regular',
    crossRepository: false,
    editedByOthers: false,
    checksIncomplete: false,
    reviewRequestedFromMe: false,
    requestedReviewerLogins: [],
    reviewComments: 0,
    conversationComments: 0,
    unresolvedThreads: null,
    closesIssues: [],
    refsIssues: [],
    shippedIn: [],
    mentionsIssues: [],
    stack: null,
    stackedOn: null,
    stackChildren: [],
    status: null,
    empty: false,
    failingCi: row.ci === 'failure',
    outOfDate: false,
    greenBehindBase: false,
    navBehind: false,
    navConflict: false,
    needsReview: false,
    readyToMerge: row.ci === 'success' && !row.draft,
    autoUpdate: { enabled: false, source: 'repo', unavailable: null },
    checks: {
      passed: 0,
      running: 0,
      waiting: 0,
      failed: 0,
      skipped: 0,
      unknown: 0,
    },
    ...row,
  };
}

const none = () => ({
  total: 0,
  running: 0,
  queued: 0,
  failed: 0,
  passed: 0,
  cancelled: 0,
  noChecks: 0,
  awaitingApproval: 0,
  behindBase: 0,
  inConflict: 0,
});

export function fullDashboard(pullRequests: Row[]) {
  const generatedAt = new Date().toISOString();
  const issues = { total: 0 };
  const drafts = () => ({ pullRequests: 0, releases: 0, bots: 0 });
  return {
    generatedAt,
    forges: [
      {
        forge: 'github',
        reachable: true,
        repoCount: 1,
        capabilities: { ...table.forges.github },
      },
    ],
    pullRequests: pullRequests.map(fullPullRequest),
    issues: [],
    openIssueCount: 0,
    firstRefreshDone: true,
    navCounts: {
      pullRequests: none(),
      issues,
      releases: none(),
      bots: none(),
    },
    countsByKind: {
      regular: none(),
      dependency: none(),
      release: none(),
      issues,
      leakedSecrets: 0,
    },
    mainBranches: { generatedAt, forges: [], branches: [] },
    repos: [],
    repoDefaults: { autoUpdateBranch: false, rebaseBots: false },
    pageAutoUpdate: { pullRequests: false, bots: false },
    hiddenDrafts: 0,
    hiddenDraftsByPage: drafts(),
    hiddenDraftsByKind: { regular: 0, dependency: 0, release: 0 },
    autoMerged: [],
    queuedActions: [],
    readIntervalSeconds: 30,
    recentlyStarted: false,
    hideDependencyDashboard: false,
    ignoredTitlesSet: false,
  };
}

/** A pull request's details with nothing written on it. */
export const emptyDetails = () => ({
  description: {
    text: '',
    format: 'markdown',
    truncated: false,
    edited: false,
    reactions: {
      thumbsUp: { count: 0, logins: [] },
      thumbsDown: { count: 0, logins: [] },
    },
  },
  comments: [],
  commentCount: 0,
  commentsTruncated: false,
  reviewCommentCount: 0,
  reviewCommentsTruncated: false,
  releaseNotes: null,
  shippedIn: [],
});
