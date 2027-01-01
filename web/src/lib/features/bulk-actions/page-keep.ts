// The pages' "keep updating" setting (#8611): which one a button speaks for,
// and saving it.

import type { Schema } from '../../data/api.js';
import { goToSignIn } from '../../data/sign-in.js';
import type { StreamSnapshot } from '../../data/subject-events.js';
import type { BulkPage, BulkRow, KeepKind } from './bulk-actions.js';

const PAGES = { update: 'pullRequests', rebase: 'bots' } as const;

export type PageKeepSources = {
  // Read when used: what the page reads from the store is live.
  dashboard: {
    readonly pageAutoUpdate?: Schema<'PageAutoUpdate'>;
    readonly pulls: readonly unknown[];
  };
  feed: () => {
    amend: (change: (snapshot: StreamSnapshot) => StreamSnapshot) => void;
    // The first argument is what to read around, never given here.
    refreshQuietly: (around?: undefined, userAsked?: boolean) => unknown;
  };
};

export function createPageKeep(
  sources: PageKeepSources,
): BulkPage<BulkRow>['keep'] {
  const on = (kind: KeepKind) =>
    sources.dashboard.pageAutoUpdate?.[PAGES[kind]] === true;

  // True where the server took it, and what turning the Bots page on found.
  async function save(kind: KeepKind, enabled: boolean) {
    const page = PAGES[kind];
    const res = await fetch('/api/v1/pull-requests/auto-update/pages', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        page,
        enabled,
      } satisfies Schema<'PageAutoUpdateRequest'>),
    }).catch(() => undefined);
    if (res?.status === 401) goToSignIn();
    if (!res?.ok) return false;
    const outcome =
      res.status === 200
        ? ((await res.json()) as Schema<'PageAutoUpdateOutcome'>)
        : undefined;
    // Drawn at once; the read that follows brings what the rows now say.
    sources.feed().amend((snapshot) => ({
      ...snapshot,
      pageAutoUpdate: {
        pullRequests: false,
        bots: false,
        ...(snapshot.pageAutoUpdate as Schema<'PageAutoUpdate'> | undefined),
        [page]: enabled,
      },
    }));
    void sources.feed().refreshQuietly(undefined, false);
    return outcome ?? true;
  }

  return { on, listed: () => sources.dashboard.pulls.length, save };
}
