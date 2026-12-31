import type { Schema } from '#lib/data/api.js';
import type { Fetcher } from '#lib/milestone-issues.js';

// The reads behind the Backlog, Time to close and Time to merge cards:
// `GET /api/v1/issues/closed/compact` and the pull requests' twin. Neither
// reads a forge, so asking again is cheap (#7420, #8504). The compact form is a
// quarter of the full one or less, and leaves out titles and numbers unless
// asked (#8702).

type Compact =
  Schema<'ClosedIssuesCompact'> | Schema<'ClosedPullRequestsCompact'>;

// A closed one as the cards and the filters read it. A close is the last
// update it has. Without titles, the title is empty and there's no number.
export type ClosedRow = {
  forge: Schema<'ClosedRepo'>['forge'];
  repo: string;
  number?: number;
  title: string;
  author: string;
  authorAvatarUrl: string;
  labels: Schema<'Label'>[];
  // Milliseconds, not date text: thousands of rows are read on each letter
  // typed, so none is turned into text to be parsed again (#8710).
  createdAt: number;
  closedAt: number;
  updatedAt: number;
  closeReason?: Schema<'ClosedIssue'>['closeReason'];
  mergedAt?: number | null;
};

type ClosedReply = {
  windowDays: number;
  filling: boolean;
  items: ClosedRow[];
};

export type ClosedRead =
  | { kind: 'ready'; reply: ClosedReply; etag: string | null; titled: boolean }
  | { kind: 'unchanged' }
  | { kind: 'signed-out' }
  | { kind: 'error'; message: string };

export type ClosedOptions = {
  // Ask for the titles and numbers, for a title search.
  titles?: boolean;
  // The ETag of the reply already held: the same one isn't parsed again.
  held?: string | null;
};

const ms = (seconds: number) => seconds * 1000;

// One object for each row. Repositories, authors and labels are listed once in
// the reply, so the rows share their strings and label objects.
function rows(reply: Compact): ClosedRow[] {
  const { repos, authors, labels, items } = reply;
  return items.repo.map((r, i) => {
    const { forge, repo } = repos[r] as Schema<'ClosedRepo'>;
    const author = authors[items.author[i] as number] as Schema<'ClosedAuthor'>;
    const closedAt = ms(items.closedAt[i] as number);
    const row: ClosedRow = {
      forge,
      repo,
      title: items.title?.[i] ?? '',
      author: author.login,
      authorAvatarUrl: author.avatarUrl,
      labels: (items.labels[i] ?? []).map((l) => labels[l] as Schema<'Label'>),
      createdAt: ms(items.createdAt[i] as number),
      closedAt,
      updatedAt: closedAt,
    };
    if (items.number) row.number = items.number[i];
    if ('closeReason' in items) row.closeReason = items.closeReason[i];
    if ('mergedAt' in items) {
      const merged = items.mergedAt[i];
      row.mergedAt = merged == null ? null : ms(merged);
    }
    return row;
  });
}

async function readClosed(
  doFetch: Fetcher,
  path: string,
  what: string,
  { titles = false, held }: ClosedOptions = {},
): Promise<ClosedRead> {
  try {
    const response = await doFetch(titles ? `${path}?titles=true` : path, {
      headers: { Accept: 'application/json' },
    });
    if (response.status === 401) return { kind: 'signed-out' };
    if (!response.ok)
      return {
        kind: 'error',
        message: `The server answered ${response.status}`,
      };
    const etag = response.headers.get('ETag');
    if (etag && etag === held) return { kind: 'unchanged' };
    const reply = (await response.json()) as Partial<Compact>;
    if (!Array.isArray(reply.items?.repo) || typeof reply.filling !== 'boolean')
      return { kind: 'error', message: `The reply was not ${what}` };
    const { windowDays, filling } = reply as Compact;
    return {
      kind: 'ready',
      etag,
      titled: titles,
      reply: { windowDays, filling, items: rows(reply as Compact) },
    };
  } catch (err) {
    return {
      kind: 'error',
      message: err instanceof Error ? err.message : 'The read failed',
    };
  }
}

export const readClosedIssues = (doFetch: Fetcher, options?: ClosedOptions) =>
  readClosed(
    doFetch,
    '/api/v1/issues/closed/compact',
    'closed issues',
    options,
  );

export const readClosedPullRequests = (
  doFetch: Fetcher,
  options?: ClosedOptions,
) =>
  readClosed(
    doFetch,
    '/api/v1/pull-requests/closed/compact',
    'closed pull requests',
    options,
  );
