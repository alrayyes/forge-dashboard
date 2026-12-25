import type { Retyped, Schema } from './data/api.js';
import type { Fetcher } from './milestone-issues.js';

// The reads behind the Backlog, Time to close and Time to merge cards:
// `GET /api/v1/issues/closed` and `GET /api/v1/pull-requests/closed`. Neither
// reads a forge, so asking again is cheap (#7420, #8504).

type ReplyFields<Item> = {
  windowDays: number;
  filling: boolean;
  items: Item[];
};
type ClosedReply<Item> = Retyped<'ClosedIssues', ReplyFields<Item>> &
  Retyped<'ClosedPullRequests', ReplyFields<Item>>;

export type ClosedRead<Item> =
  | { kind: 'ready'; reply: ClosedReply<Item> }
  | { kind: 'signed-out' }
  | { kind: 'error'; message: string };

async function readClosed<Item>(
  doFetch: Fetcher,
  path: string,
  what: string,
): Promise<ClosedRead<Item>> {
  try {
    const response = await doFetch(path, {
      headers: { Accept: 'application/json' },
    });
    if (response.status === 401) return { kind: 'signed-out' };
    if (!response.ok)
      return {
        kind: 'error',
        message: `The server answered ${response.status}`,
      };
    const reply = (await response.json()) as Partial<ClosedReply<Item>>;
    if (!Array.isArray(reply.items) || typeof reply.filling !== 'boolean')
      return { kind: 'error', message: `The reply was not ${what}` };
    return { kind: 'ready', reply: reply as ClosedReply<Item> };
  } catch (err) {
    return {
      kind: 'error',
      message: err instanceof Error ? err.message : 'The read failed',
    };
  }
}

export const readClosedIssues = (doFetch: Fetcher) =>
  readClosed<Schema<'ClosedIssue'>>(
    doFetch,
    '/api/v1/issues/closed',
    'closed issues',
  );

export const readClosedPullRequests = (doFetch: Fetcher) =>
  readClosed<Schema<'ClosedPullRequest'>>(
    doFetch,
    '/api/v1/pull-requests/closed',
    'closed pull requests',
  );
