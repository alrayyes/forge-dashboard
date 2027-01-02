// What the page wires for the choices a person makes on a pull request row and
// what redraws after them: hiding a row, the automatic update, the auto-merge
// choice, the board redraw and the record of a fix already asked for. It joins
// the hidden list, the rows, the open dialog and the locks, so the wiring sits
// here. Dashboard.svelte passes in what it has made; what is made after it (the
// board and the shared filters) is read when used. Moved out of startDashboard
// (#6994).

import { fixRequestedIn } from '#lib/data/behind-signals.js';
import type { PullRequestItem } from '#lib/data/wire.js';
import {
  createAutoMergeChoice,
  createAutoUpdate,
  readOnlyBecauseRateLimited,
  rebaseRequestedIn,
} from '#lib/features/actions/index.js';
import {
  type HiddenPulls,
  hideActionCellsIn,
  hideRow,
} from '#lib/features/hidden-pulls/index.js';
import { createBoardRedraw } from '#lib/features/rows/index.js';

type Connect = Parameters<HiddenPulls['connect']>;
type Context = NonNullable<Connect[2]>;
type Lock = Parameters<typeof readOnlyBecauseRateLimited>[0];

export type PullChoicesPage = {
  // Read once, when this is called: the page has made them already.
  hiddenPulls: Pick<HiddenPulls, 'connect' | 'hide'>;
  dashboard: { pulls: PullRequestItem[]; generatedAt: string | null };
  reads: { refreshBoard: Connect[0] };
  feed: NonNullable<Context['feed']> & { seq: number };
  prRows: NonNullable<Context['rows']> & {
    copies(): PullRequestItem[][];
    reconcile(): boolean;
  };
  feedback: { announce(message: string): void };
  boardDialog: {
    key(): string | null | undefined;
    redraw(): void;
    refresh(): void;
  };
  reruns: {
    hideFailures: Record<string, string>;
    autoUpdateFailures: Record<string, string>;
  };
  ids: { current(): string };
  locks: {
    proactiveActionLockReason(item: PullRequestItem): Lock;
  };
  keepFocusAcross: (draw: () => void) => void;
  openPullRequestReadOnly: (item: PullRequestItem, id: string) => unknown;
  isSettled: (item: PullRequestItem) => boolean;
  dependabotActionState: Parameters<typeof rebaseRequestedIn>[0];
  renovateRebaseState: Parameters<typeof rebaseRequestedIn>[1];
  updateRequested: (item: PullRequestItem) => boolean;
  // Read when used: the page makes them later, or they are its own state.
  detailsDialog: () => { close(): Promise<unknown> | undefined } | undefined;
  sharedState: () => ReturnType<NonNullable<Context['filters']>>;
  prBoard: () => { render(): void };
};

export function wirePullChoices(page: PullChoicesPage) {
  page.hiddenPulls.connect(
    page.reads.refreshBoard,
    (item, id) => page.openPullRequestReadOnly(item as PullRequestItem, id),
    {
      rows: page.prRows,
      feed: page.feed,
      filters: () => page.sharedState(),
    },
  );

  // ---- hide one pull request (#841) ----
  const doHidePullRequest = hideRow({
    hidden: page.hiddenPulls,
    dialogKey: () => page.boardDialog.key(),
    failures: page.reruns.hideFailures,
    announce: (message) => page.feedback.announce(message),
    close: () => page.detailsDialog()?.close(),
    redraw: () => renderPRBoard(),
  });

  const autoUpdate = createAutoUpdate({
    failures: page.reruns.autoUpdateFailures,
    seq: () => page.feed.seq,
    lists: () => [page.dashboard.pulls, ...page.prRows.copies()],
    refresh: () => page.reads.refreshBoard(),
    drawDialog: () => page.boardDialog.refresh(),
    redraw: () => redrawAccepted(),
    announce: (message) => page.feedback.announce(message),
    isSettled: (item) => page.isSettled(item),
    scope: () => page.ids.current(),
  });

  const { render: renderPRBoard, accepted: redrawAccepted } = createBoardRedraw(
    {
      reconcile: () => page.prRows.reconcile(),
      render: () => page.prBoard().render(),
      dialog: {
        redraw: () => page.boardDialog.redraw(),
        refresh: () => page.boardDialog.refresh(),
      },
      keepFocusAcross: page.keepFocusAcross,
    },
  );
  const autoMergeChoice = createAutoMergeChoice({
    generatedAt: () => page.dashboard.generatedAt,
    lists: () => [page.dashboard.pulls, ...page.prRows.copies()],
    redraw: redrawAccepted,
  });
  const hideActionCells = hideActionCellsIn<PullRequestItem>(
    (item) =>
      readOnlyBecauseRateLimited(page.locks.proactiveActionLockReason(item)),
    doHidePullRequest,
  );

  // A fix the row already asked for, so its own chip says it: a bot rebase
  // or an Update branch. The behind message and the fix button leave the
  // row, the chip is the one sign (#4022, #4532).
  const rebaseRequested = rebaseRequestedIn(
    page.dependabotActionState,
    page.renovateRebaseState,
  );
  const fixRequested = fixRequestedIn(rebaseRequested, page.updateRequested);
  return {
    renderPRBoard,
    redrawAccepted,
    autoUpdate,
    autoMergeChoice,
    hideActionCells,
    rebaseRequested,
    fixRequested,
  };
}
