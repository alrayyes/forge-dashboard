// Which button a pull request's row draws (#5182): the action column's one
// control, Update branch, and the rebase that stays beside Merge.

import type { ActionName } from '#lib/data/allowed-actions.js';
import { findAction, primaryAction } from '#lib/data/allowed-actions.js';
import type {
  DependabotOffer,
  MergeOffer,
  RenovateOffer,
  UpdateBranchOffer,
} from '#lib/data/offers.js';
import type { PullRequestItem } from '#lib/data/wire.js';
import {
  conflictWarnsAlone,
  rebaseBesideMergeWanted,
  rerunOnRow,
  rowPrimaryAction,
  updateBranchBesidePrimary,
} from './row-values.js';

type MergeCell = HTMLElement | MergeOffer | null;
type Offer<T> = (pr: PullRequestItem) => T | null;

export function createRowActionCell(page: {
  mergeBusy: (pr: PullRequestItem) => boolean;
  isSettled: (pr: PullRequestItem) => boolean;
  /** The action the status block already draws a button for. */
  statusFix: (pr: PullRequestItem) => ActionName | null;
  dependabotOffer: Offer<DependabotOffer>;
  renovateRebase: Offer<RenovateOffer>;
  cancelRenovateRebase: Offer<RenovateOffer>;
  closeStepShown: (pr: PullRequestItem) => boolean;
  closeCell: Offer<HTMLElement>;
  updateBranchOffer: Offer<UpdateBranchOffer>;
  rerunCell: Offer<HTMLElement>;
}) {
  const dependabot = (pr: PullRequestItem) =>
    page.statusFix(pr) === 'dependabot_rebase'
      ? null
      : page.dependabotOffer(pr);

  // A Renovate rebase already requested through its box offers the cancel and
  // no request. A Rebase locked by runs held for approval keeps its place, so
  // the row still says what it is waiting on. Otherwise a locked Merge reads
  // as the row's only button.
  function noPrimary(pr: PullRequestItem, mergeCell: MergeCell) {
    if (findAction(pr, 'cancel_renovate_rebase'))
      return page.cancelRenovateRebase(pr);
    if (findAction(pr, 'dependabot_rebase')?.blocked) return dependabot(pr);
    return findAction(pr, 'merge')?.blocked && !waitsOnEarlierStep(pr)
      ? mergeCell
      : null;
  }

  // A step of a stack behind an earlier one has no Merge to show (#5879).
  const waitsOnEarlierStep = (pr: PullRequestItem) =>
    !!pr.stack && !!pr.stackedOn;

  // The row's action column: the primary action (the same one the footer
  // lists first), or, with no primary and Merge locked, the greyed Merge with
  // its reason. With neither, a primary Rerun failed is drawn, and else the
  // row has no action; the rest are in the pop-up. Update branch has its own
  // cell (#6481).
  function action(
    pr: PullRequestItem,
    settledRow: boolean,
    mergeCell: MergeCell,
  ): MergeCell | RenovateOffer | DependabotOffer {
    if (settledRow) return mergeCell;
    switch (rowPrimaryAction(pr)) {
      case 'merge':
        return mergeCell;
      case 'dependabot_rebase':
        return dependabot(pr);
      case 'renovate_rebase':
        return page.statusFix(pr) === 'renovate_rebase'
          ? null
          : page.renovateRebase(pr);
      case 'close':
        // The row draws a Close that is not yet asked, or refused, itself.
        return page.closeStepShown(pr) ? page.closeCell(pr) : null;
      case undefined:
        return (
          noPrimary(pr, mergeCell) ??
          (rerunOnRow(pr) ? page.rerunCell(pr) : null)
        );
      default:
        return null;
    }
  }

  // The bar's Update branch. It is the row's one control where the server
  // marks it primary. A behind pull request whose row button is something else
  // (Merge, or nothing) still draws the one the server lists, so the row
  // offers the cure instead of an Out of date chip and a gap (#3691).
  function updateBranch(pr: PullRequestItem): UpdateBranchOffer | null {
    const busy = page.mergeBusy(pr);
    const drawn =
      primaryAction(pr)?.action === 'update_branch'
        ? !conflictWarnsAlone(pr, busy)
        : updateBranchBesidePrimary(pr, busy);
    return drawn ? page.updateBranchOffer(pr) : null;
  }

  // A behind bot pull request the forge still calls mergeable has Merge as its
  // primary action, so the rebase would be left to the pop-up. It stays in the
  // row beside Merge, locked with its reason while one is already waiting, so
  // the row says what the pull request is waiting on.
  function beside(pr: PullRequestItem): RenovateOffer | DependabotOffer | null {
    const busy = { mergeBusy: page.mergeBusy(pr), settled: page.isSettled(pr) };
    if (!rebaseBesideMergeWanted(pr, busy)) return null;
    return (
      page.renovateRebase(pr) ??
      page.cancelRenovateRebase(pr) ??
      (findAction(pr, 'dependabot_rebase') ? page.dependabotOffer(pr) : null)
    );
  }

  // Whether the conflict's warning stands in for this row's button.
  function warnsAlone(pr: PullRequestItem): boolean {
    return conflictWarnsAlone(pr, page.mergeBusy(pr));
  }

  return { action, updateBranch, beside, conflictWarnsAlone: warnsAlone };
}
