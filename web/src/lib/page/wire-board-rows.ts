// What the page wires for the rows its two lists show and hold back: the shown
// list, the newest one waiting and what the filters and the sort make of them.
// data/row-holds.ts has the rules; this joins them to the boards, the holds, the
// announcer and the open dialog, so the wiring sits here. Dashboard.svelte passes
// in what it has made; what is made after it (the boards, the holds, the folds,
// the announcer, the shared filters and the issue row parts) is read when used.
// Moved out of startDashboard (#6994).

import type { createBoardHolds } from '#lib/board-holds.js';
import type { DashboardStore } from '#lib/data/dashboard-store.svelte.js';
import { carriedOverLock } from '#lib/data/forge-lock.js';
import { createIssueRows, createPullRows } from '#lib/data/row-holds.js';
import type { Forge, IssueItem, PullRequestItem } from '#lib/data/wire.js';
import {
  type createBoardFactory,
  createLiveRows,
  type IssuePart,
} from '#lib/features/rows/index.js';
import type { FeedbackStore } from '#lib/feedback.js';
import * as Filters from '#lib/filters.js';
import type { LinkedPullRequest } from '#lib/linked-pull-requests.js';
import type { createListAnnouncer } from '#lib/page/list-announcer.js';
import type { wireBoards } from '#lib/page/wire-boards.js';
import { waitingListed } from '#lib/releases-state.svelte.js';

type BoardHolds = ReturnType<typeof createBoardHolds<PullRequestItem>>;
type Boards = ReturnType<typeof wireBoards>;
type Board = Pick<Boards['prBoard'], 'setItems' | 'replaceItems'>;

export type BoardRowsPage = {
  // Read once, when this is called: the page has made them already.
  dashboard: DashboardStore<Forge, PullRequestItem, IssueItem>;
  feedback: Pick<FeedbackStore, 'dropFailedFor'>;
  boardDialog: { refresh(): void };
  keepFocusAcross: (draw: () => void) => void;
  keepPlace: (draw: () => void) => void;
  issueList:
    | { replace(parts: IssuePart<LinkedPullRequest>[]): void }
    | undefined;
  // Read when used: the page makes them later, or they are its own state.
  view: () => string;
  paused: () => boolean;
  sharedState: () => Parameters<typeof createBoardFactory>[0]['sharedState'];
  prBoard: () => Board;
  issueBoard: () => Board;
  holds: () => Pick<
    BoardHolds,
    'offer' | 'pullsHeld' | 'issuesHeld' | 'freezes' | 'followDialog'
  >;
  rowFolds: () => { draw(): void };
  announcer: () => Pick<ReturnType<typeof createListAnnouncer>, 'listUpdated'>;
  issuePart: (item: IssueItem) => IssuePart<LinkedPullRequest>;
};

export function wireBoardRows(page: BoardRowsPage) {
  // The Releases page has its own filters and keeps the order served (#8065).
  const releases = () => page.view() === 'releases';
  const prRows = createPullRows<PullRequestItem>({
    sort: (items) =>
      releases()
        ? items
        : Filters.sortItems(items, page.sharedState().view.sort),
    listed: (item) => {
      if (releases()) return waitingListed(item);
      const state = page.sharedState();
      return Filters.matchesFilters(item, true, state.shared, state.pr);
    },
    draw: (keepPage) =>
      page.keepFocusAcross(() =>
        page.prBoard().setItems(prRows.shown.items, keepPage),
      ),
    adopt: () => page.prBoard().replaceItems(prRows.shown.items),
    announce: (diff) => {
      if (page.view() !== 'issues') page.announcer().listUpdated(diff);
    },
    offer: (change) => page.holds().offer(change),
    idle: () => page.rowFolds().draw(),
    paused: () => page.paused(),
    listHeld: () => page.holds().pullsHeld(),
    frozen: () => page.holds().freezes(),
    followDialog: (latest) => page.holds().followDialog(latest),
    dropFailures: (key) => page.feedback.dropFailedFor(key, ''),
    refreshDialogChrome: () => page.boardDialog.refresh(),
    ...createLiveRows().pulls,
    answering: (forge) =>
      carriedOverLock(page.dashboard.forges, forge) === null,
  });
  const prShown = prRows.shown;

  const issueRows = createIssueRows<IssueItem>({
    sort: (items) => Filters.sortItems(items, page.sharedState().view.sort),
    listed: (item) => {
      const state = page.sharedState();
      return Filters.matchesFilters(item, false, state.shared, state.issue);
    },
    draw: () =>
      page.keepPlace(() => page.issueBoard().setItems(issueShown.items, true)),
    drawFirst: () => page.issueBoard().setItems(issueShown.items, true),
    adopt: () => page.issueBoard().replaceItems(issueShown.items),
    announce: (diff) => page.announcer().listUpdated(diff),
    offer: (change) => page.holds().offer(change),
    idle: () => page.rowFolds().draw(),
    holds: () => page.holds().issuesHeld(),
    // Draws just these rows again, each where it stands.
    replaceRows: (items) =>
      page.issueList?.replace(items.map((item) => page.issuePart(item))),
    ...createLiveRows().issues,
  });
  const issueShown = issueRows.shown;

  return { prRows, prShown, issueRows, issueShown };
}
