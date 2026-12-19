// What the page wires for the details dialog on a row the board lists: the cells
// of its footer, the dialog itself, its header, the rerun requests behind its
// button and the follower that keeps an open dialog in step with the snapshot,
// and which of them opens, redraws or reloads which. Dashboard.svelte passes in
// the rest as functions read when used, because the row builders, the waits and
// the actions are made around it. Moved out of initDashboard (#6994).

import type { PullRequestItem } from '#lib/data/wire.js';
import { createDialogFollow } from '#lib/dialog-follow.js';
import { createRerunRun } from '#lib/features/actions/index.js';
import {
  createBoardDialog,
  createBoardFooterCells,
  createFollowing,
} from '#lib/features/details/index.js';
import { conflictShown, createDialogHeader } from '#lib/features/rows/index.js';
import type PullRequestDetailsDialog from '#lib/PullRequestDetailsDialog.svelte';
import { createHeaderParts } from '#lib/ui/drawn-parts.js';

type FooterCellsPage = Parameters<typeof createBoardFooterCells>[0];
type BoardDialogPage = Parameters<typeof createBoardDialog>[0];
type DialogHeaderPage = Parameters<typeof createDialogHeader>[0];
type RerunRunPage = Parameters<typeof createRerunRun>[0];
type FollowingPage = Parameters<typeof createFollowing>[0];

export type DetailsDialogPage = {
  // The open dialog's component, which the page binds once it is drawn.
  dialog: () => PullRequestDetailsDialog | undefined;
  // Each factory's own inputs, less what this module wires between them.
  footerCells: Omit<FooterCellsPage, 'rerun'>;
  boardDialog: Omit<
    BoardDialogPage,
    | 'dialog'
    | 'detailsStatus'
    | 'drawClosedChips'
    | 'opened'
    | 'chrome'
    | 'footer'
  > & {
    chrome: Omit<
      BoardDialogPage['chrome'],
      'status' | 'ownFailureLines' | 'armedWords' | 'conflict'
    >;
    footer: Omit<BoardDialogPage['footer'], 'named' | 'extras' | 'menu'>;
  };
  header: Omit<DialogHeaderPage, 'parts' | 'related'>;
  reruns: RerunRunPage;
  following: Omit<
    FollowingPage,
    | 'dialog'
    | 'openBoard'
    | 'leaveBoardDialog'
    | 'escapeBoard'
    | 'detailsStatus'
    | 'headerParts'
  >;
};

export function wireDetailsDialog(page: DetailsDialogPage) {
  // Which cells the dialog's footer holds; each is made further down.
  const footerCells = createBoardFooterCells({
    ...page.footerCells,
    rerun: (item) => reruns.cell(item),
  });
  // The dialog on a row the board lists. Everything it needs is read when it is
  // used: much of it is made further down.
  const boardDialog = createBoardDialog({
    ...page.boardDialog,
    dialog: page.dialog,
    detailsStatus: (item) => detailsStatus(item),
    drawClosedChips: (host) =>
      headerParts.drawChips(host, [{ label: 'Closed' }]),
    opened: (item, triggerId) => {
      following.boardOpened(triggerId);
      dialogFollow.opened(item);
    },
    chrome: {
      ...page.boardDialog.chrome,
      status: (item) => dialogStatus(item),
      armedWords: (item) => armedWords(item),
      ownFailureLines: (item) => reruns.failureLines(item),
      conflict: (item) =>
        conflictShown(item)
          ? {
              base: item.baseBranch?.trim() || 'the base branch',
              files: item.conflictFiles ?? [],
            }
          : null,
    },
    footer: {
      ...page.boardDialog.footer,
      ...footerCells,
    },
  });

  const dialogFollow = createDialogFollow<PullRequestItem>({
    reload: () => page.dialog()?.reload(),
    redraw: (item) => page.dialog()?.setStatus(detailsStatus(item)),
  });
  // What the details header draws with components.
  const headerParts = createHeaderParts();

  const dialogHeader = createDialogHeader({
    ...page.header,
    parts: headerParts,
    related: (item) => following.relatedBand(item),
  });
  const { detailsStatus, dialogStatus, armedWords } = dialogHeader;

  const reruns = createRerunRun(page.reruns);

  // An issue opens the same dialog as a pull request. Its footer carries the
  // issue actions (issueActions, in features/details), not the board's. The
  // board's dialog state stays null, so a poll neither redraws its footer nor
  // reloads it.
  const following = createFollowing({
    ...page.following,
    dialog: page.dialog,
    openBoard: (...args) => boardDialog.open(...args),
    leaveBoardDialog: () => {
      boardDialog.leave();
    },
    escapeBoard: () => boardDialog.escape(),
    detailsStatus: (item) => detailsStatus(item),
    headerParts,
  });

  return {
    boardDialog,
    dialogFollow,
    headerParts,
    dialogHeader,
    reruns,
    following,
  };
}
