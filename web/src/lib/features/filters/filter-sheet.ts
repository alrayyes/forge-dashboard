// ---- the Filters button: a sheet on phones (#828) ----
// On the five overview pages (a bar with the class `folds`) the button is
// drawn at every width, and above phone width it shows and hides the filters
// in place (#5896).
//
// Below 760px, or in a short window held sideways (#3406), the bar is a search row, one scrolling row of quick
// filters and chips for what's active. Everything else lives in a
// bottom sheet (a <dialog>): the controls move into it while it's open
// and back when it closes, so their ids and handlers are the ones they
// always had. Filters apply as you change them, and the sheet's "Show
// N results" says what you'd see, so a refresh can't disturb an edit.
// The page draws the elements; this finds them by id.

import {
  filtersPanelOpen,
  restoreFiltersPanel,
  setFiltersPanelOpen,
} from './filters-panel.js';

export type FilterSheetCounts = {
  // How many filters are on.
  filters: number;
  // Null when the page can't say (a list cut at a cap): the label drops N.
  results: number | null;
  // Nothing is picked, so there is nothing to clear.
  unfiltered: boolean;
};

// A null count (a list cut at a cap) can't be stated, so it is left out.
function showLabel(results: number | null) {
  if (results === null) return 'Show results';
  return results === 1 ? 'Show 1 result' : `Show ${results} results`;
}

export function createFilterSheet() {
  const phoneQuery = window.matchMedia(
    '(width <= 760px), (max-height: 440px) and (orientation: landscape)',
  );
  const filtersButton = document.getElementById(
    'filters-button',
  ) as HTMLButtonElement | null;
  const filterSheet = document.getElementById(
    'filter-sheet',
  ) as HTMLDialogElement | null;
  const filterControls = document.getElementById('filter-controls');
  const filterSheetBody = document.getElementById('filter-sheet-body');
  const filterSheetShow = document.getElementById(
    'filter-sheet-show',
  ) as HTMLButtonElement | null;
  const filterSheetClear = document.getElementById(
    'filter-sheet-clear',
  ) as HTMLButtonElement | null;
  const filterSheetCount = document.getElementById('filter-sheet-count');
  let filterControlsHome: {
    parent: HTMLElement;
    before: Node | null;
  } | null = null;

  function render({ filters, results, unfiltered }: FilterSheetCounts) {
    if (filtersButton)
      filtersButton.textContent =
        filters > 0 ? `Filters (${filters})` : 'Filters';
    if (filterSheetShow) filterSheetShow.textContent = showLabel(results);
    if (filterSheetClear) filterSheetClear.disabled = unfiltered;
    announce(results);
  }

  // The button's name changes with the count, but a button isn't
  // announced for that; the live region says it (#4076).
  // Written only when it differs: a rewrite of the same text can make
  // some screen readers say it again.
  function announce(results: number | null) {
    if (!filterSheetCount) return;
    if (results === null) {
      if (filterSheetCount.textContent) filterSheetCount.textContent = '';
      return;
    }
    const countText = results === 1 ? '1 result' : `${results} results`;
    if (filterSheetCount.textContent !== countText)
      filterSheetCount.textContent = countText;
  }

  const folds = !!filtersButton?.closest('.folds');

  // What the button does, and whether that is open, at this width.
  function describe() {
    if (!folds || !filtersButton) return;
    const phone = phoneQuery.matches;
    if (phone) filtersButton.setAttribute('aria-haspopup', 'dialog');
    else filtersButton.removeAttribute('aria-haspopup');
    filtersButton.setAttribute(
      'aria-controls',
      phone ? 'filter-sheet' : 'filter-controls',
    );
    const open = phone ? !!filterSheet?.open : filtersPanelOpen();
    filtersButton.setAttribute('aria-expanded', String(open));
  }
  if (folds) restoreFiltersPanel();
  describe();

  function press() {
    if (phoneQuery.matches) openSheet();
    else if (folds) {
      setFiltersPanelOpen(!filtersPanelOpen());
      describe();
    }
  }

  function openSheet() {
    if (!filterSheet || !filterControls) return;
    filterControlsHome = {
      parent: filterControls.parentElement as HTMLElement,
      before: filterControls.nextSibling,
    };
    filterSheetBody?.appendChild(filterControls);
    filterSheet.showModal();
    filtersButton?.setAttribute('aria-expanded', 'true');
  }

  // Closing, however it happens (Escape, the buttons, a tap on the
  // backdrop): the controls go home and focus returns to the button.
  filterSheet?.addEventListener('close', () => {
    if (filterControls && filterControlsHome)
      filterControlsHome.parent.insertBefore(
        filterControls,
        filterControlsHome.before,
      );
    filterControlsHome = null;
    filtersButton?.setAttribute('aria-expanded', 'false');
    describe();
    filtersButton?.focus();
  });
  filtersButton?.addEventListener('click', press);
  filterSheetShow?.addEventListener('click', () => filterSheet?.close());
  document
    .getElementById('filter-sheet-close')
    ?.addEventListener('click', () => filterSheet?.close());
  filterSheetClear?.addEventListener('click', () =>
    document.getElementById('clear-filters-button')?.click(),
  );
  filterSheet?.addEventListener('click', (e) => {
    // A tap on the backdrop (the dialog element itself, outside its box).
    if (e.target === filterSheet) filterSheet.close();
  });
  // Rotating or resizing past the breakpoint with the sheet open puts
  // the controls back in the bar.
  function onWiden() {
    if (!phoneQuery.matches && filterSheet?.open) filterSheet.close();
    describe();
  }
  phoneQuery.addEventListener('change', onWiden);

  // For a page that draws the sheet again: the window's own listener goes.
  const destroy = () => phoneQuery.removeEventListener('change', onWiden);

  return { render, destroy };
}
