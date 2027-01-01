import type { Schema } from '../../data/api';
import { type ReleaseQuery, releasesPath } from '../../releases-view';

export type ReleasesRead =
  | { kind: 'ready'; reply: Schema<'Releases'> }
  | { kind: 'signed-out' }
  // Why, worded to follow "Could not load the releases: ".
  | { kind: 'error'; message: string };

type Fetcher = (url: string) => Promise<Response>;

/** Reads one page of published releases. Never throws: a failure is a result. */
export async function readReleases(
  query: ReleaseQuery,
  fetcher: Fetcher = (url) => fetch(url),
): Promise<ReleasesRead> {
  try {
    const res = await fetcher(releasesPath(query));
    if (res.status === 401) return { kind: 'signed-out' };
    if (!res.ok) {
      let message = `the server answered ${res.status}`;
      try {
        const body = (await res.json()) as Partial<Schema<'Error'>>;
        if (body.error) message = body.error;
      } catch {
        // No JSON body: the status is what there is to say.
      }
      return { kind: 'error', message };
    }
    return { kind: 'ready', reply: (await res.json()) as Schema<'Releases'> };
  } catch {
    return { kind: 'error', message: 'check the connection' };
  }
}
