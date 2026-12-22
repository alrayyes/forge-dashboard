// The one read of GET /api/v1/code-scanning-alerts. The list is never in the
// snapshot or the stream: a `needsYou` event only says to ask again.

import type { Schema } from '#lib/data/api.js';

export type CodeScanningAlert = Schema<'CodeScanningAlert'>;

// The open code scanning alerts of one repository.
export function codeAlertsOf(
  alerts: readonly CodeScanningAlert[],
  forge: string,
  fullName: string,
): CodeScanningAlert[] {
  return alerts.filter((a) => a.forge === forge && a.fullName === fullName);
}

type Fetch = (url: string, init?: RequestInit) => Promise<Response>;

// Returns a read that hands the list to onRead. A read that fails leaves what
// was shown, and a reply overtaken by a later one is dropped.
export function createCodeScanningAlerts(
  onRead: (alerts: CodeScanningAlert[]) => void,
  get: Fetch = (url, init) => fetch(url, init),
): () => Promise<void> {
  let asked = 0;
  let shown = 0;
  return async () => {
    const mine = ++asked;
    try {
      const res = await get('/api/v1/code-scanning-alerts', {
        headers: { Accept: 'application/json' },
      });
      if (!res.ok) return;
      const { alerts } = (await res.json()) as Schema<'CodeScanningAlerts'>;
      if (mine < shown || !Array.isArray(alerts)) return;
      shown = mine;
      onRead(alerts);
    } catch {
      // The page's own read says when the server can't be reached.
    }
  };
}
