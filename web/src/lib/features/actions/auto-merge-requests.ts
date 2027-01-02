// Enable and Cancel auto-merge as requests (#5182): the state each one holds
// while it runs, the feedback line, and what follows an answer. The page
// passes the state maps it already walks for locks and holds, and what only it
// can answer: the refusal line, the re-read and the redraws.
import type { ActionCode, ActionRequestError } from '#lib/action-error.js';
import { forgeHoldsArmed as forgeHolds } from '#lib/data/auto-merge-adapter.js';
import { scheduledOnCopy } from '#lib/data/forge-copy.js';
import { prKey } from '#lib/data/pull-key.js';
import { autoMergeOf } from '#lib/data/pull-lookup.js';
import type {
  ActionState,
  DashboardSnapshot,
  PullRequestItem,
} from '#lib/data/wire.js';
import type { FeedbackStore } from '#lib/feedback.js';
import { buttonEl, markPending } from '#lib/ui/dom.js';
import { readAmbiguousOutcome } from './ambiguous-outcome.js';
import { postPullAction } from './requests.js';
import {
  AUTO_MERGE_BUSY,
  AUTO_MERGE_RETRYABLE,
  actionRef,
} from './row-state.js';

export function createAutoMergeRequests(page: {
  /** The state of each pull request's Enable, by its key. */
  enabling: Record<string, ActionState>;
  /** The state of each pull request's Cancel, by its key. */
  cancelling: Record<string, ActionState>;
  feedback: FeedbackStore;
  /** Draws an accepted choice at once. */
  accept: (item: PullRequestItem, on: boolean, answer: Response) => void;
  /** Shows why the forge refused, and stores the state the action ends in. */
  refusal: (
    item: PullRequestItem,
    err: ActionRequestError,
    fkey: string,
    what: string,
    setState: (next: ActionState) => void,
    options: {
      retryable?: ReadonlySet<ActionCode>;
      budget?: 'rest' | 'graphql';
    },
  ) => void;
  /** Draws the rows again, keeping focus where it is. */
  redraw: () => void;
  refreshSnapshot: () => Promise<DashboardSnapshot | null>;
  applySnapshot: (data: DashboardSnapshot, fresh: boolean) => void;
  /** Runs a draw so a refused Cancel's focus lands back on its switch. */
  keepCancelFocus: (key: string, draw: () => void) => void;
}) {
  // No confirm step: arming auto-merge doesn't merge anything by itself.
  function enable(item: PullRequestItem, button?: HTMLButtonElement) {
    const key = prKey(item);
    page.enabling[key] = { phase: 'enabling' };
    // The row's own button says it itself, as a component.
    if (button) {
      markPending(button, true);
      button.textContent = 'Enabling…';
    }
    const fkey = `auto-merge:${key}`;
    page.feedback.start({
      actionKey: fkey,
      ref: actionRef(item),
      label: 'Enable auto-merge',
      // No wait kind: the row's switch says it is pending, not a chip (#6508).
      phase: 'working',
      inline: 'Enabling auto-merge…',
      message: 'Enabling auto-merge…',
      announce: 'Enabling auto-merge…',
      retry: () => enable(item, buttonEl('row-action')),
    });
    // The switch draws busy with its knob at the target.
    if (!button) page.redraw();

    postPullAction('/api/v1/pull-requests/auto-merge', item)
      .then((answer) => {
        delete page.enabling[key];
        page.feedback.update(fkey, {
          phase: 'done',
          message: 'Auto-merge enabled.',
          toast: true,
          announce: 'Auto-merge enabled.',
        });
        // The server updated the row and published it before it answered,
        // so the answer draws the new state once and nothing is re-read
        // (#6464). A later snapshot is believed, or held over by the choice.
        page.accept(item, true, answer);
      })
      .catch(async (err: ActionRequestError) => {
        // No status: the request may have run. A fresh snapshot showing
        // auto-merge on for this pull request means it did. One armed
        // elsewhere a moment earlier reads the same; the end state is
        // what was asked for, so that is fine.
        if (err.status === undefined) {
          const outcome = await readAmbiguousOutcome(
            page.refreshSnapshot,
            (data) => autoMergeOf(data, key) === true,
          );
          if (outcome.ran && outcome.data) {
            delete page.enabling[key];
            page.feedback.update(fkey, {
              phase: 'done',
              message: 'Auto-merge enabled.',
              toast: true,
              announce: 'Auto-merge enabled.',
            });
            page.applySnapshot(outcome.data, true);
            return;
          }
        }
        page.refusal(
          item,
          err,
          fkey,
          'enable auto-merge',
          (next) => {
            page.enabling[key] = next;
          },
          { retryable: AUTO_MERGE_RETRYABLE, budget: 'graphql' },
        );
      });
  }

  // Where the app holds the intent, cancelling sends nothing to the forge;
  // elsewhere the server turns off the forge's own auto-merge. Either way
  // there is nothing to confirm: arming it again is one click.
  function cancel(item: PullRequestItem) {
    const key = prKey(item);
    const onForge = forgeHolds(item);
    const held = scheduledOnCopy(item.forge);
    const cancelled = onForge ? held.cancelled : 'Auto-merge cancelled.';
    const cancelling = onForge ? held.cancelling : 'Cancelling auto-merge…';
    page.cancelling[key] = { phase: 'requesting' };
    const fkey = `cancel-auto-merge:${key}`;
    page.feedback.start({
      actionKey: fkey,
      ref: actionRef(item),
      label: 'Cancel auto-merge',
      phase: 'working',
      inline: cancelling,
      message: cancelling,
      announce: cancelling,
      retry: () => cancel(item),
    });
    // After feedback.start, which redraws the row itself: the redraw that
    // keeps the pressed button focused has to be the last one (#3279).
    page.redraw();

    postPullAction('/api/v1/pull-requests/auto-merge/cancel', item)
      .then((answer) => {
        delete page.cancelling[key];
        page.feedback.update(fkey, {
          phase: 'done',
          message: cancelled,
          toast: true,
          announce: cancelled,
        });
        page.accept(item, false, answer);
      })
      .catch(async (err: ActionRequestError) => {
        // No status: the cancel may have run. A fresh snapshot showing
        // this pull request without auto-merge on means it did.
        if (err.status === undefined) {
          const outcome = await readAmbiguousOutcome(
            page.refreshSnapshot,
            // null is the forge not saying, which proves nothing.
            (data) => autoMergeOf(data, key) === false,
          );
          if (outcome.ran && outcome.data) {
            delete page.cancelling[key];
            page.feedback.update(fkey, {
              phase: 'done',
              message: cancelled,
              toast: true,
              announce: cancelled,
            });
            page.applySnapshot(outcome.data, true);
            return;
          }
        }
        page.keepCancelFocus(key, () =>
          page.refusal(
            item,
            err,
            fkey,
            'cancel auto-merge',
            (next) => {
              page.cancelling[key] = next;
            },
            { retryable: AUTO_MERGE_BUSY, budget: 'graphql' },
          ),
        );
      });
  }

  return { enable, cancel };
}
