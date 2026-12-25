import { forgeHealth } from './forge-health-helper';
import {
  branchFields,
  countFields,
  draftFields,
  navCountsFor,
} from './nav-counts-helper';

// A pull request as /api/v1/dashboard sends it: every field api/openapi.yaml
// marks required, so the mock-vs-spec guard passes. A spec writes the fields
// it cares about and the rest takes the quiet value; `checks` always has all
// six counts, as the server sends them.
type Row = { ci: string; draft?: boolean; checks?: object };

export function fullPullRequest<T extends Row>(pr: T) {
  return {
    authorAvatarUrl: '',
    authorUrl: '',
    awaitingWorkflowApproval: false,
    runAwaitingApproval: 'not_waiting',
    baseBranch: 'main',
    headBranch: 'feature',
    headSha: 'd98f3c2',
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
    allowedActions: [{ action: 'close' }],
    empty: false,
    failingCi: pr.ci === 'failure',
    queuedOnly: false,
    outOfDate: false,
    greenBehindBase: false,
    navBehind: false,
    navConflict: false,
    needsReview: false,
    readyToMerge: pr.ci === 'success' && !pr.draft,
    autoUpdate: { enabled: false, source: 'repo', unavailable: null },
    ...pr,
    checks: {
      passed: 0,
      running: 0,
      waiting: 0,
      failed: 0,
      skipped: 0,
      unknown: 0,
      ...pr.checks,
    },
  };
}

// An issue as /api/v1/dashboard sends it: every field the schema requires,
// with the quiet value for what a spec does not state.
export function fullIssue<T extends object>(issue: T) {
  return {
    url: '',
    author: 'claude',
    authorAvatarUrl: '',
    authorUrl: '',
    labels: [],
    milestone: null,
    housekeeping: false,
    linkedPullRequests: [],
    mentionedByPullRequests: [],
    referencedByPullRequests: [],
    shippedIn: [],
    ...issue,
  };
}

// The whole /api/v1/dashboard body around a list of pull requests, and
// optionally of issues.
export function fullDashboard(
  pullRequests: Row[],
  issues: Parameters<typeof fullIssue>[0][] = [],
) {
  const generatedAt = new Date().toISOString();

  return {
    generatedAt,
    forges: [forgeHealth('github')],
    pullRequests: pullRequests.map(fullPullRequest),
    issues: issues.map(fullIssue),
    openIssueCount: issues.length,
    firstRefreshDone: true,
    ...countFields(navCountsFor(pullRequests, 0)),
    ...branchFields({
      generatedAt,
      forges: [forgeHealth('github')],
      branches: [],
    }),
    repos: [],
    repoDefaults: { autoUpdateBranch: false, rebaseBots: false },
    pageAutoUpdate: { pullRequests: false, bots: false },
    hiddenDrafts: 0,
    ...draftFields({ pullRequests: 0, releases: 0, bots: 0 }),
    autoMerged: [],
    queuedActions: [],
    readIntervalSeconds: 60,
    recentlyStarted: false,
    hideDependencyDashboard: false,
    ignoredTitlesSet: false,
  };
}
