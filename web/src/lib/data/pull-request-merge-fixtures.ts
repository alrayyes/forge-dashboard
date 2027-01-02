// Complete answers for the Merge component tests: every field api/openapi.yaml
// requires of a dashboard and a pull request, at its quiet value. A test states
// only what it is about.
import {
  allowedActionsFixture,
  allowedActionsFor,
  kindFor,
  outputFor,
  type StandInPR,
  statusFor,
} from '../../../../tests/allowed-actions-stand-in';
import { dashboardBody as partialBody } from '../../../../tests/dashboard-body-helper';

const pages = () => ({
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

// What the server adds to a pull request, from the same table the e2e stand-in
// reads.
function full(mock: StandInPR & Record<string, unknown>) {
  return {
    authorAvatarUrl: '',
    authorUrl: '',
    checks: {
      passed: 0,
      running: 0,
      waiting: 0,
      failed: 0,
      skipped: 0,
      unknown: 0,
    },
    behind: false,
    editedByOthers: false,
    headSha: '',
    baseBranch: 'main',
    headBranch: 'feature',
    crossRepository: false,
    stack: null,
    stackedOn: null,
    stackChildren: [],
    requestedReviewerLogins: [],
    reviewComments: 0,
    conversationComments: 0,
    closesIssues: [],
    refsIssues: [],
    mentionsIssues: [],
    unresolvedThreads: null,
    awaitingWorkflowApproval: false,
    runAwaitingApproval: 'not_waiting',
    checksIncomplete: false,
    reviewRequestedFromMe: false,
    empty: false,
    readyToMerge: false,
    failingCi: mock.ci === 'failure',
    greenBehindBase: false,
    navBehind: false,
    navConflict: false,
    needsReview: false,
    autoUpdate: { enabled: false, source: 'page', unavailable: null },
    ...mock,
    allowedActions: allowedActionsFor(mock),
    status: statusFor(mock),
    kind: kindFor(mock),
    outOfDate: outputFor(allowedActionsFixture, {
      forge: mock.forge,
      behind: mock.behind,
      empty: mock.empty,
    }).outOfDate,
  };
}

// What the pop-up reads about a pull request with nothing written on it.
export const details = {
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
};

export function dashboardBody({
  pullRequests,
  ...over
}: {
  generatedAt: string;
  forges: unknown[];
  pullRequests: object[];
  issues: unknown[];
}) {
  return partialBody({
    firstRefreshDone: true,
    navCounts: {
      pullRequests: pages(),
      issues: { total: 0 },
      releases: pages(),
      bots: pages(),
    },
    countsByKind: {
      regular: pages(),
      dependency: pages(),
      release: pages(),
      issues: { total: 0 },
      leakedSecrets: 0,
    },
    mainBranches: {
      generatedAt: over.generatedAt,
      forges: over.forges,
      branches: [],
    },
    repos: [],
    hiddenDrafts: 0,
    hiddenDraftsByPage: { pullRequests: 0, releases: 0, bots: 0 },
    hiddenDraftsByKind: { regular: 0, dependency: 0, release: 0 },
    autoMerged: [],
    queuedActions: [],
    readIntervalSeconds: 30,
    recentlyStarted: false,
    hideDependencyDashboard: false,
    ignoredTitlesSet: false,
    ...over,
    pullRequests: (pullRequests as (StandInPR & Record<string, unknown>)[]).map(
      full,
    ),
  });
}
