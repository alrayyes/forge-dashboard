// The one read of GET /api/v1/offline-runners. The list is never in the snapshot or
// the stream: a `needsYou` event only says to ask again.

import type { Schema } from '#lib/data/api.js';

export type OfflineRunner = Schema<'OfflineRunner'>;

type Fetch = (url: string, init?: RequestInit) => Promise<Response>;

// Returns a read that hands the list to onRead. A read that fails leaves what
// was shown, and a reply overtaken by a later one is dropped.
export function createOfflineRunners(
  onRead: (runners: OfflineRunner[]) => void,
  get: Fetch = (url, init) => fetch(url, init),
): () => Promise<void> {
  let asked = 0;
  let shown = 0;
  return async () => {
    const mine = ++asked;
    try {
      const res = await get('/api/v1/offline-runners', {
        headers: { Accept: 'application/json' },
      });
      if (!res.ok) return;
      const { runners } = (await res.json()) as Schema<'OfflineRunners'>;
      if (mine < shown || !Array.isArray(runners)) return;
      shown = mine;
      onRead(runners);
    } catch {
      // The page's own read says when the server can't be reached.
    }
  };
}
