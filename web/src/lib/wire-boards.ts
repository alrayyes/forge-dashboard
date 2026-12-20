// What the page wires for its two boards: the draw of both, what is done around
// and after one draw, the board each list gets, and the live control's pause
// toggle that reconciles what was held back. It joins the rows, the filters,
// the bulk actions, the hidden list and the dialog, so the wiring sits here.
// Dashboard.svelte passes in what it has made; the properties of those are
// read when a board draws, as the inline inputs were, and the page's own state
// comes as functions read when used. The board's counters are one object both
// sides share. Moved out of startDashboard (#6994).

import type { PullRequestItem } from '#lib/data/wire.js';
import {
  ALL_FIELDS,
  createAroundDraw,
  createBoardDraw,
  createBoardFactory,
  createBoardShown,
  createPauseToggle,
  createRenderBoth,
  type RowFields,
} from '#lib/features/rows/index.js';

type DrawLists = Parameters<typeof createBoardDraw>[0];
type FactoryPage = Parameters<typeof createBoardFactory>[0];
type ShownPage = Parameters<typeof createBoardShown>[0];
type AroundPage<W> = Parameters<typeof createAroundDraw<W>>[0];
type BoardItem = Parameters<ShownPage['setVisible']>[0][number];

// A list's rows, read when it draws.
type RowSource = {
  raw: readonly BoardItem[];
  applyPending(): unknown;
  reconcile(): unknown;
};

// What the boards set when they draw and the page's controls read when asked.
type BoardState = {
  // Placement the last resize measured, for rows built before the next one.
  oneLineKnown: boolean;
  // Rows the filters leave on the view, for "Show N results" (#828).
  visibleResultCount: number;
  // The rows, for controls over a spread of repos or forges (#4680).
  visibleRows: { forge: string; repo: string }[];
  // Fields each list leaves off its rows, set by its render (#5857).
  pullFields: RowFields;
  issueFields: RowFields;
};

export function createBoardState(): BoardState {
  return {
    oneLineKnown: false,
    visibleResultCount: 0,
    visibleRows: [],
    pullFields: ALL_FIELDS,
    issueFields: ALL_FIELDS,
  };
}

export type BoardsWiring<W> = Pick<
  DrawLists,
  'pullList' | 'issueList' | 'pullPart' | 'issuePart' | 'placeAllNotes'
> &
  Pick<
    FactoryPage,
    'sharedState' | 'dashboard' | 'withSettings' | 'pager' | 'choicesChanged'
  > &
  Pick<AroundPage<W>, 'unlock' | 'renderEarlierData'> & {
    state: BoardState;
    // The page's own state, read when used.
    view: () => string;
    pullsView: () => boolean;
    paused: () => boolean;
    setPaused: (paused: boolean) => void;
    // Made by the page already.
    onPhone: () => boolean;
    fitChips: AroundPage<W>['fitChips'];
    renderPRBoard: () => void;
    prRows: RowSource;
    issueRows: RowSource;
    bulkActions: {
      setRows(rows: PullRequestItem[]): void;
      draw(): void;
    };
    hiddenPulls: { refilter(visible: number): void };
    rowFolds: {
      drawn(): void;
      watchFor: ShownPage['foldsWatch'];
    };
    bar: { renderResultBar: ShownPage['renderResultBar'] };
    empty: { set(list: 'pr' | 'issue', none: boolean): void };
    announcer: { say: (message: string) => void };
    // Restarted when updates resume (the stream, the pipeline dialog).
    resume: Array<() => void>;
    // Read when a draw ends: the filter bar and the dialog are made later.
    clearFiltersChanged: () => void;
    refreshDialog: () => void;
  };

export function wireBoards<W>(page: BoardsWiring<W>) {
  const { state } = page;
  const renderBoth = createRenderBoth(page.renderPRBoard, () =>
    issueBoard.render(),
  );

  // Around one draw of the pull request list (#4971).
  const aroundDraw = createAroundDraw({
    unlock: page.unlock,
    fitChips: page.fitChips,
    renderEarlierData: page.renderEarlierData,
  });

  // What the page shows about a list once it is drawn.
  const boardShown = createBoardShown({
    pullsView: () => page.pullsView(),
    view: () => page.view(),
    setVisible: (rows) => {
      state.visibleResultCount = rows.length;
      state.visibleRows = rows;
    },
    setBulkRows: (rows) => page.bulkActions.setRows(rows as PullRequestItem[]),
    refilterHidden: () => page.hiddenPulls.refilter(state.visibleResultCount),
    foldsDrawn: () => page.rowFolds.drawn(),
    foldsWatch: (v, isPR, container, items) =>
      page.rowFolds.watchFor(v, isPR, container, items),
    updateBulkButtons: () => page.bulkActions.draw(),
    renderResultBar: (visible, total) =>
      page.bar.renderResultBar(visible, total),
  });

  const createBoard = createBoardFactory({
    ...createBoardDraw({
      pullList: page.pullList,
      issueList: page.issueList,
      pullPart: page.pullPart,
      issuePart: page.issuePart,
      placeAllNotes: page.placeAllNotes,
      layout: () => ({ oneLine: state.oneLineKnown, phone: page.onPhone() }),
    }),
    sharedState: page.sharedState,
    dashboard: page.dashboard,
    view: () => page.view(),
    served: (isPR) => (isPR ? page.prRows.raw : page.issueRows.raw),
    withSettings: page.withSettings,
    setFields: (isPR, fields) => {
      if (isPR) state.pullFields = fields;
      else state.issueFields = fields;
    },
    fields: (isPR) => (isPR ? state.pullFields : state.issueFields),
    pager: page.pager,
    aroundDraw,
    shown: boardShown,
    // Every state change this app makes ends in a render() on one or both
    // boards, so this stays the one place the Clear filters button's
    // disabled state can go stale. The open details dialog follows its pull
    // request's row.
    drawn: (isPR) => {
      page.clearFiltersChanged();
      if (isPR) page.refreshDialog();
    },
    choicesChanged: page.choicesChanged,
  });

  const prBoard = createBoard(
    'pr-rows',
    'pr-empty',
    (none) => page.empty.set('pr', none),
    true,
    'pr',
    page.sharedState.pr,
    () => page.prRows.applyPending(),
  );
  const issueBoard = createBoard(
    'issue-rows',
    'issue-empty',
    (none) => page.empty.set('issue', none),
    false,
    'issue',
    page.sharedState.issue,
    () => page.issueRows.applyPending(),
  );

  const togglePause = createPauseToggle({
    paused: () => page.paused(),
    setPaused: (paused) => page.setPaused(paused),
    say: page.announcer.say,
    resume: page.resume,
    view: () => page.view(),
    reconcilePulls: () => page.prRows.reconcile(),
    reconcileIssues: () => page.issueRows.reconcile(),
  });

  return { renderBoth, prBoard, issueBoard, togglePause };
}
