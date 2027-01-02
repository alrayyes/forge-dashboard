// What the page wires onto the shared bar once its markup exists: the bar's own
// controls, the Label, Repo, Author and Milestone picks, the quick pills, the
// Auto-merge and refs segments, the title box's "/" key and clear button, and
// what is drawn around the lists for the filters that are on. Dashboard.svelte
// passes in the boards' effects, so this holds the order and none of the
// page's state.

import type { SharedFilterState } from '#lib/data/shared-filter-state.js';
import { setSegment, setSharedControl } from '#lib/filter-wiring.js';
import type { PickKey, SharedPicks } from '#lib/shared-picks.js';
import { wireClearBox } from '#lib/ui/clear-box.js';
import { focusTitleSearchOnSlash } from '#lib/ui/title-search-shortcut.js';
import { wireColumnFilters } from './column-filters.js';
import { createFilterChrome, type FilterChromePage } from './filter-chrome.js';
import { saveState } from './persistence.js';
import { createRefsSegment } from './refs-segment.js';
import type { createToggles } from './toggles.js';

export type FilterBarPage = {
  sharedState: SharedFilterState;
  pulls: () => boolean;
  toggles: Pick<
    ReturnType<typeof createToggles>,
    'pressPill' | 'syncQuickPills' | 'wireSegment'
  >;
  picks: SharedPicks;
  applyPicks: (key: PickKey, next: string[]) => void;
  resetPulls: () => void;
  resetIssues: () => void;
  // `typing` keeps the title suggestions for the next snapshot.
  updateOptions: (typing?: boolean) => void;
  renderBoth: () => void;
  // The chrome goes when this aborts.
  signal: AbortSignal;
  chrome: Omit<
    FilterChromePage,
    'sharedState' | 'pulls' | 'picks' | 'applyPicks'
  >;
};

function byId(id: string): HTMLElement | null {
  return document.getElementById(id);
}

export function wireFilterBar(page: FilterBarPage) {
  const { sharedState, toggles } = page;
  const resetBoth = () => {
    page.resetPulls();
    page.resetIssues();
  };

  wireColumnFilters({
    set: (col, value) => setSharedControl(sharedState, col, value),
    resetBoards: resetBoth,
    updateOptions: (typing) => page.updateOptions(typing),
    save: (col) => saveState(sharedState, col),
    render: page.renderBoth,
    typed: () => chrome.updateClearFiltersButton(),
  });

  page.picks.mount(
    {
      label: byId('shared-label-filter'),
      repo: byId('shared-repo-filter'),
      author: byId('shared-author-filter'),
      milestone: byId('shared-milestone-filter'),
    },
    page.applyPicks,
  );

  // Four groups of toggle buttons, one active per group, combined with AND.
  const pillsDrawn = () => {
    page.updateOptions();
    toggles.syncQuickPills();
  };
  toggles.syncQuickPills();

  // On and Off filter on what the forge says; the choice is the pull request
  // board's own, so it combines with a quick pill.
  const syncAutoMerge = toggles.wireSegment(
    'am-group',
    'am',
    () => sharedState.pr.autoMerge,
    (v) => {
      setSegment(sharedState, 'pr', 'autoMerge', v);
    },
    page.resetPulls,
  );
  // Pull requests: references (or closes) an issue or not. Issues: has a
  // referencing (or closing) pull request or not.
  const refsSegment = createRefsSegment({ sharedState, pulls: page.pulls });
  const syncRefs = toggles.wireSegment(
    'refs-group',
    'ref',
    refsSegment.get,
    refsSegment.set,
    resetBoth,
  );

  // Any, Can start or Blocked, on the Issues board (#8047).
  const syncBlocked = toggles.wireSegment(
    'blocked-group',
    'blocked',
    () => sharedState.issue.blocked,
    (v) => setSegment(sharedState, 'issue', 'blocked', v),
    page.resetIssues,
  );

  // Anyone or Outside contributors, on both pages (#8048).
  const syncFrom = toggles.wireSegment(
    'from-group',
    'from',
    () => sharedState.shared.from,
    (v) => setSegment(sharedState, 'shared', 'from', v),
    resetBoth,
  );

  // All or only the rows that need you, on both pages (#8877).
  const syncNeeds = toggles.wireSegment(
    'needs-group',
    'needs',
    () => sharedState.shared.needs,
    (v) => setSegment(sharedState, 'shared', 'needs', v),
    resetBoth,
  );

  const titleSearch = document.querySelector<HTMLInputElement>(
    '.filter-bar .col-filter[data-col="title"]',
  );
  const stopSlashShortcut = focusTitleSearchOnSlash(document, titleSearch);

  // Clear button and Escape empty the title box and nothing else (#4077). The
  // box's own input handler then resets just that filter.
  const titleClear = byId('title-filter-clear');
  if (titleSearch && titleClear) wireClearBox(titleSearch, titleClear);

  const chrome = createFilterChrome({
    ...page.chrome,
    sharedState,
    pulls: page.pulls,
    picks: page.picks,
    applyPicks: page.applyPicks,
  });
  page.signal.addEventListener('abort', chrome.destroy);

  return {
    chrome,
    pillClick: toggles.pressPill,
    pillsDrawn,
    syncAutoMerge,
    // Show, Refs and From are redrawn together: all follow the saved picks.
    syncRefs: () => {
      syncRefs();
      syncNeeds();
      syncFrom();
      syncBlocked();
    },
    stopSlashShortcut,
  };
}
