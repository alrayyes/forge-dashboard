// The server writes `rate_limited` onto a row's actions when it builds a
// snapshot, and that outlives the reset until the next one. The page knows the
// reset time, so it takes the block off itself (#6348).

import type { AllowedAction } from './allowed-actions';
import { type ForgeHealthEntry, forgeLockReason } from './forge-lock';

// Changes the rows in place: whatever holds one sees it too.
export function liftRateLimitBlocks(
  rows: readonly { forge: string; allowedActions?: AllowedAction[] }[],
  forges: readonly ForgeHealthEntry[],
  now: number = Date.now(),
): void {
  for (const row of rows) {
    for (const entry of row.allowedActions ?? []) {
      if (entry.blocked?.code !== 'rate_limited') continue;
      // Arming and disarming auto-merge spend GraphQL's budget, the rest REST's.
      const budget = entry.action.endsWith('auto_merge') ? 'graphql' : 'rest';
      if (!forgeLockReason(forges, row.forge, { budget, now }))
        delete entry.blocked;
    }
  }
}
