// The reads and the one write of the failing push mirrors. The list is never
// in the snapshot or the stream: a `needsYou` event only says to ask again.

import type { Schema } from '#lib/data/api.js';

export type PushMirror = Schema<'PushMirror'>;
export type PushMirrorSyncResult =
  Schema<'PushMirrorSync'> | { result: 'failed' };

type Fetch = (url: string, init?: RequestInit) => Promise<Response>;

// Returns a read that hands the list to onRead. A read that fails leaves what
// was shown, and a reply overtaken by a later one is dropped.
export function createPushMirrors(
  onRead: (mirrors: PushMirror[]) => void,
  get: Fetch = (url, init) => fetch(url, init),
): () => Promise<void> {
  let asked = 0;
  let shown = 0;
  return async () => {
    const mine = ++asked;
    try {
      const res = await get('/api/v1/push-mirrors', {
        headers: { Accept: 'application/json' },
      });
      if (!res.ok) return;
      const { mirrors } = (await res.json()) as Schema<'PushMirrors'>;
      if (mine < shown || !Array.isArray(mirrors)) return;
      shown = mine;
      onRead(mirrors);
    } catch {
      // The page's own read says when the server can't be reached.
    }
  };
}

// Asks for every push mirror of the repository to sync, and resolves with how
// it came out. A request that fails, or a refusal that isn't about the token,
// is "failed": the line says it couldn't ask.
export async function syncPushMirrors(
  forge: PushMirror['forge'],
  fullName: string,
  post: Fetch = (url, init) => fetch(url, init),
): Promise<PushMirrorSyncResult> {
  try {
    const res = await post('/api/v1/push-mirrors/sync', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({ forge, fullName }),
    });
    if (!res.ok) return { result: 'failed' };
    return (await res.json()) as Schema<'PushMirrorSync'>;
  } catch {
    return { result: 'failed' };
  }
}
