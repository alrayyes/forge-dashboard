// What the page wires for what tells a person a list changed and what holds a
// list update back: the polite status line, the unlock watch and the board
// holds. It joins the rows, the open dialog and the shared filters, so the
// wiring sits here. Dashboard.svelte passes in what it has made; what is made
// after it (the shared filters and both boards) is read when used. Moved out of
// startDashboard (#6994).

import { createBoardHolds } from '#lib/board-holds.js';
import { prKey } from '#lib/data/pull-key.js';
import type { PullRequestItem } from '#lib/data/wire.js';
import { boardHoldsPage } from '#lib/features/rows/index.js';
import {
  createListAnnouncer,
  createUnlockWatch,
} from '#lib/page/list-announcer.js';

type HoldsPage = Parameters<typeof boardHoldsPage<PullRequestItem>>[0];

export type BoardHoldsPage = {
  // Read once, when this is called: the page has made them already.
  dashboard: { pulls: PullRequestItem[] };
  signal: AbortSignal;
  prRows: { reconcile(): boolean };
  issueRows: { reconcile(): boolean };
  boardDialog: {
    key(): string | null;
    closedKey(): string | undefined;
    setGone(gone: boolean): void;
  };
  dialogFollow: { follow(item: PullRequestItem): void };
  rowWaitOf: (item: PullRequestItem) => unknown;
  // Read when used: the page makes them later, or they are its own state.
  view: HoldsPage['view'];
  states: HoldsPage['states'];
  details: HoldsPage['details'];
  paused: HoldsPage['paused'];
  titleFilter: HoldsPage['titleFilter'];
  suggestTitles: HoldsPage['suggestTitles'];
  updateChoices: HoldsPage['updateChoices'];
  renderBoth: HoldsPage['renderBoth'];
};

export function wireBoardHolds(page: BoardHoldsPage) {
  const announcer = createListAnnouncer(
    document.getElementById('list-updates-status'),
  );
  page.signal.addEventListener('abort', announcer.destroy);
  const unlock = createUnlockWatch({
    unarmedWaits: (keys) =>
      new Set(
        page.dashboard.pulls
          .filter((p) => keys.has(prKey(p)) && page.rowWaitOf(p))
          .map(prKey),
      ),
    say: announcer.say,
  });

  // What holds a list update back, in board-holds.ts.
  const holds = createBoardHolds<PullRequestItem>(
    boardHoldsPage<PullRequestItem>({
      view: page.view,
      states: page.states,
      details: page.details,
      paused: page.paused,
      reconcile: {
        pulls: (): boolean => page.prRows.reconcile(),
        issues: (): boolean => page.issueRows.reconcile(),
      },
      titleFilter: page.titleFilter,
      suggestTitles: page.suggestTitles,
      updateChoices: page.updateChoices,
      renderBoth: page.renderBoth,
      dialog: {
        key: () => page.boardDialog.key(),
        closedKey: () => page.boardDialog.closedKey(),
        keyOf: prKey,
        gone: (gone) => page.boardDialog.setGone(gone),
        follow: (item) => page.dialogFollow.follow(item),
      },
    }),
  );
  return { announcer, unlock, holds };
}
