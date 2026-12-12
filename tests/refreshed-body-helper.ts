// What a mocked POST /api/v1/dashboard/refresh answers with when a spec only
// cares that the press was accepted: an empty dashboard with every field
// api/openapi.yaml requires.
import { dashboardBody } from './dashboard-body-helper';
import { forgeHealth } from './forge-health-helper';
import {
  branchFields,
  countFields,
  draftFields,
  mainBranchPageOf,
  navCountsFor,
} from './nav-counts-helper';

export const refreshedBody = () =>
  dashboardBody({
    generatedAt: new Date().toISOString(),
    forges: [forgeHealth('github')],
    pullRequests: [],
    issues: [],
    repos: [],
    hiddenDrafts: 0,
    firstRefreshDone: true,
    readIntervalSeconds: 60,
    autoMerged: [],
    queuedActions: [],
    recentlyStarted: false,
    hideDependencyDashboard: true,
    ignoredTitlesSet: false,
    ...countFields(navCountsFor([], 0)),
    ...draftFields({ pullRequests: 0, releases: 0, bots: 0, issues: 0 }),
    ...branchFields(mainBranchPageOf([])),
  });
