// What the page wires for Merge, Close, Enable and Cancel auto-merge and the
// armed confirm step the first two share: the state maps they keep, the order the
// factories are made in, and which of them arms, disarms or cancels which.
// Dashboard.svelte passes in the rest as lambdas, read when used, because the
// board, the waits and the update-branch action are made further down. Moved out
// of startDashboard (#6994).
import { domSafeId, prKey } from '#lib/data/pull-key.js';
import type { ActionState, PullRequestItem } from '#lib/data/wire.js';
import type { FeedbackStore } from '#lib/feedback.js';
import type { createActionLocks } from './action-locks.js';
import { createAutoMergeOffers } from './auto-merge-offers.js';
import { createAutoMergeRequests } from './auto-merge-requests.js';
import { createCloseOffer } from './close-offer.js';
import { createCloseRun } from './close-run.js';
import { createConfirmStep } from './confirm-step.js';
import { createMergeOffer } from './merge-offer.js';
import { createMergeRun } from './merge-run.js';

type MergeRunPage = Parameters<typeof createMergeRun>[0];
type MergeOfferPage = Parameters<typeof createMergeOffer>[0];
type AutoMergeRequestsPage = Parameters<typeof createAutoMergeRequests>[0];
type AutoMergeOffersPage = Parameters<typeof createAutoMergeOffers>[0];
type CloseRunPage = Parameters<typeof createCloseRun>[0];
type CloseOfferPage = Parameters<typeof createCloseOffer>[0];

export type MergeClosePage = {
  locks: Pick<ReturnType<typeof createActionLocks>, 'lockableMap'>;
  feedback: FeedbackStore;
  // Merge's own state map, which the page made earlier and also reads.
  mergeState: Record<string, ActionState>;
  signal: AbortSignal;
  // The pull request as the board has it now, for re-arming a failed press.
  findShown: (key: string) => PullRequestItem | undefined;
  render: () => void;
  // The id prefix of the surface in use: the rows, or the open dialog.
  activeScope: () => string;
  // Each factory's own inputs, less what this module wires between them.
  mergeRun: Omit<MergeRunPage, 'states' | 'feedback' | 'rearm'>;
  mergeOffer: Omit<
    MergeOfferPage,
    | 'states'
    | 'elapsedMs'
    | 'tooSoonClick'
    | 'disarm'
    | 'cancel'
    | 'arm'
    | 'merge'
  >;
  autoMergeRequests: Omit<
    AutoMergeRequestsPage,
    'enabling' | 'cancelling' | 'feedback'
  >;
  autoMergeOffers: Omit<
    AutoMergeOffersPage,
    'enabling' | 'cancelling' | 'enable' | 'cancel'
  >;
  closeRun: Omit<CloseRunPage, 'states' | 'feedback' | 'rearm'>;
  closeOffer: Omit<CloseOfferPage, 'states' | 'arm' | 'confirmGroup' | 'close'>;
  confirmAnnounce: (message: string) => void;
};

export function wireMergeClose(page: MergeClosePage) {
  const { locks, feedback, mergeState } = page;

  // Merge as a request, sent once the confirm press lands.
  const doMerge = createMergeRun({
    ...page.mergeRun,
    states: mergeState,
    feedback,
    rearm: (item) => {
      const key = prKey(item);
      armConfirm('merge', page.findShown(key) ?? item);
      page.render();
      document
        .getElementById(`${page.activeScope()}merge-confirm-${domSafeId(key)}`)
        ?.focus();
    },
  });

  // What Merge is on a row and in the dialog's footer, in features/actions.
  const { offer: mergeOffer, cell: mergeActionCell } = createMergeOffer({
    ...page.mergeOffer,
    states: mergeState,
    elapsedMs: () => confirmArm.elapsedMs(),
    tooSoonClick: (armKey, event) => tooSoonClick(armKey, event),
    disarm: (armKey) => confirmArm.disarm('confirmed', armKey),
    cancel: (item, event) => cancelConfirm('merge', item, event),
    arm: (item) => {
      armConfirm('merge', item);
      page.render();
    },
    merge: (item) => doMerge(item, null),
  });

  // ---- enable auto-merge action ----
  // GitHub only, today (#526). Forgejo has no separate "enable auto-merge"
  // endpoint of its own; `merge_when_checks_succeed` is a flag on the same merge
  // call PullRequestMerger already uses, which commits to merging right now
  // rather than arming a standing intent the way this action means "enable
  // auto-merge". That is different enough framing that it's left for a
  // follow-up rather than folded in here.
  const autoMergeState = locks.lockableMap();
  const cancelAutoMergeState: Record<string, ActionState> = {};

  // Enable and Cancel auto-merge as requests, in features/actions.
  const autoMergeRequests = createAutoMergeRequests({
    ...page.autoMergeRequests,
    enabling: autoMergeState,
    cancelling: cancelAutoMergeState,
    feedback,
  });

  // ---- cancel an armed auto-merge ----
  const {
    enableOffer: rowEnableOffer,
    cancelOffer: rowCancelOffer,
    cancelOpen,
    dialogOffer,
  } = createAutoMergeOffers({
    ...page.autoMergeOffers,
    enabling: autoMergeState,
    cancelling: cancelAutoMergeState,
    enable: (item) => autoMergeRequests.enable(item),
    cancel: (item) => autoMergeRequests.cancel(item),
  });

  // ---- pull request close action ----
  // For a pull request that needn't merge at all (a duplicate, or content
  // that landed another way, confirmed live), Close is the action that
  // applies, not Merge. Own state map beside mergeState, the same shape
  // updateBranchState uses for its own independent action.
  const closeState = locks.lockableMap();

  // ---- the armed confirm step (#764), in features/actions ----
  const recreateState: Record<string, ActionState> = {};
  const {
    confirmArm,
    armConfirm,
    tooSoonClick,
    cancelConfirm,
    confirmGroup,
    dropWithItsRow,
  } = createConfirmStep({
    signal: page.signal,
    states: { merge: mergeState, close: closeState, recreate: recreateState },
    render: () => page.render(),
    announce: page.confirmAnnounce,
    scope: () => page.activeScope(),
  });

  // Close as a request, and what Close is on a row and in the dialog, in
  // features/actions.
  const doClose = createCloseRun({
    ...page.closeRun,
    states: closeState,
    feedback,
    rearm: (item) => {
      armConfirm('close', item);
      page.render();
      document
        .getElementById(
          `${page.activeScope()}close-confirm-${domSafeId(prKey(item))}`,
        )
        ?.focus();
    },
  });
  const {
    rowOffer: rowCloseOffer,
    cell: closeActionCell,
    stepShown: closeStepShown,
  } = createCloseOffer({
    ...page.closeOffer,
    states: closeState,
    arm: (item) => {
      armConfirm('close', item);
      page.render();
    },
    confirmGroup: (item, wrap, confirmButton, run) =>
      confirmGroup('close', item, wrap, confirmButton, run),
    close: doClose,
  });

  return {
    // For a run over several, which says the commit it showed (#6208).
    mergeShown: doMerge,
    mergeOffer,
    mergeActionCell,
    autoMergeState,
    cancelAutoMergeState,
    rowEnableOffer,
    rowCancelOffer,
    cancelOpen,
    dialogOffer,
    closeState,
    recreateState,
    confirmArm,
    armConfirm,
    dropWithItsRow,
    rowCloseOffer,
    closeActionCell,
    closeStepShown,
  };
}
