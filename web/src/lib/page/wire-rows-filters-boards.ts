// What the page wires for what its lists draw and filter by: the parts of one
// row, the filters both boards share and the boards themselves, in the order the
// inline code made them. The shared filters read the boards' draw and the boards
// read the shared filters' bar, so the three sit together and the one that is
// made second reads the other when used. Dashboard.svelte passes in what it has
// made; its own state, and what it makes later (the filter surface, the dialog,
// the pipeline dialog), come as functions read when used. Moved out of
// startDashboard (#6994).

import {
  createOfflineRunners,
  pollWhileVisible,
  pullRunnerWait,
} from '#lib/features/needs-you/index.js';
import { wireRowParts } from '#lib/features/rows/index.js';
import { type BoardsWiring, wireBoards } from '#lib/page/wire-boards.js';
import {
  type SharedFiltersWiring,
  wireSharedFilters,
} from '#lib/page/wire-shared-filters.js';

type RowPartsWiring = Parameters<typeof wireRowParts>[0];

export type RowsBoardsPage<W> = Omit<
  RowPartsWiring,
  'pullFields' | 'issueFields' | 'oneLine' | 'searchTerm' | 'runnerWait'
> &
  Omit<SharedFiltersWiring, 'renderBoth' | 'resetBoards'> &
  Omit<
    BoardsWiring<W>,
    | 'pullPart'
    | 'issuePart'
    | 'placeAllNotes'
    | 'sharedState'
    | 'bar'
    | 'choicesChanged'
    | 'state'
  > & {
    // The board's counters and fields, one object the boards set and the rows
    // and the bar read.
    boardState: BoardsWiring<W>['state'];
  };

export function wireRowsFiltersBoards<W>(page: RowsBoardsPage<W>) {
  const {
    boardState,
    linkedCi,
    isSettled,
    mergeActionCell,
    mergeOffer,
    statusFixCell,
    armedChipOf,
    autoMergeWaitChip,
    queuedWaitChip,
    unarmedWaitChip,
    rowCancelOffer,
    rowEnableOffer,
    rowAutoUpdateOffer,
    rowWaitOf,
    rowRenovateRebase,
    dependabotCommand,
    dependabotOffer,
    mergeBusy,
    rowUpdateBranchOffer,
    rowCloseOffer,
    queueOffer,
    openClosingIssue,
    openIssueDialog,
    openLinkedPullRequest,
    attributeChips,
    ciPillProps,
    mergeFacts,
    statusModel,
    stoppedFacts,
    dashboard,
    mergeState,
    closeState,
    rowCells,
    feedbackUI,
    milestoneOpens,
    withSettings,
    destroyed,
    reads,
    feedback,
    prRows,
    issueRows,
    prShown,
    issueShown,
    onPhone,
    fitChips,
    renderPRBoard,
    renderEarlierData,
    unlock,
    pullList,
    issueList,
    bulkActions,
    hiddenPulls,
    rowFolds,
    empty,
    announcer,
    resume,
  } = page;

  // ---- offline runners, asked about once a row's checks are queued ----
  const readRunners = createOfflineRunners((runners) => {
    const had = dashboard.offlineRunners.length;
    dashboard.offlineRunners = runners;
    // Drawn again while any is offline, so the age on a row keeps up.
    if (!destroyed() && (had || runners.length)) renderPRBoard();
  });
  let polling = false;
  function runnerWait(
    pr: Parameters<typeof pullRunnerWait>[0],
    queued: boolean,
  ) {
    if (!queued) return undefined;
    if (!polling) {
      polling = true;
      void readRunners();
      pollWhileVisible(() => void readRunners(), { left: destroyed });
    }
    return pullRunnerWait(pr, queued, dashboard.offlineRunners);
  }

  // ---- what the lists draw for one item, in features/rows ----
  const { pullPart, issuePart, placeAllNotes } = wireRowParts({
    view: () => page.view(),
    searchTerm: () => sharedState.shared.title ?? '',
    pullFields: () => boardState.pullFields,
    issueFields: () => boardState.issueFields,
    oneLine: () => boardState.oneLineKnown,
    linkedCi,
    runnerWait,
    isSettled,
    mergeActionCell,
    mergeOffer,
    statusFixCell,
    armedChipOf,
    autoMergeWaitChip,
    queuedWaitChip,
    unarmedWaitChip,
    rowCancelOffer,
    rowEnableOffer,
    rowAutoUpdateOffer,
    rowWaitOf,
    rowRenovateRebase,
    dependabotCommand,
    dependabotOffer,
    mergeBusy,
    rowUpdateBranchOffer,
    rowCloseOffer,
    queueOffer,
    openDetailsDialog: (...args) => page.openDetailsDialog(...args),
    openClosingIssue,
    openIssueDialog,
    openLinkedPullRequest,
    attributeChips,
    ciPillProps,
    mergeFacts,
    statusModel,
    stoppedFacts,
    dashboard,
    mergeState,
    closeState,
    rowCells,
    feedbackUI,
    milestoneOpens,
    statusFixName: (pr) => page.statusFixName(pr),
    cancelRenovateRebase: (pr) => page.cancelRenovateRebase(pr),
    closeStepShown: (pr) => page.closeStepShown(pr),
    closeCell: (pr) => page.closeCell(pr),
    rerunCell: (pr) => page.rerunCell(pr),
  });

  // ---- shared filter state, the choices the bar offers, the pills and the
  // bar, in wire-shared-filters.ts ----
  const {
    sharedState,
    sharedControls,
    page: filtersPage,
    picks,
    applyPicks,
    offerTitles,
    updateSharedFilterOptions,
    toggles,
    bar,
  } = wireSharedFilters({
    dashboard,
    withSettings,
    destroyed,
    view: () => page.view(),
    pullsView: () => page.pullsView(),
    loadingSubject: () => page.loadingSubject(),
    reads,
    feedback,
    prRows,
    issueRows,
    prShown,
    issueShown,
    boardState,
    renderBoth: () => renderBoth(),
    resetBoards: () => {
      prBoard.resetPage();
      issueBoard.resetPage();
    },
    syncAutoMerge: () => page.syncAutoMerge(),
    syncRefs: () => page.syncRefs(),
  });

  // ---- the boards and the pause toggle, in features/rows ----
  const boards = wireBoards({
    state: boardState,
    sharedState,
    dashboard,
    view: () => page.view(),
    pullsView: () => page.pullsView(),
    paused: () => page.paused(),
    setPaused: (paused) => page.setPaused(paused),
    onPhone,
    fitChips,
    renderPRBoard,
    renderEarlierData,
    unlock,
    prRows,
    issueRows,
    pullList,
    issueList,
    pullPart,
    issuePart,
    placeAllNotes,
    bulkActions,
    hiddenPulls,
    rowFolds,
    bar,
    empty,
    announcer,
    withSettings,
    pager: (idPrefix, pager) => page.pager(idPrefix, pager),
    choicesChanged: () => updateSharedFilterOptions(),
    resume,
    clearFiltersChanged: () => page.clearFiltersChanged(),
    refreshDialog: () => page.refreshDialog(),
  });
  const { renderBoth, prBoard, issueBoard } = boards;

  return {
    issuePart,
    placeAllNotes,
    sharedState,
    sharedControls,
    page: filtersPage,
    picks,
    applyPicks,
    offerTitles,
    updateSharedFilterOptions,
    toggles,
    bar,
    boards,
  };
}
