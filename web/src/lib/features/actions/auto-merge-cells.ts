// The Enable and Cancel auto-merge buttons of a pull request's footer. The
// page owns the state maps, the locks and the requests; what this decides is
// which button a row gets, with which words, and what a press asks for.
import { findAction } from '#lib/allowed-actions.js';
import { forgeHoldsArmed as forgeHolds } from '#lib/auto-merge-adapter.js';
import { prKey } from '#lib/data/pull-key.js';
import type { ActionState, PullRequestItem } from '#lib/data/wire.js';
import { scheduledOnCopy } from '#lib/forge-copy.js';
import type { LockInfo } from '#lib/lock-info.js';
import { buttonEl, isPending, markPending } from '#lib/ui/dom.js';
import {
  cancelAutoMergeLabel,
  lockOf,
  readOnlyBecauseRateLimited,
} from './row-state.js';

export type AutoMergeCellsPage = {
  enabling: Record<string, ActionState>;
  cancelling: Record<string, ActionState>;
  /** Why the row's GraphQL-budget actions are locked now, null for open. */
  proactiveLock: (item: PullRequestItem) => LockInfo | null;
  /** The button that shows a lock and its reason. */
  lockedButton: (label: string, lock: string | LockInfo) => HTMLElement;
  /** The row has a live Cancel auto-merge. */
  cancelOpen: (item: PullRequestItem) => boolean;
  enable: (item: PullRequestItem, button: HTMLButtonElement) => void;
  cancel: (item: PullRequestItem) => void;
};

export function createAutoMergeCells(page: AutoMergeCellsPage) {
  // GitHub only; already-enabled (the armed chip already shows it) and a
  // genuine conflict both hide the action rather than lock it. "Blocked"
  // (most often pending checks) stays available, since arming ahead of CI is
  // the point of the feature. An empty item is excluded as Merge excludes it.
  function enableCell(item: PullRequestItem): HTMLElement | null {
    if (!findAction(item, 'auto_merge')) return null;

    const entry = page.enabling[prKey(item)] || { phase: 'idle' };

    if (entry.phase === 'locked')
      return page.lockedButton('Enable auto-merge', lockOf(entry));

    if (entry.phase === 'idle') {
      const proactiveReason = page.proactiveLock(item);
      if (readOnlyBecauseRateLimited(proactiveReason)) return null;
      if (proactiveReason)
        return page.lockedButton('Enable auto-merge', proactiveReason);
    }

    const enabling = entry.phase === 'enabling';
    const button = buttonEl(
      'row-action',
      enabling ? 'Enabling…' : 'Enable auto-merge',
    );
    button.type = 'button';
    markPending(button, enabling);
    button.addEventListener('click', () => {
      if (isPending(button)) return;
      page.enable(item, button);
    });
    return button;
  }

  function cancelCell(item: PullRequestItem): HTMLElement | null {
    if (!page.cancelOpen(item)) return null;

    const requesting = page.cancelling[prKey(item)]?.phase === 'requesting';
    const button = buttonEl(
      'row-action',
      requesting ? 'Cancelling…' : 'Cancel auto-merge',
    );
    button.setAttribute('aria-label', cancelAutoMergeLabel(item, requesting));
    if (forgeHolds(item))
      button.title = scheduledOnCopy(item.forge).cancelTitle;
    button.type = 'button';
    markPending(button, requesting);
    // The slot is how a redraw finds the relabelled button.
    button.dataset.focusSlot = 'cancel-auto-merge';
    button.addEventListener('click', () => {
      if (isPending(button)) return;
      page.cancel(item);
    });
    return button;
  }

  return { enableCell, cancelCell };
}
