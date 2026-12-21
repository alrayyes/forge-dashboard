// The bar's group select, the sort select and the Clear filters button: what
// each does to the shared state and the order of the redraw after it.
// Dashboard.svelte passes in the boards' effects, so this holds the order and
// none of the page's state.
import { resetFilters, setGroupBy, setSort } from '#lib/filter-wiring.js';
import { FILTER_CONTROLS, focusFilterBar } from './bar-dom.js';
import type { SharedFilterState } from './shared-filter-state.js';

export type FilterControlsPage = {
  sharedState: SharedFilterState;
  pulls: () => boolean;
  // What Settings holds, which Clear filters keeps (#1630).
  settings: () => {
    hideDependencyDashboard: boolean;
    ignoreTitles: boolean;
  };
  // The quick pills and segments, redrawn from the state.
  syncPills: () => void;
  updateOptions: () => void;
  resetPages: () => void;
  save: () => void;
  renderBoth: () => void;
};

type Control = HTMLInputElement | HTMLSelectElement;

function byId<T extends HTMLElement>(id: string): T | null {
  return document.getElementById(id) as T | null;
}

export function wireFilterControls(page: FilterControlsPage) {
  const { sharedState } = page;
  const groupSelect = byId<HTMLSelectElement>('shared-group-select');
  groupSelect?.addEventListener('change', () => {
    setGroupBy(sharedState, groupSelect.value || '', page.pulls());
    page.resetPages();
    page.save();
    page.renderBoth();
  });

  // #710: the sort control. Applies any pending snapshot too, in the one
  // render, through the board's own user-change hook in resetPages.
  const sortSelect = byId<HTMLSelectElement>('pr-sort-select');
  if (sortSelect) sortSelect.value = sharedState.view.sort || '';
  sortSelect?.addEventListener('change', () => {
    setSort(sharedState, sortSelect.value);
    page.resetPages();
    page.save();
    page.renderBoth();
  });

  const clear = byId('clear-filters-button');
  clear?.addEventListener('click', () => {
    // The button is disabled once the filters are default, and a disabled
    // button can't hold focus, so a keyboard user who pressed it would lose
    // focus to the page.
    const hadFocus = document.activeElement === clear;
    const settings = page.settings();
    // Emptied in place: createBoard's own extraState closures captured
    // these objects at setup time.
    resetFilters(sharedState, settings);
    page.syncPills();

    for (const c of document.querySelectorAll<Control>(FILTER_CONTROLS)) {
      if (c instanceof HTMLInputElement && c.type === 'radio') {
        c.checked = c.value === '';
      } else {
        c.value = '';
      }
    }
    if (groupSelect) groupSelect.value = '';
    const hideDashboard = byId<HTMLInputElement>(
      'issue-hide-dependency-dashboard',
    );
    if (hideDashboard && !settings.hideDependencyDashboard)
      hideDashboard.checked = true;
    const hideRegex = byId<HTMLInputElement>('issue-hide-title-regex');
    if (hideRegex && !settings.ignoreTitles) hideRegex.value = '';

    page.updateOptions();
    page.resetPages();
    page.save();
    page.renderBoth();
    if (hadFocus && (clear as HTMLButtonElement).disabled) focusFilterBar();
  });
}
