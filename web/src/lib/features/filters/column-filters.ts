// The shared bar's own controls (forge, group-by, repo, title, author, label,
// created, updated). They apply to both boards at once, so one wiring loop
// serves the page, not one per board.

import { createMarkFlash } from '../../mark-flash.js';
import { createSearchPause } from '../../search-pause.js';

export type ColumnFiltersPage = {
  // The control's new value, stored under its column.
  set: (col: string, value: string) => void;
  resetBoards: () => void;
  // Rebuild the choices; `typing` keeps the title suggestions for the next
  // snapshot.
  updateOptions: (typing?: boolean) => void;
  save: (col: string) => void;
  render: () => void;
  // What can't wait for the pause: the controls that only say whether
  // anything is filtered.
  typed: () => void;
};

export function wireColumnFilters(page: ColumnFiltersPage): void {
  for (const c of document.querySelectorAll<
    HTMLInputElement | HTMLSelectElement
  >('.filter-bar .col-filter')) {
    if (c.dataset.col === 'title') wireSearch(c, page);
    else wirePick(c, page);
  }
}

// The title box's text is stored and saved letter by letter; the boards follow
// after a pause, or at once on Enter or an emptied box (#8710).
function wireSearch(
  box: HTMLInputElement | HTMLSelectElement,
  page: ColumnFiltersPage,
): void {
  const flashMarks = createMarkFlash();
  // Title only suggests: the choices follow it as it is typed, and the
  // suggestions are rebuilt on the next snapshot.
  const pause = createSearchPause(() => {
    page.resetBoards();
    page.updateOptions(true);
    page.render();
  });
  box.addEventListener('input', () => {
    const value = box.value.trim().toLowerCase();
    page.set('title', value);
    // saveState debounces the server's copy of the title itself.
    page.save('title');
    page.typed();
    pause.typed(value);
  });
  box.addEventListener('input', flashMarks);
  box.addEventListener('change', pause.flush);
}

function wirePick(
  c: HTMLInputElement | HTMLSelectElement,
  page: ColumnFiltersPage,
): void {
  const apply = () => {
    const col = c.dataset.col ?? '';
    const value =
      c instanceof HTMLInputElement && c.type === 'radio'
        ? c.value
        : c.value.trim().toLowerCase();
    page.set(col, value);
    page.resetBoards();
    // Repo, Author and Label options (and "Group by forge") are scoped to
    // the other active shared facets (leave-one-out, #550), so a change to
    // Forge, which narrows all three unconditionally, or to Created or
    // Updated has to re-narrow them right away rather than waiting for the
    // next poll (#112, #1427).
    if (col === 'forge' || col === 'created' || col === 'updated')
      page.updateOptions();
    page.save(col);
    page.render();
  };
  // A select fires input and then change. Applying on input would redraw the
  // value shared by every result in between, and change would then read that
  // and save it as a pick (#8585).
  if (!(c instanceof HTMLSelectElement)) c.addEventListener('input', apply);
  c.addEventListener('change', apply);
}
