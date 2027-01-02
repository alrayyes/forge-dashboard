// What Close is on a row and in the dialog's footer (#5182): a button, a
// locked one and why, the confirm step, or nothing.
import { findAction, primaryAction } from '#lib/data/allowed-actions.js';
import type { LockInfo } from '#lib/data/lock-info.js';
import type { CloseOffer } from '#lib/data/offers.js';
import { domSafeId, prKey } from '#lib/data/pull-key.js';
import type { ActionState, PullRequestItem } from '#lib/data/wire.js';
import { buttonEl, el, markPending } from '#lib/ui/dom.js';
import { lockOf, readOnlyBecauseRateLimited, retryFor } from './row-state.js';

export function createCloseOffer(page: {
  /** The state of each pull request's Close, by its key. */
  states: Record<string, ActionState>;
  /** The prefix of the ids being built: the dialog's, or none for a row. */
  scope: () => string;
  proactiveLock: (item: PullRequestItem) => LockInfo | null;
  retryLockedAction: () => void;
  /** Arms the confirm step and draws it. */
  arm: (item: PullRequestItem) => void;
  /** Wraps an armed confirm button with its Cancel and countdown. */
  confirmGroup: (
    item: PullRequestItem,
    wrap: HTMLElement,
    confirmButton: HTMLButtonElement,
    run: () => void,
  ) => void;
  /** Builds the dialog footer's button from an offer. */
  button: (offer: CloseOffer) => HTMLElement;
  close: (item: PullRequestItem, confirmButton?: HTMLButtonElement) => void;
}) {
  // The confirm step, or the request it sent, is on the board.
  function stepShown(item: PullRequestItem): boolean {
    const phase = page.states[prKey(item)]?.phase;
    return phase === 'confirming' || phase === 'closing';
  }

  function lockedClose(lock: LockInfo): CloseOffer {
    return {
      kind: 'locked',
      reason: lock.reason,
      retry: retryFor(lock.code, () => page.retryLockedAction()),
    };
  }

  // Offered for every open pull request, gated only on the forge itself being
  // reachable/within budget — unlike Merge, Close needs no particular
  // mergeability or CI state to make sense. It lives in the details pop-up's
  // footer, and on the row only when the server marks it primary (an empty
  // pull request). Null while its confirm step is shown.
  function offer(item: PullRequestItem): CloseOffer | null {
    if (!findAction(item, 'close')) return null;
    const key = prKey(item);
    const scope = page.scope();
    const entry = page.states[key] || { phase: 'idle' };

    if (entry.phase === 'locked') return lockedClose(lockOf(entry));

    if (entry.phase === 'idle') {
      const lock = page.proactiveLock(item);
      if (readOnlyBecauseRateLimited(lock)) return null;
      if (lock) return lockedClose(lock);
    }
    if (stepShown(item)) return null;

    const confirmId = `${scope}close-confirm-${domSafeId(key)}`;
    return {
      kind: 'open',
      id: `${scope}close-arm-${domSafeId(key)}`,
      press: () => {
        // The dialog closes at once: its pill's menu asks, and Undo follows
        // (#7278). A row keeps the confirm step.
        if (scope) return page.close(item);
        page.arm(item);
        document.getElementById(confirmId)?.focus();
      },
    };
  }

  // The row's Close: the one the server marks primary.
  function rowOffer(item: PullRequestItem): CloseOffer | null {
    return primaryAction(item)?.action === 'close' ? offer(item) : null;
  }

  // The pop-up's button, which draws the row's own from the same offer, and
  // the confirm step on a row or in the pop-up.
  function cell(item: PullRequestItem): HTMLElement | null {
    if (!findAction(item, 'close')) return null;
    const key = prKey(item);
    const entry = page.states[key] || { phase: 'idle' };

    if (stepShown(item)) {
      const confirming = entry.phase === 'confirming';
      const wrap = el('span', 'row-action-group close-group');
      const confirmButton = buttonEl(
        'row-action confirm',
        confirming ? 'Confirm close pull request?' : 'Closing…',
      );
      confirmButton.id = `${page.scope()}close-confirm-${domSafeId(key)}`;
      markPending(confirmButton, !confirming);
      if (confirming) {
        page.confirmGroup(item, wrap, confirmButton, () =>
          page.close(item, confirmButton),
        );
      } else {
        wrap.appendChild(confirmButton);
      }
      return wrap;
    }

    const made = offer(item);
    if (!made) return null;
    // The footer prints a locked Close's reason, which a hover bubble at its
    // edge would clip. The row draws the button from the same offer.
    return page.button(
      made.kind === 'locked' && made.note === undefined
        ? { ...made, note: '' }
        : made,
    );
  }

  return { offer, rowOffer, cell, stepShown };
}
