// The row's auto-merge switch (#5182), off and on. The page passes the state
// maps and the two requests.
import { findAction } from '#lib/allowed-actions.js';
import { armedToggleTitle } from '#lib/auto-merge-adapter.js';
import { prKey } from '#lib/data/pull-key.js';
import type { ActionState, PullRequestItem } from '#lib/data/wire.js';
import type { LockInfo } from '#lib/lock-info.js';
import type { AutoMergeOffer } from '#lib/offers.js';
import { readOnlyBecauseRateLimited } from './row-state.js';

export function createAutoMergeOffers(page: {
  /** The state of each pull request's Enable, by its key. */
  enabling: Record<string, ActionState>;
  /** The state of each pull request's Cancel, by its key. */
  cancelling: Record<string, ActionState>;
  proactiveLock: (item: PullRequestItem) => LockInfo | null;
  enable: (item: PullRequestItem) => void;
  cancel: (item: PullRequestItem) => void;
}) {
  // The row's auto-merge switch while it is off. It draws a live button only:
  // a locked one keeps its reason in the dialog's footer.
  function enableOffer(item: PullRequestItem): AutoMergeOffer | null {
    if (!findAction(item, 'auto_merge')) return null;
    const entry = page.enabling[prKey(item)] || { phase: 'idle' };
    if (entry.phase === 'locked') return null;
    if (entry.phase === 'idle' && page.proactiveLock(item)) return null;
    const busy = entry.phase === 'enabling';
    return {
      // Busy, the knob is already where the request takes it.
      on: busy,
      busy,
      press: () => page.enable(item),
    };
  }

  const cancelOpen = (item: PullRequestItem) =>
    !!findAction(item, 'cancel_auto_merge') &&
    !readOnlyBecauseRateLimited(page.proactiveLock(item));

  // The row's auto-merge switch while it is on (#4971). `words` is the wait of
  // a row with no chip. While the cancel runs it is busy, not replaced.
  function cancelOffer(
    item: PullRequestItem,
    words?: string,
    describedby?: string,
  ): AutoMergeOffer | null {
    if (!cancelOpen(item)) return null;
    const busy = page.cancelling[prKey(item)]?.phase === 'requesting';
    return {
      on: !busy,
      busy,
      title: armedToggleTitle(item, words),
      describedby,
      press: () => page.cancel(item),
    };
  }

  return { enableOffer, cancelOffer, cancelOpen };
}
