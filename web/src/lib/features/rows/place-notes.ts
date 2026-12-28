// A pull request row's nodes that move between its cells with the width of the
// list. On a list wide enough for the one-line row (#4502) the attribute chips
// and the status note sit under the title, so the status cell is three fixed
// slots. Anywhere else they stay in the status cell, where the narrower layouts
// have always had room for them. The same nodes move, so nothing in them is
// drawn again. Svelte drew them, and none is where it finds the start or end of
// what to take down: each is inside an element that stays, or alone in its own
// block. Before a kept row is drawn again they all go back, so that what Svelte
// takes down or adds is where it left it.

export interface RowLayout {
  /** The list is wide enough for the one-line row. */
  oneLine: boolean;
  /** The row is a phone card. */
  phone: boolean;
}

export interface RowNotes {
  /** Puts the nodes where `layout` wants them. */
  (layout: RowLayout): void;
  /** Puts them back where Svelte drew them, ahead of a new draw. */
  restore(): void;
}

/** Takes hold of a drawn row's moving nodes, before any of them has moved. */
export function rowNotes(row: HTMLElement): RowNotes {
  const find = (selector: string) => row.querySelector<HTMLElement>(selector);
  const titleCell = find(':scope > .title-cell') as HTMLElement;
  const statusCell = find('.status-cell') as HTMLElement;
  const ciSlot = find('.ci-slot') as HTMLElement;
  const waitSlot = find('.wait-slot') as HTMLElement;
  const cluster = find('.attr-cluster') as HTMLElement;
  const area = find('.status-area');

  // The status note is under the title only on the one-line row, since on a
  // phone it stays below the pills, on the side of the pill the waiting chip
  // is on.
  function placeArea({ oneLine }: RowLayout) {
    if (!area) return;
    if (oneLine) titleCell.appendChild(area);
    else statusCell.insertBefore(area, waitSlot);
  }

  // The chips are under the title on the one-line row and on the phone card.
  function place(layout: RowLayout) {
    if (layout.oneLine || layout.phone) titleCell.appendChild(cluster);
    else ciSlot.after(cluster);
    placeArea(layout);
  }

  // A node already where it was drawn is left alone, and so is its focus.
  function restore() {
    if (cluster.parentElement !== ciSlot.parentElement) ciSlot.after(cluster);
    if (area && area.parentElement !== statusCell)
      statusCell.insertBefore(area, waitSlot);
  }

  return Object.assign(place, { restore });
}
