// On the one-line list an armed row's chip ends against Cancel, on the CI
// pill's line (#4971). Where it would lie over the CI pill or a flags pill, the
// chip and Cancel make a second line. Only the browser knows how wide the three
// are, so this measures them; CSS acts on the class.

const GAP = 4; // the cell's column gap
const WRAPS = 'status-cell-armed-wrap';

export function fitArmedChips(list: HTMLElement): void {
  // All the reads, then all the writes: one layout for the whole list. A chip's
  // place across the row is the same on either line, so nothing has to be reset
  // before measuring and the answer can't flip back and forth.
  const answers = Array.from(
    list.querySelectorAll<HTMLElement>('.status-cell-armed'),
    (cell) => ({ cell, wraps: wraps(cell) }),
  );
  for (const answer of answers)
    answer.cell.classList.toggle(WRAPS, answer.wraps);
}

function wraps(cell: HTMLElement): boolean {
  const chip = cell.querySelector(':scope > .wait-slot > .wait-chip');
  if (!chip) return false;
  const { left, width } = chip.getBoundingClientRect();
  if (width === 0) return false;
  // The flags slot is as wide as its track, so its pills are what count.
  const pills = cell.querySelectorAll('.ci-pill, .status-flags > *');
  return Array.from(pills).some((pill) => {
    const box = drawn(pill);
    return box.width > 0 && left < box.right + GAP - 0.5;
  });
}

// A CI pill reserves a column for its count whether or not it draws one, so an
// empty column is no pill: the chip may sit over it. With a count, the box is
// the whole pill.
function drawn(pill: Element): DOMRect {
  const box = pill.getBoundingClientRect();
  if (!pill.classList.contains('ci-pill')) return box;
  if (pill.querySelector('.ci-count')?.textContent?.trim()) return box;
  const track = pill.querySelector('.ci-track');

  return track ? track.getBoundingClientRect() : box;
}
