import type { Schema } from './data/api.js';
import type { Fetcher } from './milestone-issues.js';

// The one read behind the Time to close card: `GET /api/v1/issues/closed`,
// which never reads a forge, so asking again is cheap (#7420).

type ClosedIssues = Schema<'ClosedIssues'>;

export type ClosedIssuesRead =
  | { kind: 'ready'; reply: ClosedIssues }
  | { kind: 'signed-out' }
  | { kind: 'error'; message: string };

export async function readClosedIssues(
  doFetch: Fetcher,
): Promise<ClosedIssuesRead> {
  try {
    const response = await doFetch('/api/v1/issues/closed', {
      headers: { Accept: 'application/json' },
    });
    if (response.status === 401) return { kind: 'signed-out' };
    if (!response.ok)
      return {
        kind: 'error',
        message: `The server answered ${response.status}`,
      };
    const reply = (await response.json()) as Partial<ClosedIssues>;
    if (!Array.isArray(reply.items) || typeof reply.filling !== 'boolean')
      return { kind: 'error', message: 'The reply was not closed issues' };
    return { kind: 'ready', reply: reply as ClosedIssues };
  } catch (err) {
    return {
      kind: 'error',
      message: err instanceof Error ? err.message : 'The read failed',
    };
  }
}
