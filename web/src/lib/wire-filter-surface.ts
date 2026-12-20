// What the page wires onto the filter bar and the lists' hold release once the
// boards exist: the focus, close and scroll triggers that lift a hold, the
// bar's controls and chrome, the Show row reveal and the group, sort and Clear
// filters controls. Dashboard.svelte passes in what it has made and the
// effects that write its own state, so this holds the order and none of the
// page's state. Moved out of startDashboard (#6994).

import {
  FILTER_CONTROLS,
  wireFilterBar,
  wireFilterControls,
} from '#lib/features/filters/index.js';
import { createRevealRow, wireHoldRelease } from '#lib/features/rows/index.js';
import { releaseHeldPick } from '#lib/filter-wiring.js';
import * as Filters from '#lib/filters.js';
import type { wireBoardReads } from '#lib/wire-board-reads.js';
import type { wireSharedFilters } from '#lib/wire-shared-filters.js';

type BarPage = Parameters<typeof wireFilterBar>[0];
type Shared = ReturnType<typeof wireSharedFilters>;
type RevealPage = Parameters<typeof createRevealRow>[0];
type Board = ReturnType<RevealPage['board']>;

export type FilterSurfacePage = {
  // Read once, when this is called: the page has made them already.
  sharedState: Shared['sharedState'];
  toggles: Shared['toggles'];
  picks: Shared['picks'];
  applyPicks: Shared['applyPicks'];
  bar: Pick<Shared['bar'], 'filtersAreDefault' | 'syncFilterBar'>;
  syncPills: () => void;
  reads: Pick<ReturnType<typeof wireBoardReads>, 'draftsOn' | 'draftsButton'>;
  dashboard: {
    settingsHideDependencyDashboard: boolean;
    settingsIgnoreTitles: boolean;
  };
  prRows: { reconcile(): unknown };
  issueRows: { reconcile(): unknown; waiting: boolean };
  signal: AbortSignal;
  boardState: { visibleResultCount: number };
  prBoard: Board;
  issueBoard: { resetPage(): void };
  renderBoth: () => void;
  // The page's own state, read when used or once when this is called (view).
  view: () => string;
  pullsView: () => boolean;
  updateSharedFilterOptions: (typing?: boolean) => void;
  // Write the page's own state.
  setHeld: BarPage['chrome']['setHeld'];
  setChips: BarPage['chrome']['setChips'];
  drawEmpty: BarPage['chrome']['drawEmpty'];
};

export function wireFilterSurface(page: FilterSurfacePage) {
  const { sharedState, prBoard, issueBoard } = page;
  wireHoldRelease({
    view: page.view(),
    reconcilePulls: () => page.prRows.reconcile(),
    reconcileIssues: () => page.issueRows.reconcile(),
    issuesWaiting: () => page.issueRows.waiting,
    signal: page.signal,
  });

  // The bar's controls, pills, segments and title box, and what is drawn
  // around the lists for the filters that are on, in features/filters.
  const filterBar = wireFilterBar({
    sharedState,
    pulls: () => page.pullsView(),
    toggles: page.toggles,
    picks: page.picks,
    applyPicks: page.applyPicks,
    resetPulls: () => prBoard.resetPage(),
    resetIssues: () => issueBoard.resetPage(),
    updateOptions: (typing) => page.updateSharedFilterOptions(typing),
    renderBoth: () => page.renderBoth(),
    signal: page.signal,
    chrome: {
      drafts: () => page.reads.draftsOn(),
      draftsButton: page.reads.draftsButton,
      visibleCount: () => page.boardState.visibleResultCount,
      filtersAreDefault: page.bar.filtersAreDefault,
      syncBar: page.bar.syncFilterBar,
      drawEmpty: page.drawEmpty,
      releaseHeld: (pick) => releaseHeldPick(sharedState, pick),
      setHeld: page.setHeld,
      setChips: page.setChips,
    },
  });

  const revealRow = createRevealRow({
    sharedState,
    view: () => page.view(),
    board: () => prBoard,
    controls: `${FILTER_CONTROLS}`,
    syncPills: page.syncPills,
    redraw: () => {
      page.updateSharedFilterOptions();
      prBoard.resetPage();
      issueBoard.resetPage();
      Filters.saveState(sharedState);
      page.renderBoth();
    },
  });

  wireFilterControls({
    sharedState,
    pulls: () => page.pullsView(),
    settings: () => ({
      hideDependencyDashboard: page.dashboard.settingsHideDependencyDashboard,
      ignoreTitles: page.dashboard.settingsIgnoreTitles,
    }),
    syncPills: page.syncPills,
    updateOptions: () => page.updateSharedFilterOptions(),
    resetPages: () => {
      prBoard.resetPage();
      issueBoard.resetPage();
    },
    save: () => Filters.saveState(sharedState),
    renderBoth: page.renderBoth,
  });

  return { filterBar, revealRow };
}
