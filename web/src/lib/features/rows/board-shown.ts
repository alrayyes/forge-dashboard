// What the page shows about a list once it is drawn: the empty and no-results
// states, the header count, and, for the list the page is on, the visible
// rows the filters, bulk actions and result bar read. Dashboard.svelte passes
// in the page's state, so this holds the order and none of the state.
import { renderShownCount } from '#lib/shown-count.js';
import type { Drawn } from './board.js';
import type { BoardItem } from './board-draw.js';

export type BoardShownPage = {
  // True on a pull request view.
  pullsView: () => boolean;
  view: () => string;
  // The rows the filters leave on the current view.
  setVisible: (rows: BoardItem[]) => void;
  setBulkRows: (rows: BoardItem[]) => void;
  refilterHidden: () => void;
  foldsDrawn: () => void;
  foldsWatch: (
    view: string,
    isPR: boolean,
    container: HTMLElement,
    items: BoardItem[],
  ) => void;
  updateBulkButtons: () => void;
  renderResultBar: (visible: number, total: number) => void;
};

export function createBoardShown(page: BoardShownPage) {
  return (
    { isPR, idPrefix, container, items, visible }: Drawn,
    setNoResults: (none: boolean) => void,
    emptyId: string,
  ) => {
    const emptyEl = document.getElementById(emptyId);
    if (emptyEl) emptyEl.hidden = items.length !== 0;
    setNoResults(visible.length === 0 && items.length !== 0);

    const onThisView = isPR === page.pullsView();
    if (onThisView) {
      page.setVisible(visible);
      page.setBulkRows(visible);
      page.refilterHidden();
      page.foldsDrawn();
      page.foldsWatch(page.view(), isPR, container, items);
      page.updateBulkButtons();
    }
    const count = document.getElementById(`${idPrefix}-count`);
    // Only the issues board still has a header count; the pull request
    // boards leave it to the result bar below (#4788).
    if (count) renderShownCount(count, visible.length, items.length);
    if (onThisView) page.renderResultBar(visible.length, items.length);
  };
}
