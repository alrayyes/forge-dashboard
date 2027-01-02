// A pull request's Renovate rebase and its cancel (#5182): what the row and
// the dialog draw of them, and the requests a press sends.
import {
  type ActionRequestError,
  readActionFailure,
} from '#lib/action-error.js';
import { findAction } from '#lib/data/allowed-actions.js';
import type { Loose } from '#lib/data/api.js';
import type { LockInfo } from '#lib/data/lock-info.js';
import type { RenovateOffer } from '#lib/data/offers.js';
import { prKey } from '#lib/data/pull-key.js';
import { goToSignIn } from '#lib/data/sign-in.js';
import type { ActionState, PullRequestItem } from '#lib/data/wire.js';
import type { FeedbackStore } from '#lib/feedback.js';
import { buttonEl, isPending, markPending } from '#lib/ui/dom.js';
import { requestedAnnouncement } from '#lib/wait-chip.js';
import {
  actionRef,
  botLineInfo,
  lockOf,
  queuedBotLabel,
  readOnlyBecauseRateLimited,
} from './row-state.js';

function lockedRenovate(label: string, lock: LockInfo): RenovateOffer {
  return { label, lock: lock.reason };
}

export function createRenovate(page: {
  /** The rebase request's state, by pull request. */
  states: Record<string, ActionState>;
  /** The cancel's state, by pull request. */
  cancelStates: Record<string, ActionState>;
  feedback: FeedbackStore;
  /** Tells a bulk run that this row has been asked for. */
  markSent: (key: string) => void;
  /** Draws the header's counts again, without redrawing the rows. */
  drawCounts: () => void;
  /** What a row's state keeps about a request just sent. */
  queuedInfo: (item: PullRequestItem) => ActionState['queued'];
  /** Records that the server has taken the request. */
  confirm: (key: string) => void;
  /** Draws the board again, keeping focus where it was. */
  redraw: () => void;
  /** Asks for the board again. */
  refresh: () => Promise<void>;
  focusWaitChip: (key: string) => void;
  refusal: (
    item: PullRequestItem,
    err: ActionRequestError,
    fkey: string,
    what: string,
    setState: (next: ActionState) => void,
  ) => void;
  proactiveLock: (item: PullRequestItem) => LockInfo | null;
  lockedButton: (label: string, reason: string) => HTMLElement;
  /** The dialog footer's locked entry for a request already made. */
  requestedCell: (rebase: boolean) => HTMLElement | null;
}) {
  function doRenovateRebase(
    item: PullRequestItem,
    // The focus was on the button that asked, which the row then drops.
    hadFocus = false,
  ): Promise<boolean> {
    const key = prKey(item);
    page.markSent(key);
    page.states[key] = {
      phase: 'queued',
      queued: page.queuedInfo(item),
    };
    page.drawCounts();
    const fkey = `renovate:${key}`;
    page.feedback.start({
      actionKey: fkey,
      ref: actionRef(item),
      label: 'Renovate: Rebase',
      kind: 'bot-rebase',
      phase: 'queued',
      inline: 'Renovate rebase requested',
      message: 'Renovate rebase requested.',
      bot: botLineInfo('Renovate'),
      retry: () => doRenovateRebase(item),
    });

    // Stays "queued" until the next snapshot, same as Dependabot.
    const requested = (alreadyTicked = false) => {
      page.confirm(key);
      page.feedback.update(fkey, {
        toast: true,
        ...(alreadyTicked && { message: 'Rebase requested.' }),
        announce: requestedAnnouncement('bot-rebase', 'Renovate'),
      });
      page.redraw();
      // The row draws no button for a request made; the chip holds focus.
      if (hadFocus) page.focusWaitChip(key);
    };

    return fetch('/api/v1/pull-requests/bot-rebase', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({
        forge: item.forge,
        fullName: item.repo,
        number: item.number,
        action: 'rebase',
      } satisfies Loose<'PullRequestBotRebaseRequest', { forge: string }>),
    })
      .then((res) => {
        if (res.status === 401) {
          goToSignIn();
          throw new Error('session expired');
        }
        if (res.status === 204) return null;
        return readActionFailure(res).then((err) => {
          throw err;
        });
      })
      .then(() => {
        requested();
        return true;
      })
      .catch((err: ActionRequestError) => {
        // The body's checkbox was already ticked: someone, or an earlier
        // click, got there first. That is the state the user asked for.
        if (err.code === 'already_requested') {
          requested(true);
          return true;
        }
        page.refusal(item, err, fkey, 'ask Renovate to rebase', (next) => {
          page.states[key] = next;
        });
        return false;
      });
  }

  // What a spent budget leaves of a button nobody has pressed: nothing on a
  // read-only row, a locked one otherwise. undefined lets the offer stand.
  function barredOffer(
    item: PullRequestItem,
    label: string,
    entry: ActionState,
  ): RenovateOffer | null | undefined {
    if (entry.phase !== 'idle') return undefined;
    const reason = page.proactiveLock(item);
    if (readOnlyBecauseRateLimited(reason)) return null;
    return reason ? lockedRenovate(label, reason) : undefined;
  }

  // ---- the Renovate control ----
  // The request and its cancel, as plain values: the row draws its own
  // (RenovateButton.svelte) and the pop-up's footer builds one here.
  // "requested" once the bot has been asked: the wait chip says so, and
  // only the pop-up lists the control, locked.
  function renovateRebaseOffer(
    item: PullRequestItem,
  ): RenovateOffer | 'requested' | null {
    const listed = findAction(item, 'renovate_rebase');
    if (!listed) return null;
    const label = 'Renovate: Rebase';
    const entry = page.states[prKey(item)] || { phase: 'idle' };

    if (entry.phase === 'locked') return lockedRenovate(label, lockOf(entry));
    if (listed.blocked) return { label, lock: listed.blocked.message };

    const barred = barredOffer(item, label, entry);
    if (barred !== undefined) return barred;

    if (entry.phase === 'queued' || entry.phase === 'rebasing')
      return 'requested';
    return {
      label,
      pending: false,
      pressedLabel: queuedBotLabel(true),
      press: (button) =>
        void doRenovateRebase(item, document.activeElement === button),
    };
  }

  function rowRenovateRebase(item: PullRequestItem): RenovateOffer | null {
    const offer = renovateRebaseOffer(item);
    return offer === 'requested' ? null : offer;
  }

  // The pop-up's button for either offer.
  function renovateCell(offer: RenovateOffer): HTMLElement {
    if ('lock' in offer) return page.lockedButton(offer.label, offer.lock);
    const button = buttonEl('row-action', offer.label);
    button.type = 'button';
    // aria-disabled keeps the button focusable, so a keyboard user holds
    // their place while a request posts.
    markPending(button, offer.pending);
    button.addEventListener('click', () => {
      if (isPending(button)) return;
      if (offer.pressedLabel) {
        markPending(button, true);
        button.textContent = offer.pressedLabel;
      }
      offer.press(button);
    });
    return button;
  }

  function renovateRebaseActionCell(item: PullRequestItem) {
    const offer = renovateRebaseOffer(item);
    if (offer === 'requested') return page.requestedCell(true);
    return offer && renovateCell(offer);
  }

  // ---- cancel a requested Renovate rebase ----
  // A rebase asked for through Renovate's box in the description is withdrawn
  // by clearing the box. The server lists this action instead of the request
  // while the box is ticked, so a requested rebase never draws a second
  // request button, only this.
  function doCancelRenovateRebase(item: PullRequestItem) {
    const key = prKey(item);
    // A poll or a toast retry during the POST must not send a second one.
    if (page.cancelStates[key]?.phase === 'requesting') return;
    const cancelling = 'Cancelling the Renovate rebase…';
    const cancelled = 'Renovate rebase cancelled.';
    page.cancelStates[key] = { phase: 'requesting' };
    // The request is withdrawn now, so the snapshot that follows reads as a
    // cancel and not as a rebase that finished.
    delete page.states[key];
    page.redraw();
    const fkey = `cancel-renovate-rebase:${key}`;
    page.feedback.start({
      actionKey: fkey,
      ref: actionRef(item),
      label: 'Cancel Renovate rebase',
      kind: 'cancel-bot-rebase',
      phase: 'working',
      bot: botLineInfo('Renovate'),
      inline: cancelling,
      message: cancelling,
      announce: cancelling,
      retry: () => doCancelRenovateRebase(item),
    });

    void fetch('/api/v1/pull-requests/bot-rebase/cancel', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({
        forge: item.forge,
        fullName: item.repo,
        number: item.number,
      } satisfies Loose<'PullRequestBotCancelRequest', { forge: string }>),
    })
      .then((res) => {
        if (res.status === 401) {
          goToSignIn();
          throw new Error('session expired');
        }
        if (res.status === 204) return null;
        return readActionFailure(res).then((err) => {
          throw err;
        });
      })
      .then(
        () => true,
        (err: ActionRequestError) => {
          page.refusal(
            item,
            err,
            fkey,
            'cancel the Renovate rebase',
            (next) => {
              page.cancelStates[key] = next;
            },
          );
          return false;
        },
      )
      .then(async (took) => {
        if (!took) return;
        // The forge took the cancel. The old snapshot still lists it, so it
        // stays hidden until a snapshot that has read the forge lands.
        page.cancelStates[key] = { phase: 'cancelled' };
        page.feedback.update(fkey, {
          phase: 'done',
          message: cancelled,
          toast: true,
          announce: cancelled,
        });
        // A refresh that fails is not a failed action: refreshBoard swallows
        // its own errors, and the next poll brings the board up to date.
        // The entry is not dropped here: a stale or repeated snapshot still
        // lists the cancel. Only a snapshot without it settles it.
        await page.refresh();
        // The redraw runs from local state. A throw here is a bug to see in
        // the console, not a failed cancel.
        try {
          page.redraw();
        } catch (err) {
          console.error('redraw after cancelling the Renovate rebase', err);
        }
      });
  }

  function cancelRenovateRebaseOffer(
    item: PullRequestItem,
  ): RenovateOffer | null {
    if (!findAction(item, 'cancel_renovate_rebase')) return null;
    const label = 'Cancel Renovate rebase';
    const entry = page.cancelStates[prKey(item)] || { phase: 'idle' };

    // The forge took the cancel and the snapshot has not caught up.
    if (entry.phase === 'cancelled') return null;

    // A refused cancel stays a lock with its reason, not a button that
    // fails the same way again.
    if (entry.phase === 'locked') return lockedRenovate(label, lockOf(entry));

    // Clearing the box is a write to the forge, so a spent REST budget makes
    // the row read-only here as it does for the request.
    const barred = barredOffer(item, label, entry);
    if (barred !== undefined) return barred;

    const requesting = entry.phase === 'requesting';
    return {
      label: requesting ? 'Cancelling…' : label,
      pending: requesting,
      press: () => doCancelRenovateRebase(item),
    };
  }

  function cancelRenovateRebaseCell(item: PullRequestItem) {
    const offer = cancelRenovateRebaseOffer(item);
    return offer && renovateCell(offer);
  }

  return {
    send: doRenovateRebase,
    offer: rowRenovateRebase,
    cell: renovateRebaseActionCell,
    cancelOffer: cancelRenovateRebaseOffer,
    cancelCell: cancelRenovateRebaseCell,
  };
}
