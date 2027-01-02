// The dashboard the wait chip tests mock: one pull request as the server sends
// it, in an otherwise quiet board.
import {
  allowedActionsFixture,
  allowedActionsFor,
  kindFor,
  outputFor,
  type StandInPR,
  statusFor,
} from '../../../../tests/allowed-actions-stand-in';
import { fullPullRequest } from '../../../../tests/full-rows-helper';
import capabilities from '../../../../tests/generated/forge-capabilities.json';

type MockPR = Record<string, unknown>;

// What a test states, then the server's own answers for the fields it leaves
// out, from the generated table.
function served(raw: MockPR) {
  const pr = raw as MockPR & StandInPR & { ci: string };
  return fullPullRequest({
    ...pr,
    allowedActions: pr.allowedActions ?? allowedActionsFor(pr),
    status: pr.status !== undefined ? pr.status : statusFor(pr),
    kind: pr.kind ?? kindFor(pr),
    outOfDate: outputFor(allowedActionsFixture, {
      forge: pr.forge,
      behind: pr.behind,
      empty: pr.empty,
    }).outOfDate,
  });
}

const NONE = {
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
};
const NO_DRAFTS = { pullRequests: 0, releases: 0, bots: 0 };

// `extra` is what a test states beyond the one pull request.
export function waitChipSnapshot(pr: MockPR, extra: MockPR = {}) {
  const generatedAt = new Date().toISOString();
  const forge = pr.forge as keyof typeof capabilities.forges;
  const forges = [
    {
      forge,
      reachable: true,
      repoCount: 1,
      capabilities: { ...capabilities.forges[forge] },
    },
  ];
  return {
    generatedAt,
    forges,
    pullRequests: [served(pr)],
    issues: [],
    repos: [],
    openIssueCount: 0,
    firstRefreshDone: true,
    navCounts: {
      pullRequests: NONE,
      issues: { total: 0 },
      releases: NONE,
      bots: NONE,
    },
    countsByKind: {
      regular: NONE,
      release: NONE,
      dependency: NONE,
      issues: { total: 0 },
      leakedSecrets: 0,
      needsYou: { total: 0, urgent: 0, unread: [] },
    },
    mainBranches: { generatedAt, forges, branches: [] },
    repoDefaults: { autoUpdateBranch: false, rebaseBots: false },
    pageAutoUpdate: { pullRequests: false, bots: false },
    hiddenDrafts: 0,
    hiddenDraftsByPage: NO_DRAFTS,
    hiddenDraftsByKind: { regular: 0, release: 0, dependency: 0 },
    autoMerged: [],
    queuedActions: [],
    readIntervalSeconds: 30,
    recentlyStarted: false,
    hideDependencyDashboard: false,
    ignoredTitlesSet: false,
    ...extra,
  };
}

// The app's layout holds <main> in its .wrap column, which the widths depend
// on; the harness mounts a bare one.
export function pageColumn() {
  const column = document.createElement('div');
  column.className = 'wrap';
  column.append(...document.querySelectorAll('body > main'));
  document.body.append(column);
}

export function dropPageColumn() {
  for (const column of document.querySelectorAll('body > .wrap'))
    column.remove();
}

// What the page posts besides the action under test: which rows its stream
// should follow.
export async function quietStreamWatch(page: {
  route(
    url: string,
    handler: (route: {
      fulfill(answer: { status: number }): Promise<unknown> | unknown;
    }) => unknown,
  ): Promise<unknown>;
}) {
  await page.route('**/api/v1/dashboard/stream/watch', (route) =>
    route.fulfill({ status: 204 }),
  );
}
