// What Merge is on a row and in the dialog's footer (#5182): a button, a
// locked one and why, the confirm step, a wait in words, or nothing. The page
// passes what only it can answer about the row.
import { settledBadge } from '#lib/action-error.js';
import { findAction } from '#lib/data/allowed-actions.js';
import {
  dropsBehindMerge,
  showsBehindStatus,
} from '#lib/data/behind-signals.js';
import { CONFIRM_TIMEOUT_MS } from '#lib/data/confirm-arm.js';
import { isEarlierData } from '#lib/data/earlier-data.js';
import type { LockInfo } from '#lib/data/lock-info.js';
import type { MergeOffer } from '#lib/data/offers.js';
import { domSafeId, prKey } from '#lib/data/pull-key.js';
import type { ActionState, PullRequestItem } from '#lib/data/wire.js';
import { joinNames, type MergeWait, mergeWaitChip } from '#lib/wait-chip.js';
import { dropsFailingMerge } from './failing-merge.js';
import { lockOf, readOnlyBecauseRateLimited, retryFor } from './row-state.js';

export type MergeOfferPage = {
  /** The state of each pull request's Merge, by its key. */
  states: Record<string, ActionState>;
  /** The prefix of the ids being built: the dialog's, or none for a row. */
  scope: () => string;
  proactiveLock: (item: PullRequestItem) => LockInfo | null;
  retryLockedAction: () => void;
  updateRequested: (item: PullRequestItem) => boolean;
  ciStatus: (item: PullRequestItem) => Parameters<typeof dropsFailingMerge>[0];
  /** The live jobs run again, which the snapshot doesn't know yet (#8114). */
  liveRunHoldsMerge: (item: PullRequestItem) => boolean;
  stoppedReason: (item: PullRequestItem) => string | null;
  /** What the row's own chip is waiting on. */
  rowWait: (item: PullRequestItem) => unknown;
  mergeWait: (item: PullRequestItem) => MergeWait | null;
  armedLabel: (item: PullRequestItem) => string | undefined;
  ciWaitIsStale: (item: PullRequestItem) => boolean;
  waitsOnCi: (item: PullRequestItem) => boolean;
  armedSaysCiWait: (item: PullRequestItem) => boolean;
  waitChipTipId: (item: PullRequestItem) => string;
  unconfirmedConflict: (item: PullRequestItem) => boolean;
  conflictReasonId: (item: PullRequestItem) => string;
  earlierWhyId: (item: PullRequestItem) => string;
  statusAreaId: (item: PullRequestItem) => string;
  /** How long the confirm step has been armed. */
  elapsedMs: () => number;
  tooSoonClick: (armKey: string, event: MouseEvent) => boolean;
  disarm: (armKey: string) => void;
  cancel: (item: PullRequestItem, event: MouseEvent) => void;
  arm: (item: PullRequestItem) => void;
  merge: (item: PullRequestItem) => void;
};

// The forges' own words for each method.
const METHOD_ACTIONS: Record<
  NonNullable<PullRequestItem['mergeMethod']>,
  string
> = {
  merge: 'Create merge commit',
  squash: 'Squash and merge',
  rebase: 'Rebase and merge',
  'rebase-merge': 'Rebase, then merge commit',
  'fast-forward-only': 'Fast-forward merge',
};

/** What the confirm button says, by the repo's method; none where the server
 * doesn't say. */
export const mergeActionName = (item: PullRequestItem): string | undefined =>
  item.mergeMethod && METHOD_ACTIONS[item.mergeMethod];

export function createMergeOffer(page: MergeOfferPage) {
  const phaseOf = (item: PullRequestItem) =>
    page.states[prKey(item)]?.phase ?? 'idle';

  // The badge that replaces Merge on a pull request found already merged or
  // closed on the forge: say so, nothing to click.
  function cell(item: PullRequestItem): HTMLElement | null {
    const settled = page.states[prKey(item)]?.phase;
    return settled === 'merged' || settled === 'closed'
      ? settledBadge(settled)
      : null;
  }

  // The element on the row or in the dialog that already says why.
  function describedBy(item: PullRequestItem): string | undefined {
    const onRow = page.scope() === '';
    if (onRow && page.waitsOnCi(item) && page.armedSaysCiWait(item))
      return page.waitChipTipId(item);
    if (!item.status || !showsBehindStatus(item.status.code, onRow))
      return undefined;
    if (page.unconfirmedConflict(item) && item.status.code === 'conflict')
      return page.conflictReasonId(item);
    if (onRow && isEarlierData(item.status)) return page.earlierWhyId(item);
    return page.statusAreaId(item);
  }

  function waitOffer(
    item: PullRequestItem,
    wait: MergeWait,
  ): MergeOffer | null {
    const words = mergeWaitChip(wait).label;
    // The dialog's auto-merge block already says it, and once is enough
    // (#4663).
    if (page.scope() !== '' && page.armedLabel(item) === words) return null;
    return { kind: 'wait', words };
  }

  function reasonOffer(
    item: PullRequestItem,
    blocked: { message: string; next?: string },
  ): MergeOffer {
    // The status block on the row already says why, and describes the button;
    // without one (it is always sent for a blocked Merge) the reason is
    // printed beside it as before.
    if (page.ciWaitIsStale(item))
      // Only the dialog's footer gets here: the row draws the chip.
      return {
        kind: 'locked',
        reason: 'Updating from the latest CI results',
        // The forge can count a check the job list never shows, so the lock
        // can outlast a refresh (#4433): say where to look.
        note: item.pendingChecks?.length
          ? `The forge is waiting on ${joinNames(item.pendingChecks)}, which the pipeline doesn't list.`
          : "Still locked after a refresh? The forge counts a check the pipeline doesn't list. Open the pull request on the forge to see it.",
      };
    const described = describedBy(item);
    return {
      kind: 'locked',
      reason: blocked.message,
      note: described ? undefined : blocked.next,
      describedBy: described,
    };
  }

  function blockedOffer(
    item: PullRequestItem,
    blocked: { code: string; message: string; next?: string },
  ): MergeOffer | null {
    const onRow = page.scope() === '';
    // Failing CI with auto-merge stopped: the status block carries the
    // reason, so no button and no note (#4944).
    if (page.stoppedReason(item)) return null;
    // The CI pill or the waiting chip says it, once (#4663, #5886).
    if (page.rowWait(item)) return null;
    // A behind Merge whose Update branch is on its way clears by itself: the
    // Updating branch chip is the one sign, no locked button (#4532).
    if (dropsBehindMerge(blocked.code, page.updateRequested(item), onRow))
      return null;
    // An armed row's toggle already says it (#5886).
    if (onRow && item.autoMerge?.state === 'waiting' && page.mergeWait(item))
      return null;
    const wait = page.mergeWait(item);
    return wait ? waitOffer(item, wait) : reasonOffer(item, blocked);
  }

  function lockedOffer(lock: LockInfo): MergeOffer {
    return {
      kind: 'locked',
      reason: lock.reason,
      retry: retryFor(lock.code, () => page.retryLockedAction()),
    };
  }

  function confirmOffer(item: PullRequestItem, id: string): MergeOffer {
    const armKey = `merge:${prKey(item)}`;
    return {
      kind: 'confirm',
      id,
      number: item.number,
      action: mergeActionName(item),
      deletesBranch: item.mergeDeletesBranch === true,
      armKey,
      timeoutMs: CONFIRM_TIMEOUT_MS,
      elapsedMs: page.elapsedMs(),
      confirm: (event) => {
        if (page.tooSoonClick(armKey, event)) return false;
        page.disarm(armKey);
        page.merge(item);
        return true;
      },
      cancel: (event) => page.cancel(item, event),
    };
  }

  function stateOffer(item: PullRequestItem): MergeOffer | null {
    const key = prKey(item);
    const entry = page.states[key] || { phase: 'idle' };

    if (entry.phase === 'locked') return lockedOffer(lockOf(entry));

    // Only checked from idle — once a confirm/merge is already in flight, let
    // it finish and report its own real outcome rather than yanking the button
    // out from under a click that's already landed.
    if (entry.phase === 'idle') {
      const lock = page.proactiveLock(item);
      if (readOnlyBecauseRateLimited(lock)) return null;
      if (lock) return lockedOffer(lock);
    }

    const confirmId = `${page.scope()}merge-confirm-${domSafeId(key)}`;
    if (entry.phase === 'merging') return { kind: 'merging', id: confirmId };
    if (entry.phase === 'confirming') return confirmOffer(item, confirmId);

    return {
      kind: 'open',
      id: `${page.scope()}merge-arm-${domSafeId(key)}`,
      press: () => page.arm(item),
    };
  }

  // The pill can read a run the server's answer hasn't caught up with, so Merge
  // waits with it: the pill says so on a row, the footer in words.
  function unblockedOffer(
    item: PullRequestItem,
    idle: boolean,
  ): MergeOffer | null {
    if (idle && !page.proactiveLock(item) && page.liveRunHoldsMerge(item))
      return page.scope() === '' ? null : waitOffer(item, 'ci');
    return stateOffer(item);
  }

  // What Merge is on a pull request that is still open, said once for the row
  // and the pop-up's footer, which each draw it. Always offered while open
  // (#705): clickable when nothing holds it, else locked with a reason.
  function offer(item: PullRequestItem): MergeOffer | null {
    // The server decides whether Merge applies and, when it can't be taken
    // yet, why (#805): empty, conflicting, draft, waiting on CI, behind,
    // blocked by the forge. Merge stays on the row, locked with the reason in
    // plain sight; the next snapshot builds it again, so it unlocks by itself
    // (#705).
    const merge = findAction(item, 'merge');
    if (!merge) return null;
    const idle = phaseOf(item) === 'idle';
    // Read-only while the forge's budget is spent (#755), blocked or not: the
    // banner says why, so a greyed Merge adds nothing.
    if (idle && readOnlyBecauseRateLimited(page.proactiveLock(item)))
      return null;
    // Failing CI, armed or not, whatever else holds it back: no Merge on the
    // row, the phone card or the pop-up's footer. A Merge already confirming
    // or running stays. The pill's own reading of the jobs decides, so the
    // three surfaces agree with it (#4953, #4975).
    if (idle && dropsFailingMerge(page.ciStatus(item), merge.blocked?.code))
      return null;
    return merge.blocked
      ? blockedOffer(item, merge.blocked)
      : unblockedOffer(item, idle);
  }

  return { offer, cell };
}
