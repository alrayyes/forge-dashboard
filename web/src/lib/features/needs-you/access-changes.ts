// The one read of GET /api/v1/access-changes. The list is never in the snapshot or the stream: a `needsYou` event only
// says to ask again.

import type { Schema } from '#lib/data/api.js';

export type AccessChange = Schema<'AccessChange'>;

type Fetch = (url: string, init?: RequestInit) => Promise<Response>;

// Returns a read that hands the list to onRead. A read that fails leaves what
// was shown, and a reply overtaken by a later one is dropped.
export function createAccessChanges(
  onRead: (changes: AccessChange[]) => void,
  get: Fetch = (url, init) => fetch(url, init),
): () => Promise<void> {
  let asked = 0;
  let shown = 0;
  return async () => {
    const mine = ++asked;
    try {
      const res = await get('/api/v1/access-changes', {
        headers: { Accept: 'application/json' },
      });
      if (!res.ok) return;
      const { changes } = (await res.json()) as Schema<'AccessChanges'>;
      if (mine < shown || !Array.isArray(changes)) return;
      shown = mine;
      // Hidden ones come too: the card lists them behind "N hidden".
      onRead(changes);
    } catch {
      // The page's own read says when the server can't be reached.
    }
  };
}
