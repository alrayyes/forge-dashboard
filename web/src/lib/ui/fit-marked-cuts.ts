// A search never leaves a match hidden (#8468): a cut title, milestone, branch,
// author name or milestone description whose marks all sit past the cut shows whole. It reads the layout, so it runs
// wherever the rows are fitted again.

const OPEN = 'data-open-cut';

function pastTheCut(box: Element, mark: Element) {
  const b = box.getBoundingClientRect();
  const m = mark.getBoundingClientRect();
  // By its middle: a mark's own box is taller than a tight line.
  if ((m.top + m.bottom) / 2 > b.bottom) return true;
  const cut =
    box.scrollWidth > box.clientWidth || box.scrollHeight > box.clientHeight;
  // The ellipsis takes the end of the last line.
  const lastLine = m.bottom > b.bottom - m.height / 2;
  const ellipsis =
    cut && lastLine ? Number.parseFloat(getComputedStyle(box).fontSize) : 0;
  return m.right > b.right - ellipsis + 1;
}

function hides(box: Element) {
  // The number starts its line, so it is never what a cut hides.
  const marks = [...box.querySelectorAll('mark')].filter(
    (mark) => !mark.closest('.num'),
  );
  return marks.length > 0 && marks.every((mark) => pastTheCut(box, mark));
}

export function fitMarkedCuts(list: HTMLElement) {
  for (const open of list.querySelectorAll(`[${OPEN}]`))
    open.removeAttribute(OPEN);
  const own = [
    ...list.querySelectorAll('.title-text, .author-name, .mile-desc'),
  ];
  // A chip is opened, not the name in it: a filled milestone chip draws its name
  // twice.
  const chips = [...list.querySelectorAll('.milestone-chip, .ref-chip')].filter(
    (chip) => {
      const name = chip.querySelector('.milestone-chip-name, .ref-chip-text');
      return name && hides(name);
    },
  );
  for (const cut of [...own.filter(hides), ...chips])
    cut.setAttribute(OPEN, '');
}
