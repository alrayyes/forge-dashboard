// The body a mocked GET /api/v1/dashboard (or POST /api/v1/dashboard/refresh)
// answers with, with the fields api/openapi.yaml makes required (Dashboard)
// filled in one place.
//
// A spec writes only what it is about and passes it through here, so a field
// the schema adds later is added to every spec by editing this file. What a
// spec states wins: it can send any field, including a wrong one, to see how
// the page copes.

type Row = { housekeeping?: boolean };

// `openIssueCount` is every issue except the housekeeping ones, which is what
// the server counts. An issue that states no `milestone` is in none.
export const dashboardBody = <T extends { issues?: unknown[] }>(over: T) => ({
  openIssueCount: ((over.issues ?? []) as Row[]).filter((i) => !i.housekeeping)
    .length,
  ...over,
  ...(over.issues && {
    issues: over.issues.map((i) => ({ milestone: null, ...(i as Row) })),
  }),
});
