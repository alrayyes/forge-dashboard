// What Dashboard.svelte hands wireFilterSurface: the rows wiring's own result and
// the values made before it pass straight through, the page's view is read at
// each call, and what the bar says is written to the page's state and drawn at
// once. Moved out of startDashboard (#6994).

import type { FilterSurfacePage } from '#lib/page/wire-filter-surface.js';

type Page = FilterSurfacePage;

// What of wireRowsFiltersBoards' result the filter bar is wired with.
export type FilterAdapterWiring = {
  sharedState: Page['sharedState'];
  toggles: Page['toggles'];
  picks: Page['picks'];
  applyPicks: Page['applyPicks'];
  bar: Page['bar'];
  sharedControls: { syncPills: Page['syncPills'] };
  updateSharedFilterOptions: Page['updateSharedFilterOptions'];
  boards: Pick<Page, 'prBoard' | 'issueBoard' | 'renderBoth'>;
};

// Made before the filter bar, so read as values.
export type FilterAdapterNow = Pick<
  Page,
  | 'reads'
  | 'dashboard'
  | 'prRows'
  | 'issueRows'
  | 'boardState'
  | 'keepFocusAcross'
> & {
  leaving: { signal: Page['signal'] };
  empty: {
    draw(
      chips: Parameters<Page['drawEmpty']>[0],
      sharedState: Page['sharedState'],
      dashboard: Page['dashboard'],
    ): void;
  };
  drawNow: () => void;
};

// The page's own state, read when a callback runs.
export type FilterAdapterLate = {
  view: ReturnType<Page['view']>;
  pullsView: ReturnType<Page['pullsView']>;
};

// Writes to the page's own state.
export type FilterAdapterWrite = {
  held: Page['setHeld'];
  chips: Page['setChips'];
};

export function createFilterSurfacePage(
  wiring: FilterAdapterWiring,
  now: FilterAdapterNow,
  late: () => FilterAdapterLate,
  write: FilterAdapterWrite,
): Page {
  const { sharedState, sharedControls, boards } = wiring;
  const { leaving, empty, drawNow, ...rest } = now;
  return {
    ...rest,
    sharedState,
    toggles: wiring.toggles,
    picks: wiring.picks,
    applyPicks: wiring.applyPicks,
    bar: wiring.bar,
    syncPills: sharedControls.syncPills,
    updateSharedFilterOptions: wiring.updateSharedFilterOptions,
    prBoard: boards.prBoard,
    issueBoard: boards.issueBoard,
    renderBoth: boards.renderBoth,
    signal: leaving.signal,
    view: () => late().view,
    pullsView: () => late().pullsView,
    drawEmpty: (chips) => empty.draw(chips, sharedState, now.dashboard),
    setHeld: (held) => {
      write.held(held);
      drawNow();
    },
    setChips: (chips) => {
      write.chips(chips);
      drawNow();
    },
  };
}
