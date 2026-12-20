// What the page wires for the filters both boards share: the state, the
// server's copy of it, the choices the bar offers, the pills, segments and bar
// themselves. It joins the filters feature with the page, so the wiring sits
// here. Dashboard.svelte passes in what it has made; what is made later, or
// is the page's own state, comes as functions read when used, and what the
// inline code read once is read once here. Moved out of startDashboard (#6994).

import {
  createFilterBar,
  createOptionPools,
  createSharedControls,
  createSharedOptions,
  createToggles,
  focusFilterBar,
  loadServerCopy,
  reportDroppedPicks,
  restoreSharedControls,
} from '#lib/features/filters/index.js';
import { setQuickPill } from '#lib/filter-wiring.js';
import * as Filters from '#lib/filters.js';
import { SharedPicks } from '#lib/shared-picks.js';

type PoolsPage = Parameters<typeof createOptionPools>[0];
type BarPage = Parameters<typeof createFilterBar>[0];
type CopyPage = Parameters<typeof loadServerCopy>[0];

// A list's rows, as the page applies them.
type RowSource = {
  applyPending(wait: boolean): unknown;
};

export type SharedFiltersWiring = Pick<PoolsPage, 'withSettings'> &
  Pick<CopyPage, 'destroyed'> & {
    dashboard: {
      pulls: ReturnType<PoolsPage['snapshot']>;
      issues: ReturnType<PoolsPage['snapshot']>;
      repos: { get(key: string): { logoUrl?: string } | undefined };
      listKnown: ReturnType<BarPage['listKnown']>;
    } & ReturnType<BarPage['settings']>;
    // The page's own state, read when used.
    view: () => string;
    pullsView: () => boolean;
    loadingSubject: BarPage['subject'];
    // Made by the page already. The properties are read when used, except
    // draftsButton, which the bar takes once.
    reads: {
      draftsPreferenceArrived: CopyPage['draftsPreferenceArrived'];
      draftsButton: BarPage['draftsButton'];
    };
    feedback: { notify: Parameters<typeof reportDroppedPicks>[0] };
    prRows: RowSource;
    issueRows: RowSource;
    prShown: ReturnType<PoolsPage['onScreen']>;
    issueShown: ReturnType<PoolsPage['onScreen']>;
    // The board's counters, which the boards set when they draw.
    boardState: {
      visibleResultCount: number;
      visibleRows: ReturnType<BarPage['visibleRows']>;
    };
    // Made further down the page: read when used.
    renderBoth: () => void;
    resetBoards: () => void;
    syncAutoMerge: () => void;
    syncRefs: () => void;
  };

export function wireSharedFilters(page: SharedFiltersWiring) {
  const { dashboard, boardState } = page;
  // ---- shared filter state ----
  // One object for forge/repo/label/author/title/created/updated/
  // groupBy, applied to both boards at once, plus the two fields with
  // no equivalent on the other entity type (status,
  // hideDependencyDashboard). The store's pulls and issues are the pool
  // the shared bar's dynamic controls (repo/author/label/title) are
  // populated from — only the current page's own entity type (#1071), though a
  // picked filter still applies to both boards, so it carries over.
  const sharedState = Filters.loadState();
  const sayDroppedPicks = () =>
    reportDroppedPicks((t) => page.feedback.notify(t));
  sayDroppedPicks();
  // Drops held picks; filters in the address apply to this visit (#6196).
  Filters.startFilterVisit(sharedState, window.location.search);
  const sharedControls = createSharedControls({
    quickPills: () => toggles.syncQuickPills(),
    autoMerge: () => page.syncAutoMerge(),
    refs: () => page.syncRefs(),
    restore: () => restoreSharedControls(sharedState),
  });
  // Teardown leaves this page by the number it was entered with.
  const entered = Filters.currentPage();

  loadServerCopy({
    sharedState,
    destroyed: page.destroyed,
    restored: sharedControls.restored,
    sayDroppedPicks,
    draftsPreferenceArrived: () => page.reads.draftsPreferenceArrived(),
    applyPending: () => {
      page.prRows.applyPending(false);
      if (page.view() === 'issues') page.issueRows.applyPending(false);
    },
    updateOptions: () => updateSharedFilterOptions(false, true),
    syncControls: sharedControls.syncToState,
    renderBoth: () => page.renderBoth(),
  });

  // The Label filter's control, mounted once the shared bar exists.
  const picks = new SharedPicks(
    (key) => dashboard.repos.get(key)?.logoUrl,
    (from) => focusFilterBar(from),
  );

  // ---- the choices the bar offers, in features/filters ----
  const { itemsOnScreen, sharedPoolExcluding, pillPicks, forgePillPool } =
    createOptionPools({
      sharedState,
      view: () => page.view(),
      pulls: () => page.pullsView(),
      onScreen: () => (page.pullsView() ? page.prShown : page.issueShown),
      snapshot: () => (page.pullsView() ? dashboard.pulls : dashboard.issues),
      withSettings: page.withSettings,
    });
  const { offerTitles, updateSharedFilterOptions, applyPicks } =
    createSharedOptions({
      sharedState,
      itemsOnScreen,
      sharedPoolExcluding,
      pillPicks,
      forgePillPool,
      pulls: () => page.pullsView(),
      reconciling: () => !sharedControls.restored(),
      refreshPicks: (holdPicks) =>
        picks.refresh(
          sharedState,
          (key) => sharedPoolExcluding(key),
          holdPicks,
          !page.pullsView(),
        ),
      syncPills: () => toggles.syncQuickPills(),
      syncBar: () => bar.syncFilterBar(),
      resetBoards: () => page.resetBoards(),
      renderBoards: () => page.renderBoth(),
      announcePick: (key) => {
        const noun = page.view() === 'issues' ? 'issue' : 'pull request';
        const count = boardState.visibleResultCount;
        picks.announce(key, `${count} ${noun}${count === 1 ? '' : 's'}`);
      },
    });

  // ---- the pills, segments and bars, in features/filters ----
  const toggles = createToggles({
    pillPicks,
    setPill: (group, value) => setQuickPill(sharedState, group, value),
    resetBoards: () => page.resetBoards(),
    updateOptions: () => updateSharedFilterOptions(),
    save: () => Filters.saveState(sharedState),
    render: () => page.renderBoth(),
  });
  const bar = createFilterBar({
    sharedState,
    pulls: () => page.pullsView(),
    settings: () => dashboard,
    listKnown: () => dashboard.listKnown,
    rowsOnScreen: () => itemsOnScreen().length,
    titlePool: sharedPoolExcluding,
    visibleCount: () => boardState.visibleResultCount,
    visibleRows: () => boardState.visibleRows,
    subject: () => page.loadingSubject(),
    draftsButton: page.reads.draftsButton,
  });

  return {
    sharedState,
    sharedControls,
    page: entered,
    picks,
    applyPicks,
    offerTitles,
    updateSharedFilterOptions,
    toggles,
    bar,
  };
}
