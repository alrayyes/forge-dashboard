// What the page does when the details dialog is left, and what it does when
// an action is refused, in the order the inline code wired them. The dialog's
// own handlers read the confirm step and the board, which the page makes later,
// so they come as functions read when used. The refusal ties the feedback and
// the locks to the page's leave: two abort listeners, in this order. Moved out
// of startDashboard (#6994).

import { createActionRefusal } from '#lib/features/actions/index.js';
import { focusBoardAfterClose } from '#lib/page/focus-board-after-close.js';
import type { wireActionFeedback } from '#lib/page/wire-action-feedback.js';
import type { wireDetailsDialog } from '#lib/page/wire-details-dialog.js';
import type { wirePullActions } from '#lib/page/wire-pull-actions.js';

type Feedback = ReturnType<typeof wireActionFeedback>;
type Dialog = ReturnType<typeof wireDetailsDialog>;

export type DialogHandlersPage = {
  following: Pick<Dialog['following'], 'escape' | 'closed'>;
  boardDialog: Pick<Dialog['boardDialog'], 'closed'>;
  reruns: Pick<Dialog['reruns'], 'close'>;
  // Made after the dialog, so read when used.
  confirmArm: () => Pick<
    ReturnType<typeof wirePullActions>['confirmArm'],
    'disarm'
  >;
  renderPRBoard: () => void;
};

export function wireDialogHandlers(page: DialogHandlersPage) {
  // An armed confirm in the footer ends on the first Escape, and goes with the
  // dialog when it closes.
  const escapeDetails = () =>
    page.confirmArm().disarm('escape') || page.following.escape();
  const detailsClosed = () => {
    page.following.closed();
    const dialogKey = page.boardDialog.closed();
    if (dialogKey !== null) {
      page.reruns.close(dialogKey);
    }
    if (page.confirmArm().disarm('dropped')) page.renderPRBoard();
    focusBoardAfterClose();
  };
  return { escapeDetails, detailsClosed };
}

export type ActionRefusalPage = {
  leaving: AbortController;
  feedback: Pick<Feedback['feedback'], 'subscribe'> &
    Parameters<typeof createActionRefusal>[0]['feedback'];
  feedbackUI: Pick<Feedback['feedbackUI'], 'destroy'>;
  failAction: Parameters<typeof createActionRefusal>[0]['failAction'];
  locks: Pick<
    Feedback['locks'],
    'releaseDismissedPermissionLocks' | 'rateLimitedReason'
  >;
  mergeState: Record<string, Parameters<ActionSettle>[1]>;
  boardDialog: Pick<Dialog['boardDialog'], 'refresh' | 'closeOf'>;
  reads: { refreshNow: () => Promise<unknown> };
  keepFocusAcross: (draw: () => void) => void;
  // Made after this, so read when used.
  renderPRBoard: () => void;
};
type ActionSettle = Parameters<typeof createActionRefusal>[0]['settle'];

export function wireActionRefusal(page: ActionRefusalPage) {
  page.leaving.signal.addEventListener('abort', () =>
    page.feedbackUI.destroy(),
  );
  const stopLocks = page.feedback.subscribe(() => {
    if (page.locks.releaseDismissedPermissionLocks()) page.renderPRBoard();
    else page.boardDialog.refresh();
  });
  page.leaving.signal.addEventListener('abort', stopLocks);

  return createActionRefusal({
    feedback: page.feedback,
    failAction: page.failAction,
    rateLimitedReason: (forge, known, budget) =>
      page.locks.rateLimitedReason(forge, known, budget),
    settle: (key, next) => {
      page.mergeState[key] = next;
    },
    closeDialogOf: (key) => page.boardDialog.closeOf(key),
    refresh: () => page.reads.refreshNow(),
    redraw: () => page.keepFocusAcross(page.renderPRBoard),
  });
}
