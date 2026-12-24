// The one read of GET /api/v1/access-changes, and the two writes that answer
// it. The list is never in the snapshot or the stream: a `needsYou` event only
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
      // A dismissed or hidden change is listed too, marked as hidden.
      onRead(changes.filter((c) => !c.hidden));
    } catch {
      // The page's own read says when the server can't be reached.
    }
  };
}

// Dismisses, or with undo brings back, one change. True when the server kept
// it, so the line can go back where it was when it didn't.
export async function answerAccessChange(
  id: string,
  action: 'dismiss' | 'restore',
  post: Fetch = (url, init) => fetch(url, init),
): Promise<boolean> {
  try {
    const res = await post(
      `/api/v1/access-changes/${encodeURIComponent(id)}/${action}`,
      { method: 'POST' },
    );
    return res.ok;
  } catch {
    return false;
  }
}
