import type { Schema } from '../../data/api';

type ServerEvent = Schema<'ServerEvent'>;
type ServerEventPage = Schema<'ServerEventPage'>;

export type AuditRead =
  | { kind: 'ready'; page: ServerEventPage }
  | { kind: 'signed-out' }
  | { kind: 'error'; message: string };

type Fetcher = (url: string) => Promise<Response>;

/** Reads one page of server events. Never throws: a failure is a result. */
export async function readAuditPage(
  query: URLSearchParams,
  fetcher: Fetcher = (url) => fetch(url),
): Promise<AuditRead> {
  try {
    const res = await fetcher(`/api/v1/server-events?${query}`);
    if (res.status === 401) return { kind: 'signed-out' };
    if (!res.ok) {
      let message = `The audit log could not be read (${res.status}).`;
      try {
        const body = (await res.json()) as Partial<Schema<'Error'>>;
        if (body.error) message = body.error;
      } catch {
        // Keep the status text.
      }
      return { kind: 'error', message };
    }
    return { kind: 'ready', page: (await res.json()) as ServerEventPage };
  } catch (err) {
    return {
      kind: 'error',
      message: err instanceof Error ? err.message : String(err),
    };
  }
}

/** Events already shown plus an older page, oldest first, each id once. */
export function mergeEvents<T extends Pick<ServerEvent, 'id'>>(
  shown: T[],
  older: T[],
): T[] {
  const seen = new Set(shown.map((e) => e.id));
  return [...older.filter((e) => !seen.has(e.id)), ...shown].sort(
    (a, b) => a.id - b.id,
  );
}
