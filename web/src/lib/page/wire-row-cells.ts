// What the page wires for drawing rows: the per-pull-request merge state, what
// reads it, the title hover, the row cells, the dialog footer's buttons and the
// two lists, in the order the inline code made them. The lists are found by id
// when this runs, and a page without one gets none. Dashboard.svelte passes in
// the locks and, as a function read at each draw, the list's sort. Moved out of
// startDashboard (#6994).

import type { ClosingIssue } from '#lib/closing-issues.js';
import { datedBy } from '#lib/data/activity.js';
import { detailsPrefetcher } from '#lib/data/details-cache.js';
import {
  createFooterButtons,
  createRowCells,
  mergePhaseReaders,
  relativeTime,
} from '#lib/features/rows/index.js';
import type { LinkedPullRequest } from '#lib/linked-pull-requests.js';
import type { wireActionFeedback } from '#lib/page/wire-action-feedback.js';
import { createTitleHover } from '#lib/ui/title-hover.js';

export type RowCellsPage = {
  locks: Pick<ReturnType<typeof wireActionFeedback>['locks'], 'lockableMap'>;
  // The list's sort, read at each draw: the date a row shows follows it (#5868).
  sort: () => Parameters<typeof datedBy>[0];
};

export function wireRowCells(page: RowCellsPage) {
  // mergeState persists per-PR merge-button UI state across renders: the
  // dashboard polls and pushes fresh snapshots that build every row's controls
  // anew, so a lock earned from a real permission, rate-limit or conflict
  // failure has to live outside the DOM node itself, or the next poll would
  // hand back a re-clickable button and undo the lock.
  const mergeState = page.locks.lockableMap();
  const { mergeBusy, isSettled } = mergePhaseReaders(mergeState);

  const titleHover = createTitleHover();
  const rowCells = createRowCells({
    ago: relativeTime,
    dated: () => datedBy(page.sort()),
    titleHover,
    prefetch: detailsPrefetcher,
  });
  // The row's own Merge, drawn into the details dialog's footer.
  const footerButtons = createFooterButtons();
  const pullContainer = document.getElementById('pr-rows');
  const pullList = pullContainer
    ? rowCells.pullList<ClosingIssue>(pullContainer)
    : undefined;
  const issueContainer = document.getElementById('issue-rows');
  const issueList = issueContainer
    ? rowCells.issueList<LinkedPullRequest>(issueContainer)
    : undefined;

  return {
    mergeState,
    mergeBusy,
    isSettled,
    titleHover,
    rowCells,
    footerButtons,
    pullList,
    issueList,
  };
}
