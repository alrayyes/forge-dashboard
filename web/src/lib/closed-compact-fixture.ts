// What `GET .../closed/compact` answers for a list of full closed items, so a
// test can say what closed in the shape a person reads (#8702).

const PATH = /\/api\/v1\/(issues|pull-requests)\/closed\/compact(\?|$)/;

// Which closed list a request asks for, if it asks for one.
export const closedKindOf = (input: RequestInfo | URL) =>
  PATH.exec(String(input))?.[1] as 'issues' | 'pull-requests' | undefined;

type Item = Record<string, unknown>;

const seconds = (at: unknown) =>
  typeof at === 'string' ? Math.floor(Date.parse(at) / 1000) : null;

// The index of value in list, adding it when new.
function indexIn(list: object[], value: object) {
  const key = JSON.stringify(value);
  const at = list.findIndex((held) => JSON.stringify(held) === key);
  return at >= 0 ? at : list.push(value) - 1;
}

export function compactBody(
  input: RequestInfo | URL,
  items: object[],
  filling = false,
) {
  const rows = items as Item[];
  const repos: object[] = [];
  const authors: object[] = [];
  const labels: object[] = [];
  const columns: Record<string, unknown[]> = {
    repo: rows.map(({ forge, repo }) => indexIn(repos, { forge, repo })),
    author: rows.map((r) =>
      indexIn(authors, {
        forge: r.forge,
        login: r.author ?? '',
        avatarUrl: r.authorAvatarUrl ?? '',
      }),
    ),
    labels: rows.map((r) =>
      ((r.labels ?? []) as object[]).map((l) => indexIn(labels, l)),
    ),
    createdAt: rows.map((r) => seconds(r.createdAt)),
    closedAt: rows.map((r) => seconds(r.closedAt)),
  };
  if (closedKindOf(input) === 'pull-requests')
    columns.mergedAt = rows.map((r) => seconds(r.mergedAt));
  else columns.closeReason = rows.map((r) => r.closeReason ?? 'unknown');
  if (String(input).includes('titles=true')) {
    columns.number = rows.map((r) => r.number);
    columns.title = rows.map((r) => r.title);
  }
  return { windowDays: 90, filling, repos, authors, labels, items: columns };
}

export const compactClosed = (
  input: RequestInfo | URL,
  items: object[],
  filling = false,
) => Response.json(compactBody(input, items, filling));
