// What a page wires so a pull request row can act and open its dialog: the
// feedback and locks, the row cells and chips, the details dialog, Merge, Close
// and the fixes, the choices a person makes on a row and the bulk, queued and
// check actions, in the order the inline code made them. The page's own rows,
// holds and boards come in through `list` and the getters, so a page with a
// different list can wire the same row. Moved out of Dashboard.svelte's
// startDashboard (#9440).

import { findAction, primaryAction } from '#lib/data/allowed-actions.js';
import type { DashboardStore } from '#lib/data/dashboard-store.svelte.js';
import { rerunBlockedLock } from '#lib/data/forge-lock.js';
import { prKey } from '#lib/data/pull-key.js';
import type { Forge, IssueItem, PullRequestItem } from '#lib/data/wire.js';
import type { PullRequestDetailsDialog } from '#lib/dialogs/index.js';
import {
  actionRef,
  detailsContext,
  readOnlyBecauseRateLimited,
} from '#lib/features/actions/index.js';
import type {
  BulkButtons,
  BulkDialogs,
} from '#lib/features/bulk-actions/index.js';
import type { HiddenPulls } from '#lib/features/hidden-pulls/index.js';
import {
  postRerunChecks,
  RERUN_HOLD_MS,
} from '#lib/features/pipeline/index.js';
import { QUEUE_VERBS } from '#lib/features/queue/index.js';
import {
  type createKeepPlace,
  dedupeRetryButtons,
  relativeTime,
} from '#lib/features/rows/index.js';
import type { lazyPipelineDialog } from '#lib/lazy-pipeline-dialog.svelte.js';
import { createIdScope } from '#lib/page/id-scope.js';
import type { createPageTeardown } from '#lib/page/page-teardown.js';
import { wireActionFeedback } from '#lib/page/wire-action-feedback.js';
import type { wireBanners } from '#lib/page/wire-banners.js';
import type {
  BoardHoldsPage,
  wireBoardHolds,
} from '#lib/page/wire-board-holds.js';
import type { wireBoardReads } from '#lib/page/wire-board-reads.js';
import type { wireBoardRows } from '#lib/page/wire-board-rows.js';
import { createBoardState, type wireBoards } from '#lib/page/wire-boards.js';
import { wireBulkQueueChecks } from '#lib/page/wire-bulk-queue-checks.js';
import { createDetailsPage } from '#lib/page/wire-details-adapters.js';
import { wireDetailsDialog } from '#lib/page/wire-details-dialog.js';
import {
  wireActionRefusal,
  wireDialogHandlers,
} from '#lib/page/wire-dialog-handlers.js';
import type { createDialogHooks } from '#lib/page/wire-dialog-hooks.js';
import { wirePullActions } from '#lib/page/wire-pull-actions.js';
import { wirePullChoices } from '#lib/page/wire-pull-choices.js';
import { wireRowCells } from '#lib/page/wire-row-cells.js';
import { wireRowChips } from '#lib/page/wire-row-chips.js';
import type { wireRowsFiltersBoards } from '#lib/page/wire-rows-filters-boards.js';

type Place = ReturnType<typeof createKeepPlace>;
type Teardown = ReturnType<typeof createPageTeardown>;
type Banners = ReturnType<typeof wireBanners>;
type Boards = ReturnType<typeof wireBoards>;
type Feedback = ReturnType<typeof wireActionFeedback>;
type Details = ReturnType<typeof wireDetailsDialog>;

// The page's rows and what holds their updates back.
type PullRowList = Pick<
  ReturnType<typeof wireBoardRows>,
  'prRows' | 'prShown' | 'issueRows' | 'issueShown'
> &
  ReturnType<typeof wireBoardHolds>;

// What is wired by the time the page is asked for its rows.
type PullRowSoFar = {
  feedback: Feedback['feedback'];
  boardDialog: Details['boardDialog'];
  dialogFollow: Details['dialogFollow'];
  issueList: ReturnType<typeof wireRowCells>['issueList'];
  rowWaitOf: ReturnType<typeof wireRowChips>['waits']['rowWaitOf'];
  states: BoardHoldsPage['states'];
};

export type PullRowPage = {
  // Read once, when this is called: the page has made them already.
  dashboard: DashboardStore<Forge, PullRequestItem, IssueItem>;
  reads: ReturnType<typeof wireBoardReads>;
  updating: Banners['updating'];
  showError: Banners['showError'];
  destroyed: Teardown['destroyed'];
  leaving: Teardown['leaving'];
  keepPlace: Place['keepPlace'];
  keepFocusAcross: Place['keepFocusAcross'];
  hiddenPulls: HiddenPulls;
  pipeline: ReturnType<typeof lazyPipelineDialog>;
  pullsView: boolean;
  connectDialogHooks: ReturnType<typeof createDialogHooks>['connect'];
  // Called once, after the row actions are made and before the choices.
  list: (soFar: PullRowSoFar) => PullRowList;
  // Read when used: the page makes them later, or they are its own state.
  detailsDialog: () => PullRequestDetailsDialog | undefined;
  bulkButtons: () => BulkButtons | undefined;
  bulkDialogs: () => BulkDialogs | undefined;
  view: () => string;
  paused: () => boolean;
  sharedState: () => ReturnType<typeof wireRowsFiltersBoards>['sharedState'];
  prBoard: () => Boards['prBoard'];
  issueBoard: () => Boards['issueBoard'];
  placeAllNotes: () => void;
  revealRow: Parameters<typeof wireActionFeedback>[0]['revealRow'];
};

export function wirePullRow(page: PullRowPage) {
  const {
    dashboard,
    reads,
    updating,
    showError,
    destroyed,
    leaving,
    keepPlace,
    keepFocusAcross,
  } = page;
  const feed = reads.feed;
  const ids = createIdScope({ dialogOpen: () => boardDialog.key() !== null });

  // The action feedback and the locks, in wire-action-feedback.ts. What is
  // made further down is read when used.
  const { feedback, feedbackUI, failAction, locks } = wireActionFeedback({
    dashboard,
    ids,
    feed,
    updating,
    reads,
    showError: (message) => showError(message),
    boardDialog: () => boardDialog,
    liveElement: () => page.detailsDialog()?.liveElement() ?? null,
    reruns: () => reruns,
    revealRow: (key) => page.revealRow(key),
  });

  // The merge state, the row cells, the footer buttons and the two lists, in
  // wire-row-cells.ts.
  const {
    mergeState,
    mergeBusy,
    isSettled,
    titleHover,
    rowCells,
    footerButtons,
    pullList,
    issueList,
  } = wireRowCells({ locks, sort: () => page.sharedState().view.sort });

  const {
    ciModel,
    linkedCi,
    ciPillProps,
    conflictReasonId,
    conflictReasonOf,
    mergeFacts,
    stoppedFacts,
    attributeChips,
    statusModel,
    stateClaim,
    claimed,
    waits,
    armedChipOf,
    autoMergeWaitChip,
    unarmedWaitChip,
  } = wireRowChips({
    pipelineLive: () => rowFolds.live(),
    rowFolds: () => rowFolds.folds,
    idScope: () => ids.current(),
    forges: () => dashboard.forges,
    statusAreaId: (item) => ids.statusAreaId(item),
    openPipelineDialog: (...of) => pullChecks.open(...of),
    proactiveActionLockReason: (item) => locks.proactiveActionLockReason(item),
    updateRequested: (item) => updateRequested(item),
    fixRequested: (item) => fixRequested(item),
    queuedLive: (queued) => queuedCancel.live(queued),
    checkingLineShown: (item) => waits.checkingLineShown(item),
    isSettled,
    ago: relativeTime,
    hiddenByRateLimit: readOnlyBecauseRateLimited,
    tipId: ids.waitChipTipId,
    mergePhase: (pr) => mergeState[prKey(pr)]?.phase,
    redraw: () => {
      keepFocusAcross(renderPRBoard);
      boardDialog.refresh();
    },
    cancelOpen: (pr) => cancelOpen(pr),
    enableOffered: (pr) => rowEnableOffer(pr) !== null,
  });
  const { rowWaitOf } = waits;

  // What the dialog reads from the page, in wire-details-adapters.ts. What is
  // made further down comes in through `late`, read when a callback runs.
  const { boardDialog, dialogFollow, headerParts, reruns, following } =
    wireDetailsDialog(
      createDetailsPage(
        {
          dialog: () => page.detailsDialog(),
          ids,
          isSettled,
          footerButtons,
          feedback,
          feedbackUI,
          failAction,
          locks,
          reads,
          mergeState,
          mergeBusy,
          ciPillProps,
          mergeFacts,
          attributeChips,
          statusModel,
          claimed,
          armedChipOf,
          linkedCi,
          keepFocusAcross,
          dashboard,
          pullsView: page.pullsView,
          hiddenPulls: page.hiddenPulls,
          search: window.location.search,
          findAction,
          primaryAction,
          dedupeRetryButtons,
          actionRef,
          detailsContext,
          rerunBlockedLock,
          postRerunChecks,
          holdMs: RERUN_HOLD_MS,
          queueVerbs: QUEUE_VERBS,
          prKey,
        },
        () => ({
          mergeOffer,
          mergeActionCell,
          rowUpdateBranchOffer,
          statusFix,
          dependabotActionButton,
          renovateRebaseActionCell,
          cancelRenovateRebaseCell,
          dialogOffer,
          closeActionCell,
          queueActionCell,
          queuedCancel,
          queuedCancelButton,
          bulkActions,
          pullChecks,
          autoUpdate,
          hideActionCells,
          renderPRBoard,
          prRows: listed.prRows,
          prBoard: page.prBoard(),
        }),
      ),
    );
  const {
    followIssueDialog,
    followReadOnlyPull,
    followReference,
    trackedRepo,
    openIssueDialog,
    openPullRequestReadOnly,
    openClosingIssue,
    openLinkedPullRequest,
    milestoneOpens,
  } = following;
  // An armed confirm in the footer ends on the first Escape, and goes with the
  // dialog when it closes.
  const dialogHandlers = wireDialogHandlers({
    following,
    boardDialog,
    reruns,
    confirmArm: () => confirmArm,
    renderPRBoard: () => renderPRBoard(),
  });
  page.connectDialogHooks({
    following: { ...following, followReference, trackedRepo },
    handlers: dialogHandlers,
  });

  // Building a row must not read layout: a read there lays the page out in
  // the middle of a redraw and moves focus handoffs (filter-pick-panel-focus).
  // New rows take the placement the last resize measured; the observer below
  // measures once the list is laid out, before the next paint.
  const boardState = createBoardState();

  const renderActionRefusal = wireActionRefusal({
    leaving,
    feedback,
    feedbackUI,
    failAction,
    locks,
    mergeState,
    boardDialog,
    reads,
    keepFocusAcross,
    renderPRBoard: () => renderPRBoard(),
  });

  // Merge, Close, auto-merge, the status fix, update branch and the
  // Dependabot and Renovate rebases, in wire-pull-actions.ts. The board, rows,
  // bulk buttons and choice stores are made further down, so each is read
  // when it is used.
  const {
    mergeOffer,
    mergeActionCell,
    autoMergeState,
    cancelAutoMergeState,
    rowEnableOffer,
    rowCancelOffer,
    cancelOpen,
    dialogOffer,
    closeState,
    confirmArm,
    rowCloseOffer,
    closeActionCell,
    closeStepShown,
    updateBranchState,
    updateRequested,
    doUpdateBranch,
    updateBranchHidden,
    rowUpdateBranchOffer,
    dependabotActionState,
    doDependabotAction,
    dependabotCommand,
    dependabotActionButton,
    dependabotOffer,
    renovateRebaseState,
    cancelRenovateRebaseState,
    doRenovateRebase,
    rowRenovateRebase,
    renovateRebaseActionCell,
    cancelRenovateRebaseOffer,
    cancelRenovateRebaseCell,
    serverRequests,
    statusFix,
  } = wirePullActions({
    locks,
    feedback,
    mergeState,
    signal: leaving.signal,
    ids,
    renderActionRefusal,
    failAction,
    boardDialog,
    reads,
    feed,
    footerButtons,
    waits,
    ciModel,
    armedChipOf,
    conflictReasonId,
    conflictReasonOf,
    isSettled,
    heldForReset: (item) => !!queuedCancel.live(item.queued),
    keepFocusAcross,
    boardState,
    prBoard: () => page.prBoard(),
    prRows: () => listed.prRows,
    prShown: () => listed.prShown,
    autoMergeChoice: () => autoMergeChoice,
    bulkActions: () => bulkActions,
    placeAllNotes: () => page.placeAllNotes(),
    renderPRBoard: () => renderPRBoard(),
    redrawKeepingFocus: () => keepFocusAcross(renderPRBoard),
  });

  const states: BoardHoldsPage['states'] = () => ({
    merge: mergeState,
    close: closeState,
    updateBranch: updateBranchState,
    dependabot: dependabotActionState,
    renovateRebase: renovateRebaseState,
    cancelRenovateRebase: cancelRenovateRebaseState,
    autoMerge: autoMergeState,
    cancelAutoMerge: cancelAutoMergeState,
  });

  // The page's rows and holds, made from what is wired so far.
  const listed = page.list({
    feedback,
    boardDialog,
    dialogFollow,
    issueList,
    rowWaitOf,
    states,
  });
  const { prRows, holds, issueShown } = listed;

  // Hiding a row, the automatic update, the auto-merge choice, the board
  // redraw and the fixes already asked for, in wire-pull-choices.ts. The
  // board and the shared filters are made further down.
  const {
    renderPRBoard,
    redrawAccepted,
    autoUpdate,
    autoMergeChoice,
    hideActionCells,
    rebaseRequested,
    fixRequested,
  } = wirePullChoices({
    hiddenPulls: page.hiddenPulls,
    dashboard,
    reads,
    feed,
    prRows,
    feedback,
    boardDialog,
    reruns,
    ids,
    locks,
    keepFocusAcross,
    openPullRequestReadOnly,
    isSettled,
    dependabotActionState,
    renovateRebaseState,
    updateRequested,
    detailsDialog: () => page.detailsDialog(),
    sharedState: () => page.sharedState(),
    prBoard: () => page.prBoard(),
  });

  // ---- bulk actions, queued actions and row checks, in wire-bulk-queue-checks.ts ----
  const {
    bulkActions,
    queuedCancel,
    queueOffer,
    queueActionCell,
    queuedWaitChip,
    queuedCancelButton,
    syncQueuedActions,
    rowFolds,
    pullChecks,
  } = wireBulkQueueChecks({
    feedback,
    locks,
    reads,
    feed,
    reruns,
    footerButtons,
    ciModel,
    stateClaim,
    showError,
    destroyed,
    keepPlace,
    keepFocusAcross,
    holds,
    issueShown,
    dashboard,
    renderPRBoard,
    redrawAccepted,
    rebaseRequested,
    updateBranchState,
    dependabotActionState,
    renovateRebaseState,
    updateRequested,
    updateBranchHidden,
    doDependabotAction,
    doRenovateRebase,
    doUpdateBranch,
    bulkButtons: () => page.bulkButtons(),
    bulkDialogs: () => page.bulkDialogs(),
    pipeline: page.pipeline,
    view: () => page.view(),
    livePaused: () => page.paused(),
    prBoard: () => page.prBoard(),
    issueBoard: () => page.issueBoard(),
  });

  return {
    ...listed,
    feedback,
    feedbackUI,
    failAction,
    locks,
    mergeState,
    mergeBusy,
    isSettled,
    titleHover,
    rowCells,
    footerButtons,
    pullList,
    issueList,
    linkedCi,
    ciPillProps,
    mergeFacts,
    stoppedFacts,
    attributeChips,
    statusModel,
    waits,
    rowWaitOf,
    armedChipOf,
    autoMergeWaitChip,
    unarmedWaitChip,
    boardDialog,
    headerParts,
    reruns,
    following,
    followIssueDialog,
    followReadOnlyPull,
    openIssueDialog,
    openPullRequestReadOnly,
    openClosingIssue,
    openLinkedPullRequest,
    milestoneOpens,
    boardState,
    mergeOffer,
    mergeActionCell,
    rowEnableOffer,
    rowCancelOffer,
    closeState,
    rowCloseOffer,
    closeActionCell,
    closeStepShown,
    rowUpdateBranchOffer,
    dependabotCommand,
    dependabotOffer,
    cancelRenovateRebaseState,
    rowRenovateRebase,
    cancelRenovateRebaseOffer,
    serverRequests,
    statusFix,
    renderPRBoard,
    autoUpdate,
    autoMergeChoice,
    bulkActions,
    queuedCancel,
    queueOffer,
    queuedWaitChip,
    syncQueuedActions,
    rowFolds,
    pullChecks,
  };
}
