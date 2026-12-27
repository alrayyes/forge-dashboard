// The one read of GET /api/v1/expiring-access-tokens, and how long a token has
// left. The server keeps what it read for hours, so a renewal takes a while to
// show.

import type { Schema } from '#lib/data/api.js';

export type ExpiringAccessToken = Schema<'ExpiringAccessToken'>;

type Fetch = (url: string, init?: RequestInit) => Promise<Response>;

const DAY = 86_400_000;

// Returns a read that hands the list to onRead. A read that fails leaves what
// was shown, and a reply overtaken by a later one is dropped.
export function createAccessTokens(
  onRead: (tokens: ExpiringAccessToken[]) => void,
  get: Fetch = (url, init) => fetch(url, init),
): () => Promise<void> {
  let asked = 0;
  let shown = 0;
  return async () => {
    const mine = ++asked;
    try {
      const res = await get('/api/v1/expiring-access-tokens', {
        headers: { Accept: 'application/json' },
      });
      if (!res.ok) return;
      const { tokens } = (await res.json()) as Schema<'ExpiringAccessTokens'>;
      if (mine < shown || !Array.isArray(tokens)) return;
      shown = mine;
      onRead(tokens);
    } catch {
      // The page's own read says when the server can't be reached.
    }
  };
}

// What a line says of the token, from now: a list read hours ago may name one
// that has run out since.
export function expiryWords(
  token: Pick<ExpiringAccessToken, 'expiresAt' | 'expired'>,
  now: number,
): string {
  const left = Date.parse(token.expiresAt) - now;
  if (token.expired || left <= 0) return 'has expired';
  return left <= DAY
    ? 'expires within a day'
    : `expires in ${Math.ceil(left / DAY)} days`;
}
