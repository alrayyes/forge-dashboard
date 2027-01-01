// What the page wires onto the filter bar and the lists' hold release once the
// boards exist: the focus and close triggers that lift a hold, the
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
import type { wireBoardReads } from '#lib/page/wire-board-reads.js';
import { wireNeeds } from '#lib/page/wire-needs.svelte.js';
import type { wireSharedFilters } from '#lib/page/wire-shared-filters.js';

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
    // Null until the first rows are in.
    knownUpdatedAt?: unknown;
    settingsHideDependencyDashboard: boolean;
    settingsIgnoreTitles: boolean;
  };
  prRows: { reconcile(): unknown };
  issueRows: { reconcile(): unknown };
  signal: AbortSignal;
  boardState: { visibleResultCount: number };
  prBoard: Board;
  issueBoard: { resetPage(): void };
  renderBoth: () => void;
  keepFocusAcross: (draw: () => void) => void;
  // The page's own state, read when used.
  view: () => string;
  pullsView: () => boolean;
  updateSharedFilterOptions: (typing?: boolean, holdPicks?: boolean) => void;
  // Write the page's own state.
  setHeld: BarPage['chrome']['setHeld'];
  setChips: BarPage['chrome']['setChips'];
  drawEmpty: BarPage['chrome']['drawEmpty'];
};

// The Releases page filters its two lists itself (#8065), and the saved Pull
// requests picks have no say there. So the shared bar is left unwired, and the
// page is handed one that does nothing.
function ownFilterBar(): ReturnType<typeof wireFilterBar> {
  const none = () => {};
  return {
    chrome: {
      updateClearFiltersButton: none,
      clearHeldPick: none,
      destroy: none,
    },
    pillClick: none,
    pillsDrawn: none,
    syncAutoMerge: none,
    syncRefs: none,
    stopSlashShortcut: none,
  };
}

export function wireFilterSurface(page: FilterSurfacePage) {
  const { sharedState, prBoard, issueBoard } = page;
  wireHoldRelease({
    reconcilePulls: () => page.prRows.reconcile(),
    reconcileIssues: () => page.issueRows.reconcile(),
  });

  const ownFilters = page.view() === 'releases';

  // The bar's controls, pills, segments and title box, and what is drawn
  // around the lists for the filters that are on, in features/filters.
  const filterBar = ownFilters
    ? ownFilterBar()
    : wireFilterBar({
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

  // The "Needs you" filter recounts when the marks change (#8877).
  if (!ownFilters) {
    const stopNeeds = wireNeeds(() => {
      // Before the first rows are in there is nothing to recount.
      if (page.dashboard.knownUpdatedAt === null) return;
      page.keepFocusAcross(() => {
        page.updateSharedFilterOptions(false, true);
        // Only a chosen "Needs you" makes the rows depend on the marks. A
        // redraw for nothing swaps a row's controls under the reader.
        if (sharedState.shared.needs) page.renderBoth();
      });
    });
    page.signal.addEventListener('abort', stopNeeds);
  }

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

  if (!ownFilters)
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
