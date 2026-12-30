// What the Releases page's header, title and filters share with the board that draws
// its open release pull requests (#8065): ReleasesBoard.svelte writes the
// filters and reads the rows, the pull request board reads the one and writes
// the other.

import {
  defaultFilters,
  type ReleaseFilters,
  type ReleaseTab,
  type WaitingRow,
  waitingMatches,
} from './releases-view';

let filters = $state.raw<ReleaseFilters>(defaultFilters());
let waiting = $state.raw<readonly WaitingRow[]>([]);
let tab = $state<ReleaseTab>('waiting');
const refreshed = new Set<() => void>();

export const releasesState = {
  /** The tab shown, which names the page. */
  get tab() {
    return tab;
  },
  set tab(next: ReleaseTab) {
    tab = next;
  },
  /** The Waiting tab's filters. */
  get filters() {
    return filters;
  },
  set filters(next: ReleaseFilters) {
    filters = next;
  },
  /** Every open release pull request, filtered or not. */
  get waiting() {
    return waiting;
  },
  set waiting(rows: readonly WaitingRow[]) {
    waiting = rows;
  },
  /** Refresh now has had its answer: the published list reads again. */
  refreshed() {
    for (const again of refreshed) again();
  },
  /** Calls back on each, until the returned stop is called. */
  onRefreshed(again: () => void) {
    refreshed.add(again);
    return () => {
      refreshed.delete(again);
    };
  },
};

/** Whether an open release pull request stays under this page's filters. */
export const waitingListed = (row: WaitingRow) => waitingMatches(row, filters);
