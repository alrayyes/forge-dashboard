// What the page wires for an action queued for the rate limit's reset: the cancel
// state, the offer and its request, the wait chip with its Cancel and the toast
// that says how a queued action ended. They join features/actions and
// features/queue, so the wiring sits here. Dashboard.svelte passes in the rest as
// functions read when used, because the locks, the claims and the reads are made
// around it. Moved out of startDashboard (#6994).

import type { PullRequestItem } from '#lib/data/wire.js';
import {
  createQueuedAnnouncer,
  createQueueOffers,
  createRowQueuedChip,
  queuedCancels,
} from '#lib/features/actions/index.js';
import {
  QUEUE_LABELS,
  QUEUE_VERBS,
  queueableAction,
  queuedText,
  resetsInText,
} from '#lib/features/queue/index.js';
import type { QueueOffer } from '#lib/features/rows/index.js';
import type { FeedbackStore } from '#lib/feedback.js';

type QueueOffersPage = Parameters<typeof createQueueOffers>[0];

export type QueuedActionsPage = {
  feedback: Pick<FeedbackStore, 'announce' | 'notify'>;
  // Draws the rows once a cancel is asked for or answered.
  redraw: () => void;
  lock: QueueOffersPage['lock'];
  actionsOpen: QueueOffersPage['actionsOpen'];
  showError: QueueOffersPage['showError'];
  refresh: QueueOffersPage['refresh'];
  // The row's queue button, drawn into the details dialog's footer.
  button: (offer: QueueOffer) => HTMLButtonElement;
};

export function wireQueuedActions(page: QueuedActionsPage) {
  // What each Cancel has done so far: the chip, the button and the offer read it.
  const queuedCancel = queuedCancels(page.redraw);
  const queueOffers = createQueueOffers({
    cancels: queuedCancel,
    lock: (item) => page.lock(item),
    actionsOpen: (item) => page.actionsOpen(item),
    queueable: queueableAction,
    verbs: QUEUE_VERBS,
    labels: QUEUE_LABELS,
    text: queuedText,
    announce: (text) => page.feedback.announce(text),
    showError: (text) => page.showError(text),
    refresh: (keepFocus) => page.refresh(keepFocus),
  });
  const { offer: queueOffer, forResets: queueForResets } = queueOffers;
  const queueActionCell = (item: PullRequestItem) =>
    queueOffers.cell(item, (offer: QueueOffer) => page.button(offer));
  const { waitChip: queuedWaitChip, cancelButton: queuedCancelButton } =
    createRowQueuedChip({
      cancels: queuedCancel,
      cancel: (q) => void queueOffers.cancel(q),
      verbs: QUEUE_VERBS,
      resetsIn: resetsInText,
    });

  const syncQueuedActions = createQueuedAnnouncer({
    feedback: page.feedback,
    text: queuedText,
  });

  return {
    queuedCancel,
    queueOffer,
    queueForResets,
    queueActionCell,
    queuedWaitChip,
    queuedCancelButton,
    syncQueuedActions,
  };
}
