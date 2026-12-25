// The shared bar's own controls (forge, group-by, repo, title, author, label,
// created, updated). They apply to both boards at once, so one wiring loop
// serves the page, not one per board.

import { createMarkFlash } from '../../mark-flash.js';

export type ColumnFiltersPage = {
  // The control's new value, stored under its column.
  set: (col: string, value: string) => void;
  resetBoards: () => void;
  // Rebuild the choices; `typing` keeps the title suggestions for the next
  // snapshot.
  updateOptions: (typing?: boolean) => void;
  save: (col: string) => void;
  render: () => void;
};

export function wireColumnFilters(page: ColumnFiltersPage): void {
  const flashMarks = createMarkFlash();
  for (const c of document.querySelectorAll<
    HTMLInputElement | HTMLSelectElement
  >('.filter-bar .col-filter')) {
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
      // next poll (#112, #1427). Title is debounced free text and only
      // suggests: the choices follow it as it is typed, and the suggestions
      // are rebuilt on the next snapshot.
      if (col === 'forge' || col === 'created' || col === 'updated')
        page.updateOptions();
      else if (col === 'title') page.updateOptions(true);
      // Only Title fires on 'input' per keystroke; every other control only
      // fires on 'change', a discrete pick, so passing col unconditionally is
      // safe: saveState itself only debounces when it's 'title'.
      page.save(col);
      page.render();
    };
    // A select fires input and then change. Applying on input would redraw the
    // value shared by every result in between, and change would then read that
    // and save it as a pick (#8585).
    if (!(c instanceof HTMLSelectElement)) c.addEventListener('input', apply);
    if (c.dataset.col === 'title') c.addEventListener('input', flashMarks);
    c.addEventListener('change', apply);
  }
}
