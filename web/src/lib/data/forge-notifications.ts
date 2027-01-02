// The forge notifications that need the account. The list is never in the
// snapshot or the stream, so it is asked for again while the page is open.

import type { Schema } from '#lib/data/api.js';

export type ForgeNotification = Schema<'ForgeNotification'>;

type Fetch = (url: string, init?: RequestInit) => Promise<Response>;

// Returns a read that hands the list to onRead, and whether it could be read at
// all. A sign-in the forge rejected empties it; any other failure leaves what was shown, and a reply overtaken by
// a later one is dropped.
export function createForgeNotifications(
  onRead: (notifications: ForgeNotification[], readable: boolean) => void,
  get: Fetch = (url, init) => fetch(url, init),
): () => Promise<void> {
  let asked = 0;
  let shown = 0;
  const hand = (mine: number, list: ForgeNotification[], readable: boolean) => {
    if (mine < shown) return;
    shown = mine;
    onRead(list, readable);
  };
  return async () => {
    const mine = ++asked;
    try {
      const res = await get('/api/v1/forge-notifications', {
        headers: { Accept: 'application/json' },
      });
      if (res.status === 403) return hand(mine, [], false);
      if (!res.ok) return;
      const { forgejo, notifications } =
        (await res.json()) as Schema<'ForgeNotifications'>;
      if (Array.isArray(notifications))
        hand(mine, notifications, forgejo === 'on');
    } catch {
      // The page's own read says when the server can't be reached.
    }
  };
}
