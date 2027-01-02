// The row's auto-merge switch (#5182), off and on. The page passes the state
// maps and the two requests.
import { findAction } from '#lib/data/allowed-actions.js';
import { armedToggleTitle, ifMerging } from '#lib/data/auto-merge-adapter.js';
import type { LockInfo } from '#lib/data/lock-info.js';
import type { AutoMergeOffer, DialogAutoMergeOffer } from '#lib/data/offers.js';
import { prKey } from '#lib/data/pull-key.js';
import type { ActionState, PullRequestItem } from '#lib/data/wire.js';
import { lockOf, readOnlyBecauseRateLimited } from './row-state.js';

export function createAutoMergeOffers(page: {
  /** The state of each pull request's Enable, by its key. */
  enabling: Record<string, ActionState>;
  /** The state of each pull request's Cancel, by its key. */
  cancelling: Record<string, ActionState>;
  proactiveLock: (item: PullRequestItem) => LockInfo | null;
  /** It has been merged or closed. */
  isSettled: (item: PullRequestItem) => boolean;
  /** Who holds a merge this app runs, in words. */
  holderNote: (item: PullRequestItem) => string | undefined;
  enable: (item: PullRequestItem) => void;
  cancel: (item: PullRequestItem) => void;
}) {
  // The row's auto-merge switch while it is off. It draws a live button only:
  // a locked one keeps its reason on the dialog's switch.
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

  // The dialog's switch (#6183). Unlike the row's it stays where enabling is
  // locked, and prints why.
  function dialogOffer(
    item: PullRequestItem,
    merging: { phase: string } | undefined,
  ): DialogAutoMergeOffer | null {
    if (page.isSettled(item)) return null;
    const offer = switchOffer(item, merging);
    if (!offer || offer.note || item.autoMergeManager !== 'dashboard')
      return offer;
    return { ...offer, note: page.holderNote(item) };
  }

  function switchOffer(
    item: PullRequestItem,
    merging: { phase: string } | undefined,
  ): DialogAutoMergeOffer | null {
    const armed = cancelOffer(item);
    if (armed) return ifMerging(armed, merging);
    if (!findAction(item, 'auto_merge')) return null;
    const entry = page.enabling[prKey(item)] || { phase: 'idle' };
    let lock: LockInfo | null = null;
    if (entry.phase === 'locked') lock = lockOf(entry);
    else if (entry.phase === 'idle') {
      lock = page.proactiveLock(item);
      if (readOnlyBecauseRateLimited(lock)) return null;
    }
    if (!lock) return ifMerging(enableOffer(item), merging);
    return {
      on: false,
      busy: false,
      unavailable: lock.reason,
      note: lock.reason,
      press: () => {},
    };
  }

  return { enableOffer, cancelOffer, cancelOpen, dialogOffer };
}
