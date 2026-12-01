// A pull request row's nodes that move between its cells with the width of the
// list. On a list wide enough for the one-line row (#4502) the attribute chips
// and the status note sit under the title, so the status cell is three fixed
// slots. Anywhere else they stay in the status cell, where the narrower layouts
// have always had room for them. The same nodes move, so nothing in them is
// drawn again. Svelte drew them, and none is where it finds the start or end of
// what to take down: each is inside an element that stays, or alone in its own
// block. The band is appended after that end, so it goes with the discarded row.

export interface RowLayout {
  /** The list is wide enough for the one-line row. */
  oneLine: boolean;
  /** The row is a phone card. */
  phone: boolean;
}

/** Takes hold of a drawn row's moving nodes, before any of them has moved, and
 * hands back what puts them where a layout wants them. */
export function rowNotes(row: HTMLElement): (layout: RowLayout) => void {
  const find = (selector: string) => row.querySelector<HTMLElement>(selector);
  const titleCell = find(':scope > .title-cell') as HTMLElement;
  const statusCell = find('.status-cell') as HTMLElement;
  const ciSlot = find('.ci-slot') as HTMLElement;
  const waitSlot = find('.wait-slot') as HTMLElement;
  const cluster = find('.attr-cluster') as HTMLElement;
  const area = find('.status-area');
  // The stack chip and its note, where the row has them (#4775), and the band
  // that holds them and a stacked reason side by side above a phone, so the row
  // grows by one band and not two.
  const stack = find('.stack-info');
  const band = find(':scope > .stack-band');

  // The chips are under the title on the one-line row and on the phone card;
  // the status note only on the one-line row, since on a phone it stays below
  // the pills, on the side of the pill the waiting chip is on.
  return ({ oneLine, phone }) => {
    // The stack note is a sentence: on a wider screen it sits under the row
    // across its title and status tracks, where it reads at a measure of its
    // own instead of in the narrow title track. On a phone the title cell is as
    // wide as the card, so it stays there (#4775).
    const stackedArea =
      area?.classList.contains('status-area-stacked') ?? false;
    if (stack && band) {
      const focused = stack.contains(document.activeElement)
        ? (document.activeElement as HTMLElement)
        : null;
      if (phone) {
        titleCell.appendChild(stack);
        band.remove();
      } else {
        band.appendChild(stack);
        if (stackedArea && area) band.appendChild(area);
        row.appendChild(band);
      }
      focused?.focus();
    }
    if (oneLine || phone) titleCell.appendChild(cluster);
    else ciSlot.after(cluster);
    if (!area) return;
    if (stackedArea && band && !phone) return;
    if (oneLine) titleCell.appendChild(area);
    else statusCell.insertBefore(area, waitSlot);
  };
}
