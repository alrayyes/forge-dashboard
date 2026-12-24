import type { PullRequestItem } from '#lib/data/wire.js';
import { createRowActionCell } from './row-action-cell.js';
import { createRowParts, type RowPartsPage } from './row-parts.js';

type CellPage = Parameters<typeof createRowActionCell>[0];

// What the page wires for what the lists draw for one item: the row's action
// cell and the pull request and issue parts built on it. The page passes
// everything it makes further up, and the state it owns as functions read when
// used. Moved out of startDashboard (#6994).
export type RowPartsWiring = Omit<
  RowPartsPage,
  | 'conflictWarnsAlone'
  | 'rowActionCell'
  | 'rebaseBesideMerge'
  | 'rowUpdateBranch'
> & {
  // The action the status block already draws a button for.
  rowUpdateBranchOffer: CellPage['updateBranchOffer'];
  statusFixName: CellPage['statusFix'];
  cancelRenovateRebase: CellPage['cancelRenovateRebase'];
  closeStepShown: CellPage['closeStepShown'];
  closeCell: CellPage['closeCell'];
  rerunCell: CellPage['rerunCell'];
};

export function wireRowParts(page: RowPartsWiring) {
  const rowCell = createRowActionCell({
    mergeBusy: page.mergeBusy,
    isSettled: (pr: PullRequestItem) => page.isSettled(pr),
    statusFix: (pr) => page.statusFixName(pr),
    dependabotOffer: (pr) => page.dependabotOffer(pr),
    renovateRebase: (pr) => page.rowRenovateRebase(pr),
    cancelRenovateRebase: (pr) => page.cancelRenovateRebase(pr),
    closeStepShown: (pr) => page.closeStepShown(pr),
    closeCell: (pr) => page.closeCell(pr),
    updateBranchOffer: (pr) => page.rowUpdateBranchOffer(pr),
    rerunCell: (pr) => page.rerunCell(pr),
  });
  return createRowParts({
    ...page,
    conflictWarnsAlone: rowCell.conflictWarnsAlone,
    rowActionCell: rowCell.action,
    rebaseBesideMerge: rowCell.beside,
    rowUpdateBranch: rowCell.updateBranch,
  });
}
