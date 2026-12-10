// The `navCounts` a mocked /api/v1/dashboard answers with (#1315). A spec that
// mocks the pull request list builds the numbers here so the nav has something
// to show.
//
// There is no counting rule here (#1341). Which page a pull request lands on and
// which number it raises comes from tests/generated/nav-counts.json, which a Go
// test builds by running the server's own counting (buildCountsByKind) on every kind, CI state,
// draft and hidden combination, and fails on when the rule or a field name
// changes and the file isn't regenerated. All this adds up what the table says.
import { forgeHealth } from './forge-health-helper';
import table from './generated/nav-counts.json';

type Mock = {
  kind?: string;
  ci?: string;
  draft?: boolean;
  hidden?: boolean;
  // Behind its base branch, and with nothing left to merge (#4629).
  behindBase?: boolean;
  empty?: boolean;
};

type Page = {
  total: number;
  running: number;
  failed: number;
  passed: number;
  cancelled: number;
  noChecks: number;
  behind: number;
};

const states = [
  'running',
  'failed',
  'passed',
  'cancelled',
  'noChecks',
] as const;

const empty = (): Page => ({
  total: 0,
  running: 0,
  failed: 0,
  passed: 0,
  cancelled: 0,
  noChecks: 0,
  behind: 0,
});

export function navCountsFor(pullRequests: unknown[], openIssueCount: number) {
  const pages: Record<string, Page> = {
    pullRequests: empty(),
    releases: empty(),
    bots: empty(),
  };
  for (const pr of pullRequests as Mock[]) {
    const kind = pr.kind ?? 'regular';
    const ci = pr.ci ?? 'none';
    const row = table.pullRequests.find(
      (r) =>
        r.kind === kind &&
        r.ci === ci &&
        r.draft === Boolean(pr.draft) &&
        r.hidden === Boolean(pr.hidden) &&
        r.behindBase === Boolean(pr.behindBase) &&
        r.empty === Boolean(pr.empty),
    );
    if (!row)
      throw new Error(
        `nav-counts fixture has no row for kind "${kind}", ci "${ci}": widen the combinations in internal/api/nav_counts_fixture_test.go`,
      );
    if (!row.page) continue;
    const page = pages[row.page];
    page.total++;
    const state = states.find((s) => s === row.state);
    if (!state)
      throw new Error(
        `nav-counts fixture row for kind "${kind}", ci "${ci}" names state "${row.state}", which this helper does not count`,
      );
    page[state]++;
    page.behind += row.behind;
  }

  return {
    pullRequests: pages.pullRequests,
    issues: { total: openIssueCount },
    releases: pages.releases,
    bots: pages.bots,
  };
}

// The Branches badge is not in navCounts: the page counts the main branch rows
// the snapshot carries (#2886). A mocked dashboard sends this beside navCounts
// so the nav has `total` rows to count, `failed` of them failing.
export function mainBranchPageFor(total: number, failed = 0) {
  return mainBranchPageOf(
    Array.from({ length: total }, (_, i) => (i < failed ? 'failed' : 'passed')),
  );
}

// The same page with one row per status given, in order.
export function mainBranchPageOf(statuses: string[]) {
  return {
    generatedAt: new Date().toISOString(),
    forges: [forgeHealth('github')],
    branches: statuses.map((status, i) => ({
      forge: 'github',
      fullName: `acme/repo-${i}`,
      url: `https://github.com/acme/repo-${i}`,
      branch: 'main',
      status,
      commit: null,
      failingJobs: [],
      queuedOnly: false,
      finishedAt: null,
      durationSeconds: null,
      runUrl: '',
      checks: { passed: 0, skipped: 0, running: 0, waiting: 0, failed: 0 },
      latestRelease: null,
      staleSince: null,
    })),
  };
}

// A dashboard body carries the counts, the hidden drafts and the main branch
// rows twice: by kind, which the page reads, and under the older names the API
// still sends (#5256). A mock states each once, through these.
type ByPage = {
  pullRequests?: unknown;
  releases?: unknown;
  bots?: unknown;
  issues?: unknown;
};

const byKind = (pages: ByPage) => ({
  regular: pages.pullRequests,
  release: pages.releases,
  dependency: pages.bots,
});

export function countFields<T extends ByPage>(navCounts: T) {
  return {
    navCounts,
    countsByKind: { ...byKind(navCounts), issues: navCounts.issues },
  };
}

export function draftFields<T extends ByPage>(hiddenDraftsByPage: T) {
  return {
    hiddenDraftsByPage,
    hiddenDraftsByKind: byKind(hiddenDraftsByPage),
  };
}

export function branchFields<T>(rows: T) {
  return { mainBranchPage: rows, mainBranches: rows };
}
