// The Rerun failed checks button of a pull request's footer, and the answer
// to whether a rerun the forge accepted is still held. The page owns the state
// map, the lock and the request; what this decides is which button a row
// gets, with which words, and when a hold has run out.
import { findAction } from '#lib/allowed-actions.js';
import { prKey } from '#lib/data/pull-key.js';
import type { PullRequestItem } from '#lib/data/wire.js';
import type { LockInfo } from '#lib/lock-info.js';
import { buttonEl, isPending, markPending } from '#lib/ui/dom.js';
import { readOnlyBecauseRateLimited } from './row-state.js';

// The page's rerun state, as far as this reads it.
export type RerunStateEntry =
  | { phase: 'requesting' }
  | { phase: 'queued'; queuedAt: number; updatedAt: string }
  | { phase: 'failed' };

export type RerunCellsPage = {
  state: Record<string, RerunStateEntry>;
  /** How long an accepted rerun is held, in milliseconds. */
  holdMs: number;
  /** The pull request as the last snapshot shows it. */
  live: (item: PullRequestItem) => PullRequestItem | undefined;
  /** Why the row's actions are locked now, null for open. */
  proactiveLock: (item: PullRequestItem) => LockInfo | null;
  /** The forge has no rerun route: the lock that says so, else null. */
  blockedLock: (item: PullRequestItem) => LockInfo | null;
  /** The button that shows a lock and its reason. */
  lockedButton: (label: string, lock: string | LockInfo) => HTMLElement;
  send: (item: PullRequestItem, fromRow: boolean) => void;
};

export function createRerunCells(page: RerunCellsPage) {
  // A rerun the forge accepted is held until CI moves on (the pull request
  // stops reading failed or changes) or the hold runs out. A pure read.
  function queued(item: PullRequestItem): boolean {
    const entry = page.state[prKey(item)];
    if (entry?.phase !== 'queued') return false;
    const live = page.live(item);
    return (
      live !== undefined &&
      live.ci === 'failure' &&
      live.updatedAt === entry.updatedAt &&
      Date.now() - entry.queuedAt <= page.holdMs
    );
  }

  // Offered where the server lists rerun_checks and something failed.
  function cell(item: PullRequestItem): HTMLElement | null {
    if (!findAction(item, 'rerun_checks') || item.ci !== 'failure') return null;
    const proactiveReason = page.proactiveLock(item);
    if (readOnlyBecauseRateLimited(proactiveReason)) return null;
    if (proactiveReason)
      return page.lockedButton('Rerun failed checks', proactiveReason);
    // A forge with no rerun route: no click, only the reason.
    const noRoute = page.blockedLock(item);
    if (noRoute) return page.lockedButton('Rerun failed checks', noRoute);
    const phase = queued(item) ? 'queued' : page.state[prKey(item)]?.phase;
    const button = buttonEl(
      'row-action',
      phase === 'requesting'
        ? 'Queuing the rerun…'
        : phase === 'queued'
          ? 'Rerun queued'
          : 'Rerun failed checks',
    );
    button.type = 'button';
    markPending(button, phase === 'requesting' || phase === 'queued');
    button.addEventListener('click', () => {
      if (isPending(button)) return;
      page.send(item, true);
    });
    return button;
  }

  return { queued, cell };
}
