// The filter bar and its result bar: what is drawn for the rows in view.
import { resultBarSentence, resultBarText } from '#lib/result-bar.js';
import { focusFilterBar } from './bar-dom.js';
import { drawListControls } from './list-controls.js';
import type { PoolKey } from './matching.js';
import { offerFilterBar, searchOffered } from './offers.js';
import { filtersAreDefault as stateIsDefault } from './persistence.js';
import { groupingFor, type SharedFilterState } from './shared-filter-state.js';

export type FilterBarPage = {
  sharedState: SharedFilterState;
  pulls: () => boolean;
  settings: () => {
    settingsHideDependencyDashboard: boolean;
    settingsIgnoreTitles: boolean;
  };
  // Whether a snapshot has said how many rows there are.
  listKnown: () => boolean;
  rowsOnScreen: () => number;
  titlePool: (excluding: PoolKey) => unknown[];
  visibleCount: () => number;
  visibleRows: () => { forge: string; repo: string; milestone?: unknown }[];
  // What the count line counts: "pull request" or "issue".
  subject: () => Parameters<typeof resultBarText>[2];
  draftsButton: HTMLElement | null;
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

  // The sort and grouping selects, and the Created and Updated filters, are
  // drawn only while they have something to offer over the rows in view
  // (#4680). A set date filter stays so it can be undone, and a chosen sort
  // or grouping is kept for when the select is back. Focus a control held
  // moves to one still drawn.
  function syncListControls() {
    drawListControls(document, {
      rows: page.visibleCount(),
      visibleRows: page.visibleRows(),
      pulls: page.pulls(),
      saved: {
        sort: sharedState.view.sort || '',
        group: groupingFor(sharedState, page.pulls()),
      },
      focusFilterBar,
    });
  }

  // The title search hides over one row left by the other filters, unless it
  // holds text (#3823). Focus it held moves to the first control still drawn.
  function syncSearch() {
    const input = document.getElementById(
      'title-filter',
    ) as HTMLInputElement | null;
    const wrap = input?.closest<HTMLElement>('.search-wrap');
    if (!input || !wrap) return;
    const offered = searchOffered(page.titlePool('title').length, input.value);
    const hadFocus = document.activeElement === input;
    wrap.hidden = !offered;
    // The word beside the box on a wide screen goes with it (#5896).
    const label = wrap.previousElementSibling;
    if (label?.matches('.bar-label')) {
      (label as HTMLElement).hidden = !offered;
    }
    if (hadFocus && !offered) {
      focusFilterBar();
    }
  }

  // The bar and its sort controls show only for a list of two or more rows
  // before filters (#3670).
  function syncFilterBar() {
    // Until a snapshot has said how many rows there are, the bar is not drawn
    // (#4276): it comes in once the list is known to have two or more.
    if (!page.listKnown()) return;
    syncSearch();
    syncListControls();
    offerFilterBar(
      document.querySelector<HTMLElement>('.filter-bar'),
      page.rowsOnScreen(),
      // A pick, or Show drafts while it is offered (not dimmed), keeps the
      // bar over one row: the bar is where they are undone.
      filtersAreDefault() &&
        (!page.draftsButton || page.draftsButton.dataset.noMatch === 'true'),
    );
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
