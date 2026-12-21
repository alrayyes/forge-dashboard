// The one read of GET /api/v1/secret-alerts. The list is never in the
// snapshot or the stream: a `needsYou` event only says to ask again.

import type { Schema } from '#lib/data/api.js';

export type SecretAlert = Schema<'SecretAlert'>;

// What a leaked secret's validity means for the person reading it.
export const SECRET_WORKS = {
  active: 'It still works.',
  inactive: 'It no longer works.',
  unknown: "We couldn't check if it still works.",
} as const;

type Fetch = (url: string, init?: RequestInit) => Promise<Response>;

// Returns a read that hands the list to onRead. A read that fails leaves what
// was shown, and a reply overtaken by a later one is dropped.
export function createSecretAlerts(
  onRead: (alerts: SecretAlert[]) => void,
  get: Fetch = (url, init) => fetch(url, init),
): () => Promise<void> {
  let asked = 0;
  let shown = 0;
  return async () => {
    const mine = ++asked;
    try {
      const res = await get('/api/v1/secret-alerts', {
        headers: { Accept: 'application/json' },
      });
      if (!res.ok) return;
      const { alerts } = (await res.json()) as Schema<'SecretAlerts'>;
      if (mine < shown || !Array.isArray(alerts)) return;
      shown = mine;
      onRead(alerts);
    } catch {
      // The page's own read says when the server can't be reached.
    }
  };
}

// The open alerts of one repository.
export function secretsOf(
  alerts: readonly SecretAlert[],
  forge: string,
  fullName: string,
): SecretAlert[] {
  return alerts.filter((a) => a.forge === forge && a.fullName === fullName);
}

// The row's one pill: the secrets first, then whatever the advisories pill
// says, so a repository with both gets one pill, not two. The words carry the
// urgency, never only a colour.
export function secretPillText(count: number, advisories?: string): string {
  const own = `${count} leaked ${count === 1 ? 'secret' : 'secrets'}`;
  return advisories ? `${own}, ${advisories}` : own;
}
