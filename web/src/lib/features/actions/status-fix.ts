// The button a status block offers to clear what it says (#5182): which action
// that is, and the cell that draws it on a row or in the dialog.

import type { ActionName } from '#lib/data/allowed-actions.js';
import { findAction, statusAction } from '#lib/data/allowed-actions.js';
import { showsBehindStatus } from '#lib/data/behind-signals.js';
import type { PullRequestItem } from '#lib/data/wire.js';

type Cell = (item: PullRequestItem) => HTMLElement | null;

export function createStatusFix(page: {
  /** The prefix of the ids being built: the dialog's, or none for a row. */
  scope: () => string;
  isSettled: (item: PullRequestItem) => boolean;
  /** The row's Dependabot control, drawn from an offer. */
  dependabotOffer: (item: PullRequestItem) => unknown;
  dependabotButton: (item: PullRequestItem) => HTMLElement | null;
  updateBranchCell: Cell;
  renovateRebaseCell: Cell;
}) {
  function dependabotCell(item: PullRequestItem): HTMLElement | null {
    return findAction(item, 'dependabot_rebase')
      ? page.dependabotButton(item)
      : null;
  }

  function cellFor(
    item: PullRequestItem,
    action: ActionName,
  ): HTMLElement | null {
    switch (action) {
      case 'update_branch':
        return page.updateBranchCell(item);
      case 'dependabot_rebase':
        return dependabotCell(item);
      case 'renovate_rebase':
        return page.renovateRebaseCell(item);
      default:
        return null;
    }
  }

  // The action the server says clears this pull request's status, or null.
  // A settled pull request has nothing left to fix. Only a name the page can
  // draw, and only while its button exists, so the row and the footer never
  // drop their copy for a button that isn't there.
  function name(item: PullRequestItem): ActionName | null {
    const action = statusAction(item);
    if (!action || page.isSettled(item)) return null;
    // Update branch is the action column's, never the block's (#6481).
    if (action === 'update_branch') return null;
    // A row draws no behind block, so it draws the button itself (#4578).
    if (!showsBehindStatus(item.status?.code, true)) return null;
    // The row draws Dependabot's control from an offer: there's no button.
    const drawn =
      action === 'dependabot_rebase' && page.scope() === ''
        ? page.dependabotOffer(item)
        : cellFor(item, action);
    return drawn ? action : null;
  }

  function cell(item: PullRequestItem): HTMLElement | null {
    const action = statusAction(item);
    return action && !page.isSettled(item) ? cellFor(item, action) : null;
  }

  return { name, cell, dependabotCell };
}
