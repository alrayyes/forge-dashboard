// The wait chip for an action queued for the rate-limit reset, with Cancel
// inside it, and the Cancel button itself. The page owns the cancel request
// (its toast and refresh) and hands in the cancel state; what this decides is
// the chip, the button's words and pending state, and that a click on a
// pending button sends nothing.
import { findAction } from '#lib/data/allowed-actions.js';
import type { PullRequestItem, QueuedActionItem } from '#lib/data/wire.js';
import { formatClock, formatTime } from '#lib/time.svelte.js';
import { buttonEl, el, isPending, markPending } from '#lib/ui/dom.js';
import { buildWaitChip, queuedChip } from '#lib/wait-chip.js';
import type { QueuedCancels } from './queued-cancel.js';

export type RowQueuedChipPage = {
  cancels: QueuedCancels;
  // Sends the cancel of a queued action.
  cancel: (queued: QueuedActionItem) => void;
  // What a queued action runs, as a verb ("update"), and the "resets in" words.
  verbs: Record<QueuedActionItem['action'], string>;
  resetsIn: (runAt: string) => string;
};

export function createRowQueuedChip(page: RowQueuedChipPage) {
  function cancelButton(
    item: PullRequestItem,
    queued: QueuedActionItem,
    text: string,
  ): HTMLButtonElement {
    const requesting = page.cancels.phase(queued.id) === 'requesting';
    const cancel = buttonEl('row-action', requesting ? 'Cancelling…' : text);
    cancel.type = 'button';
    markPending(cancel, requesting);
    cancel.dataset.focusSlot = 'queued-action';
    cancel.setAttribute(
      'aria-label',
      `${requesting ? 'Cancelling' : 'Cancel'} queued ${page.verbs[queued.action]} for ${item.repo}#${item.number}`,
    );
    cancel.addEventListener('click', () => {
      if (!isPending(cancel)) page.cancel(queued);
    });
    return cancel;
  }

  // Except on an armed pull request, whose one action is Cancel auto-merge.
  function waitChip(item: PullRequestItem): HTMLElement | null {
    const queued = page.cancels.live(item.queued);
    if (!queued) return null;
    const chip = queuedChip({
      time: formatClock(queued.runAt),
      at: formatTime(queued.runAt),
      verb: page.verbs[queued.action],
    });
    const cancel = findAction(item, 'cancel_auto_merge')
      ? undefined
      : cancelButton(item, queued, 'Cancel');
    cancel?.classList.add('wait-chip-action');
    const resets = el('span', 'queued-resets', page.resetsIn(queued.runAt));
    resets.setAttribute('aria-hidden', 'true');
    resets.dataset.runAt = queued.runAt;
    return buildWaitChip(chip, {
      source: 'queued',
      subject: `${item.repo}#${item.number}`,
      button: cancel,
      resets,
    });
  }

  return { waitChip, cancelButton };
}
