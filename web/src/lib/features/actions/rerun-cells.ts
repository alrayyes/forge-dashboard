// The Rerun failed checks button of a pull request's footer, and the answer
// to whether a rerun the forge accepted is still held. The page owns the state
// map, the lock and the request; what this decides is which button a row
// gets, with which words, and when a hold has run out.
import { findAction } from '#lib/data/allowed-actions.js';
import type { LockInfo } from '#lib/data/lock-info.js';
import { domSafeId, prKey } from '#lib/data/pull-key.js';
import type { PullRequestItem } from '#lib/data/wire.js';
import { effectiveCiOf } from '#lib/live-folds.js';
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

function rerunLabel(
  phase: RerunStateEntry['phase'] | undefined,
  name: string,
): string {
  if (phase === 'requesting') return 'Queuing the rerun…';
  return phase === 'queued' ? 'Rerun queued' : name;
}

export function createRerunCells(page: RerunCellsPage) {
  // A rerun the forge accepted is held until CI moves on (the pull request
  // stops reading failed or changes) or the hold runs out. A pure read.
  function queued(item: PullRequestItem): boolean {
    const entry = page.state[prKey(item)];
    if (entry?.phase !== 'queued') return false;
    const live = page.live(item);
    return (
      live !== undefined &&
      effectiveCiOf(live).status === 'failure' &&
      live.updatedAt === entry.updatedAt &&
      Date.now() - entry.queuedAt <= page.holdMs
    );
  }

  // The button for a row that takes no click: its lock and the reason. Null
  // where the forge is read only, which draws nothing; undefined where the row
  // is open.
  function lockedCell(
    item: PullRequestItem,
    name: string,
  ): HTMLElement | null | undefined {
    const proactiveReason = page.proactiveLock(item);
    if (readOnlyBecauseRateLimited(proactiveReason)) return null;
    // A forge with no rerun route is the other lock.
    const lock = proactiveReason ?? page.blockedLock(item);
    return lock ? page.lockedButton(name, lock) : undefined;
  }

  function liveButton(item: PullRequestItem, name: string): HTMLElement {
    const phase = queued(item) ? 'queued' : page.state[prKey(item)]?.phase;
    const pending = phase === 'requesting' || phase === 'queued';
    const button = buttonEl('row-action', rerunLabel(phase, name));
    button.type = 'button';
    markPending(button, pending);
    button.addEventListener('click', () => {
      if (isPending(button)) return;
      page.send(item, true);
    });
    return button;
  }

  // Offered where the server lists rerun_checks and the pill says it failed.
  // The row says it shorter than the pop-up's footer does (#5886's table), and
  // its button has an id, so a draw that replaces it gives it the focus back.
  function cell(item: PullRequestItem, onRow = false): HTMLElement | null {
    const failed = effectiveCiOf(item).status === 'failure';
    if (!findAction(item, 'rerun_checks') || !failed) return null;
    const name = onRow ? 'Rerun failed' : 'Rerun failed checks';
    const locked = lockedCell(item, name);
    if (locked !== undefined) return locked;
    const button = liveButton(item, name);
    if (onRow) button.id = `row-rerun-${domSafeId(prKey(item))}`;
    return button;
  }

  return { queued, cell };
}
