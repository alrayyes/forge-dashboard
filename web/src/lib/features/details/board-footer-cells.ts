// The cells a row's details dialog footer is made of, in the order the
// board hands them to the dialog (#6994, #5182). The page owns each cell;
// this only picks which are drawn and gathers them.
import type { ActionName } from '#lib/allowed-actions.js';
import type { PullRequestItem, QueuedActionItem } from '#lib/data/wire.js';

type Cell = (item: PullRequestItem) => HTMLElement | null;

export type BoardFooterCellsPage = {
  // Null when the pull request offers no Merge.
  merge: Cell;
  // The Behind chip in the header carries Update branch now (#7280). Still
  // handed over until the page stops building it.
  updateBranch: Cell;
  dependabotRebase: Cell;
  hasAction: (item: PullRequestItem, action: ActionName) => boolean;
  dependabotRecreate: Cell;
  renovateRebase: Cell;
  cancelRenovateRebase: Cell;
  rerun: Cell;
  queueCell: Cell;
  // The queued action as the row draws it: none once its cancel was accepted.
  liveQueued: (
    queued: QueuedActionItem | null | undefined,
  ) => QueuedActionItem | null;
  cancelQueued: (
    item: PullRequestItem,
    queued: QueuedActionItem,
    text: string,
  ) => HTMLElement;
  verbs: Record<QueuedActionItem['action'], string>;
  hideCells: (item: PullRequestItem) => HTMLElement[];
};

export function createBoardFooterCells(page: BoardFooterCellsPage) {
  const named = (item: PullRequestItem): [ActionName, HTMLElement | null][] => [
    ['merge', page.merge(item)],
    ['dependabot_rebase', page.dependabotRebase(item)],
    [
      'dependabot_recreate',
      page.hasAction(item, 'dependabot_recreate')
        ? page.dependabotRecreate(item)
        : null,
    ],
    ['rerun_checks', page.rerun(item)],
  ];

  const extras = (item: PullRequestItem): HTMLElement[] => {
    const cells: HTMLElement[] = [];
    const queueCell = page.queueCell(item);
    if (queueCell) cells.push(queueCell);
    // An armed row's chip holds no Cancel for a queued action (#4971),
    // so the footer does.
    const q = page.liveQueued(item.queued);
    if (q && page.hasAction(item, 'cancel_auto_merge'))
      cells.push(
        page.cancelQueued(item, q, `Cancel queued ${page.verbs[q.action]}`),
      );
    return cells;
  };

  // What the ⋯ menu beside Close holds (#7282): the bot rebase, then a
  // divider, then Hide. A group with nothing in it is left out.
  const menu = (item: PullRequestItem): HTMLElement[][] => {
    const rebase = [
      page.renovateRebase(item),
      page.cancelRenovateRebase(item),
    ].filter((cell) => cell !== null);
    return [rebase, page.hideCells(item)].filter((group) => group.length > 0);
  };

  return { named, extras, menu };
}
