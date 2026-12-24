// A search never leaves a match hidden (#8468): a cut title or milestone name
// whose marks all sit past the cut shows whole. It reads the layout, so it runs
// wherever the rows are fitted again.

const OPEN = 'data-open-cut';

function pastTheCut(box: Element, mark: Element) {
  const b = box.getBoundingClientRect();
  const m = mark.getBoundingClientRect();
  if (m.bottom > b.bottom + 1) return true;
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
  const titles = [...list.querySelectorAll('.title-text')].filter(hides);
  // The filled chip draws its name twice, so the chip is opened, not the name.
  const chips = [...list.querySelectorAll('.milestone-chip')].filter((chip) => {
    const name = chip.querySelector('.milestone-chip-name');
    return name && hides(name);
  });
  for (const cut of [...titles, ...chips]) cut.setAttribute(OPEN, '');
}
