// What Dashboard.svelte hands wireSnapshotPage: the values made before it pass
// straight through, what the filters and boards wiring made comes from its
// result, and the page's own state is read when a snapshot is applied. Moved
// out of startDashboard (#6994).

import type { SnapshotWiring } from '#lib/page/wire-snapshot-page.js';

type Page = SnapshotWiring;

// What of wireRowsFiltersBoards' result a snapshot is applied to.
export type SnapshotAdapterWiring = {
  sharedControls: Page['sharedControls'];
  updateSharedFilterOptions: Page['updateSharedFilterOptions'];
  boards: Pick<Page, 'issueBoard' | 'renderBoth'>;
};

// Made before the snapshot page, so read as values.
export type SnapshotAdapterNow = Omit<
  Page,
  | 'kind'
  | 'paused'
  | 'issuesView'
  | 'sharedControls'
  | 'updateSharedFilterOptions'
  | 'issueBoard'
  | 'renderBoth'
>;

// The page's own state, read when a callback runs.
export type SnapshotAdapterLate = {
  viewKind: ReturnType<Page['kind']>;
  paused: ReturnType<Page['paused']>;
  view: string;
};

export function createSnapshotWiring(
  wiring: SnapshotAdapterWiring,
  now: SnapshotAdapterNow,
  late: () => SnapshotAdapterLate,
): Page {
  return {
    ...now,
    sharedControls: wiring.sharedControls,
    updateSharedFilterOptions: wiring.updateSharedFilterOptions,
    issueBoard: wiring.boards.issueBoard,
    renderBoth: wiring.boards.renderBoth,
    kind: () => late().viewKind,
    paused: () => late().paused,
    issuesView: () => late().view === 'issues',
  };
}
