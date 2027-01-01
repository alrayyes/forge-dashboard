// What Dashboard.svelte hands wireRowsFiltersBoards: the values it made before
// pass straight through, a method of an object it made is looked up when the
// callback runs, and what depends on its own state (`late`) or on the filter
// bar made after the boards (`after`) is read at each call. Moved out of
// startDashboard (#6994).

import type { RowsBoardsPage } from '#lib/page/wire-rows-filters-boards.js';

type Page<W> = RowsBoardsPage<W>;

// Each is replaced below by what `now`, `late` or `after` supplies.
type Replaced =
  | 'view'
  | 'pullsView'
  | 'loadingSubject'
  | 'paused'
  | 'syncAutoMerge'
  | 'syncRefs'
  | 'clearFiltersChanged'
  | 'refreshDialog'
  | 'openDetailsDialog'
  | 'statusFixName'
  | 'statusFixCell'
  | 'rowAutoUpdateOffer'
  | 'cancelRenovateRebase'
  | 'closeStepShown'
  | 'closeCell'
  | 'rerunCell';

// Made before the rows wiring, so read as values.
export type RowsAdapterNow<W> = Omit<Page<W>, Replaced> & {
  boardDialog: {
    refresh: Page<W>['refreshDialog'];
    open: Page<W>['openDetailsDialog'];
  };
  statusFix: {
    cell: Page<W>['statusFixCell'];
    name: Page<W>['statusFixName'];
  };
  autoUpdate: { rowOffer: Page<W>['rowAutoUpdateOffer'] };
  reruns: {
    cell: (pr: Parameters<Page<W>['rerunCell']>[0], live: boolean) => unknown;
  };
  cancelRenovateRebaseOffer: Page<W>['cancelRenovateRebase'];
  closeStepShown: Page<W>['closeStepShown'];
  closeActionCell: Page<W>['closeCell'];
};

// The page's own state, read when a callback runs.
export type RowsAdapterLate<W> = {
  view: ReturnType<Page<W>['view']>;
  pullsView: ReturnType<Page<W>['pullsView']>;
  loadingSubject: ReturnType<Page<W>['loadingSubject']>;
  paused: ReturnType<Page<W>['paused']>;
};

// Made after the boards; each is read when a callback runs.
export type RowsAdapterAfter<W> = {
  chrome: { updateClearFiltersButton: Page<W>['clearFiltersChanged'] };
  syncAutoMerge: Page<W>['syncAutoMerge'];
  syncRefs: Page<W>['syncRefs'];
};

export function createRowsBoardsPage<W>(
  now: RowsAdapterNow<W>,
  late: () => RowsAdapterLate<W>,
  after: () => RowsAdapterAfter<W>,
): Page<W> {
  const {
    boardDialog,
    statusFix,
    autoUpdate,
    reruns,
    cancelRenovateRebaseOffer,
    closeStepShown,
    closeActionCell,
    ...rest
  } = now;
  return {
    ...rest,
    statusFixCell: statusFix.cell,
    rowAutoUpdateOffer: autoUpdate.rowOffer,
    view: () => late().view,
    pullsView: () => late().pullsView,
    loadingSubject: () => late().loadingSubject,
    paused: () => late().paused,
    syncAutoMerge: () => after().syncAutoMerge(),
    syncRefs: () => after().syncRefs(),
    clearFiltersChanged: () => after().chrome.updateClearFiltersButton(),
    refreshDialog: () => boardDialog.refresh(),
    openDetailsDialog: (...args) => boardDialog.open(...args),
    statusFixName: (pr) => statusFix.name(pr),
    cancelRenovateRebase: (pr) => cancelRenovateRebaseOffer(pr),
    closeStepShown: (pr) => closeStepShown(pr),
    closeCell: (pr) => closeActionCell(pr),
    rerunCell: (pr) => reruns.cell(pr, true),
  } as Page<W>;
}
