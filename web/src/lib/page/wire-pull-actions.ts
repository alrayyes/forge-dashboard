// What the page wires for the actions on a pull request row: Merge, Close and
// auto-merge with the armed confirm step they share, the status fix button, the
// armed chip fit watch, then update branch, the Dependabot and Renovate
// rebases and the record of what each asked of the server. They call each
// other, so the wiring sits in one place and keeps the order the inline code
// had. Dashboard.svelte passes in what it has made; what is made after it (the
// boards, rows, bulk buttons and the choice stores) is read when used. Moved
// out of startDashboard (#6994).

import { findAction } from '#lib/data/allowed-actions.js';
import { detailsCache, detailsKey } from '#lib/data/details-cache.js';
import type { PullRequestItem } from '#lib/data/wire.js';
import {
  createStatusFix,
  wireFixActions,
  wireMergeClose,
} from '#lib/features/actions/index.js';
import { CLOSED_STATUS } from '#lib/features/details/index.js';
import type { createFooterButtons } from '#lib/features/rows/index.js';
import {
  earlierWhyId,
  focusWaitChip,
  holderNote,
  oneLineList,
  snapshotWaitsOnCi,
  unconfirmedConflict,
} from '#lib/features/rows/index.js';
import { fitArmedChips } from '#lib/page/armed-chip-fit.js';
import type { createIdScope } from '#lib/page/id-scope.js';
import { keepCancelFocus } from '#lib/page/list-announcer.js';
import type { wireActionFeedback } from '#lib/page/wire-action-feedback.js';
import type { wireBoardReads } from '#lib/page/wire-board-reads.js';
import type { wireBoardRows } from '#lib/page/wire-board-rows.js';
import type { createBoardState, wireBoards } from '#lib/page/wire-boards.js';
import type { wireDetailsDialog } from '#lib/page/wire-details-dialog.js';
import { wireMergeSame } from '#lib/page/wire-merge-same.js';
import type { wirePullChoices } from '#lib/page/wire-pull-choices.js';
import type { wireRowChips } from '#lib/page/wire-row-chips.js';
import { onPhone } from '#lib/ui/dom.js';
import { fitMarkedCuts } from '#lib/ui/fit-marked-cuts.js';
import { watchRowFits, watchRows } from '#lib/ui/row-fit-watch.js';

type MergePage = Parameters<typeof wireMergeClose>[0];
type FixPage = Parameters<typeof wireFixActions>[0];
type Chips = ReturnType<typeof wireRowChips>;
type Feedback = ReturnType<typeof wireActionFeedback>;

export type PullActionsPage = {
  // Read once, when this is called: the page has made them already.
  locks: Feedback['locks'];
  feedback: Feedback['feedback'];
  mergeState: MergePage['mergeState'];
  signal: AbortSignal;
  ids: ReturnType<typeof createIdScope>;
  renderActionRefusal: MergePage['mergeRun']['refusal'];
  failAction: MergePage['mergeRun']['failAction'];
  boardDialog: ReturnType<typeof wireDetailsDialog>['boardDialog'];
  reads: ReturnType<typeof wireBoardReads>;
  feed: FixPage['feed'];
  footerButtons: ReturnType<typeof createFooterButtons>;
  waits: Chips['waits'];
  ciModel: Chips['ciModel'];
  armedChipOf: Chips['armedChipOf'];
  conflictReasonId: Chips['conflictReasonId'];
  conflictReasonOf: Chips['conflictReasonOf'];
  isSettled: (item: PullRequestItem) => boolean;
  heldForReset: FixPage['heldForReset'];
  keepFocusAcross: (draw: () => void) => void;
  boardState: ReturnType<typeof createBoardState>;
  // Read when used: the page makes them later.
  prBoard: () => ReturnType<typeof wireBoards>['prBoard'];
  prRows: () => ReturnType<typeof wireBoardRows>['prRows'];
  prShown: () => ReturnType<typeof wireBoardRows>['prShown'];
  autoMergeChoice: () => ReturnType<typeof wirePullChoices>['autoMergeChoice'];
  bulkActions: () => FixPage['bulk'];
  placeAllNotes: () => void;
  // The board redraw: plainly, and kept in place around its own focus.
  renderPRBoard: () => void;
  redrawKeepingFocus: () => void;
};

export function wirePullActions(page: PullActionsPage) {
  const {
    locks,
    feedback,
    mergeState,
    ids,
    reads,
    waits,
    ciModel,
    armedChipOf,
    conflictReasonId,
    conflictReasonOf,
    isSettled,
    keepFocusAcross,
    renderActionRefusal,
    failAction,
    boardDialog,
    footerButtons,
    boardState,
    feed,
    signal,
  } = page;
  const { rowWaitOf, mergeWaitOf } = waits;

  // Merge, Close, Enable and Cancel auto-merge and the armed confirm step they
  // share, in features/actions. The waits, board and update-branch action are
  // made further down, so each is read when it is used.
  const merge = wireMergeClose({
    locks,
    feedback,
    mergeState,
    signal,
    findShown: (key) => page.prBoard().find(key) as PullRequestItem | undefined,
    render: () => page.renderPRBoard(),
    activeScope: () => ids.active(),
    confirmAnnounce: (message) => feedback.announce(message),
    mergeRun: {
      failAction,
      refusal: renderActionRefusal,
      redraw: () => page.renderPRBoard(),
      closeDialogOf: (key) => boardDialog.closeOf(key),
      drop: (key) => page.prRows().dropClosed(key),
      refreshBoard: () => reads.refreshBoard(),
      refreshUrl: () => reads.withDrafts('/api/v1/dashboard/refresh'),
      applySnapshot: reads.apply,
    },
    mergeOffer: {
      scope: () => ids.current(),
      proactiveLock: (item) => locks.proactiveActionLockReason(item),
      retryLockedAction: () => locks.retryLockedAction(),
      updateRequested: (item) => fix.updateRequested(item),
      ciStatus: (item) => ciModel(item).status,
      liveRunHoldsMerge: (item) => ciModel(item).holdsMerge,
      stoppedReason: waits.stoppedBlockedReason,
      rowWait: (item) => rowWaitOf(item),
      mergeWait: mergeWaitOf,
      armedLabel: (item) => armedChipOf(item)?.label,
      ciWaitIsStale: (item) => waits.ciWaitIsStale(item),
      waitsOnCi: snapshotWaitsOnCi,
      armedSaysCiWait: (item) => waits.armedSaysCiWait(item),
      waitChipTipId: ids.waitChipTipId,
      unconfirmedConflict,
      conflictReasonId: conflictReasonId,
      earlierWhyId,
      statusAreaId: ids.statusAreaId,
    },
    autoMergeRequests: {
      accept: (item, on, answer) =>
        page.autoMergeChoice().accept(item, on, answer),
      refusal: renderActionRefusal,
      redraw: () => page.redrawKeepingFocus(),
      refreshSnapshot: reads.refreshSnapshot,
      applySnapshot: reads.apply,
      keepCancelFocus,
    },
    autoMergeOffers: {
      proactiveLock: (item) => locks.proactiveActionLockReason(item, 'graphql'),
      isSettled: (item) => isSettled(item),
      holderNote,
    },
    closeRun: {
      refusal: renderActionRefusal,
      forget: (item) =>
        detailsCache.delete(
          detailsKey({
            forge: item.forge,
            repo: item.repo,
            subject: 'pull-request',
            number: item.number,
          }),
        ),
      inDialog: (key) => boardDialog.key() === key,
      showClosedInDialog: (item) => boardDialog.showClosed(item),
      closedStatus: CLOSED_STATUS,
      drop: (key) => page.prRows().dropClosed(key),
      refreshBoard: () => reads.refreshBoard(),
      refreshSnapshot: reads.refreshSnapshot,
      applySnapshot: reads.apply,
    },
    closeOffer: {
      scope: () => ids.current(),
      proactiveLock: (item) => locks.proactiveActionLockReason(item),
      retryLockedAction: () => locks.retryLockedAction(),
      button: (offer) => footerButtons.close(offer),
    },
  });

  const statusFix = createStatusFix({
    scope: () => ids.current(),
    isSettled: (item) => isSettled(item),
    dependabotOffer: (item) => fix.dependabotOffer(item),
    dependabotButton: (item) => fix.dependabotActionButton(item, 'rebase'),
    updateBranchCell: (item) => fix.updateBranchActionCell(item),
    renovateRebaseCell: (item) => fix.renovateRebaseActionCell(item),
  });

  // Rows are built anew on every render, so the armed group is checked against
  // the DOM: a pull request that left the board takes its armed state along.
  const prRowsEl = document.getElementById('pr-rows');
  const fitRows = (list: HTMLElement) => {
    fitArmedChips(list);
    fitMarkedCuts(list);
  };
  if (prRowsEl) {
    watchRows(prRowsEl, signal, fitRows, {
      layout: () => {
        const known = oneLineList();
        boardState.oneLineKnown = known;
        return `${known}${onPhone()}`;
      },
      changed: () => page.placeAllNotes(),
    });
    merge.dropWithItsRow(prRowsEl);
  }
  // A same-title group's "Merge N". A row found already merged or closed draws
  // a badge in place of Merge, so the run leaves it out too.
  wireMergeSame({
    root: prRowsEl,
    find: (key) => page.prBoard().find(key) as PullRequestItem | undefined,
    offer: (item) =>
      merge.mergeActionCell(item) ? null : merge.mergeOffer(item),
    merge: (item, head) => merge.mergeShown(item, null, { head }),
  });
  // The issue list has nothing else to fit: a cut that hides a search's match
  // still opens there (#8469).
  const issueRowsEl = document.getElementById('issue-rows');
  if (issueRowsEl)
    signal.addEventListener('abort', watchRowFits(issueRowsEl, fitMarkedCuts));

  // Update branch, the Dependabot and Renovate rebases and the record of what
  // each asked of the server, in features/actions. The board, bulk buttons and
  // the rest are made further down, so each is read when it is used.
  const fix = wireFixActions({
    locks,
    feedback,
    recreateState: merge.recreateState,
    bulk: {
      markSent: (kind, key) => page.bulkActions().markSent(kind, key),
      draw: () => page.bulkActions().draw(),
    },
    render: () => page.renderPRBoard(),
    keepFocusAcross: (draw) => keepFocusAcross(draw),
    focusWaitChip,
    refusal: renderActionRefusal,
    conflictReason: conflictReasonOf,
    heldForReset: page.heldForReset,
    earlierWhyId,
    statusAreaId: (item) => ids.statusAreaId(item),
    scope: () => ids.current(),
    armConfirm: (kind, item) => merge.armConfirm(kind, item),
    confirmArm: () => merge.confirmArm,
    footerButton: (offer) => footerButtons.dependabot(offer),
    reads,
    feed,
    shown: () => page.prShown().items,
    inDialog: () => ids.current() !== '',
    doc: document,
    signal: signal,
  });

  return { ...merge, ...fix, statusFix };
}
