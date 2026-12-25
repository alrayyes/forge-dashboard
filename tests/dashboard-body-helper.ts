// The body a mocked GET /api/v1/dashboard (or POST /api/v1/dashboard/refresh)
// answers with, with the fields api/openapi.yaml makes required (Dashboard)
// filled in one place.
//
// A spec writes only what it is about and passes it through here, so a field
// the schema adds later is added to every spec by editing this file. What a
// spec states wins: it can send any field, including a wrong one, to see how
// the page copes.

type Row = { housekeeping?: boolean };

// Every pull request and issue row says which releases shipped it: none unless
// a spec states it.
const withShipped = (rows: unknown[]) =>
  rows.map((r) => ({ shippedIn: [] as unknown[], ...(r as Row) }));

// `openIssueCount` is every issue except the housekeeping ones, which is what
// the server counts. An issue that states no `milestone` is in none. Both
// automation defaults are off, and a repo follows them, unless a spec states
// otherwise.
export const dashboardBody = <
  T extends {
    issues?: unknown[];
    pullRequests?: unknown[];
    repos?: unknown;
  },
>(
  over: T,
) => ({
  openIssueCount: ((over.issues ?? []) as Row[]).filter((i) => !i.housekeeping)
    .length,
  repoDefaults: { autoUpdateBranch: false, rebaseBots: false },
  pageAutoUpdate: { pullRequests: false, bots: false },
  ...over,
  ...(Array.isArray(over.repos) && {
    repos: over.repos.map((r) => ({
      autoUpdateBranchOwn: false,
      rebaseBotsOwn: false,
      ...(r as Row),
    })) as T['repos'],
  }),
  ...(over.issues && {
    issues: over.issues.map((i) => ({
      milestone: null,
      shippedIn: [] as unknown[],
      ...(i as Row),
    })),
  }),
  ...(over.pullRequests && {
    pullRequests: withShipped(over.pullRequests) as T['pullRequests'],
  }),
});
