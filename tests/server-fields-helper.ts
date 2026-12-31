import { forgeHealth } from './forge-health-helper';
import { fullIssue, fullPullRequest } from './full-rows-helper';
import {
  branchFields,
  countFields,
  draftFields,
  navCountsFor,
} from './nav-counts-helper';

export { fullIssue, fullPullRequest };

// The whole /api/v1/dashboard body around a list of pull requests, and
// optionally of issues.
export function fullDashboard(
  pullRequests: Parameters<typeof fullPullRequest>[0][],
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
