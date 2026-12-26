// What the Releases page's header and filters share with the board that draws
// its open release pull requests (#8065): ReleasesBoard.svelte writes the
// filters and reads the rows, the pull request board reads the one and writes
// the other.

import {
  defaultFilters,
  type ReleaseFilters,
  type WaitingRow,
  waitingMatches,
} from './releases-view';

let filters = $state.raw<ReleaseFilters>(defaultFilters());
let waiting = $state.raw<readonly WaitingRow[]>([]);

export const releasesState = {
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
};

/** Whether an open release pull request stays under this page's filters. */
export const waitingListed = (row: WaitingRow) => waitingMatches(row, filters);
