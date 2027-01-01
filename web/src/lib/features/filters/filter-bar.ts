// The filter bar and its result bar: what is drawn for the rows in view.

import {
  groupingFor,
  type SharedFilterState,
} from '#lib/data/shared-filter-state.js';
import { focusFilterBar } from './bar-dom.js';
import { drawListControls } from './list-controls.js';
import { filtersAreDefault as stateIsDefault } from './persistence.js';
import { resultBarSentence, resultBarText } from './result-bar.js';

export type FilterBarPage = {
  sharedState: SharedFilterState;
  pulls: () => boolean;
  settings: () => {
    settingsHideDependencyDashboard: boolean;
    settingsIgnoreTitles: boolean;
  };
  // Whether a snapshot has said how many rows there are.
  listKnown: () => boolean;
  visibleCount: () => number;
  visibleRows: () => { forge: string; repo: string; milestone?: unknown }[];
  // What the count line counts: "pull request" or "issue".
  subject: () => Parameters<typeof resultBarText>[2];
};

export function createFilterBar(page: FilterBarPage) {
  const { sharedState } = page;

  // #354: Clear filters is disabled once nothing this page offers is picked.
  function filtersAreDefault(): boolean {
    return stateIsDefault(sharedState, {
      pullsView: page.pulls(),
      // Read by name: a spread skips the snapshot's reactive fields.
      settingsHideDependencyDashboard:
        page.settings().settingsHideDependencyDashboard,
      settingsIgnoreTitles: page.settings().settingsIgnoreTitles,
    });
  }

  // The options the sort and grouping selects offer over the rows in view
  // (#4680), and the Created and Updated filters while they have a range to
  // list (#8494).
  function syncListControls() {
    drawListControls(document, {
      visibleRows: page.visibleRows(),
      pulls: page.pulls(),
      saved: {
        sort: sharedState.view.sort || '',
        group: groupingFor(sharedState, page.pulls()),
      },
      focusFilterBar,
    });
  }

  // Every filter is drawn, however short the list (#6171).
  function syncFilterBar() {
    // Until a snapshot has said what there is, the bar is not drawn (#4276).
    if (!page.listKnown()) return;
    syncListControls();
    const bar = document.querySelector<HTMLElement>('.filter-bar');
    if (bar) bar.hidden = false;
  }

  // The result bar's count line and Filtered tag (#4288). The polite region
  // is written only when the sentence changes, and not for the first one, so
  // loading the page says nothing.
  function renderResultBar(shown: number, total: number) {
    const count = document.getElementById('result-count');
    const tag = document.getElementById('result-tag');
    const live = document.getElementById('result-live');
    if (!count) return;
    const filtered = !filtersAreDefault();
    const subject = page.subject();
    // Issues hides rows without being filtered (the Dependency Dashboard rule
    // is on by default), and this is the one count there, so it says so.
    const narrowed = filtered || (!page.pulls() && shown < total);
    const { number, rest } = resultBarText(shown, total, subject, narrowed);
    const strong = document.createElement('strong');
    strong.textContent = number;
    count.replaceChildren(strong, rest);
    if (tag) tag.hidden = !filtered;
    const sentence = resultBarSentence(shown, total, subject, narrowed);
    if (live) {
      const last = live.dataset.sentence;
      if (last !== undefined && last !== sentence) live.textContent = sentence;
      live.dataset.sentence = sentence;
    }
  }

  return { filtersAreDefault, syncFilterBar, renderResultBar };
}
