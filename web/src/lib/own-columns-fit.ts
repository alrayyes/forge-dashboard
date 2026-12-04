// A wide-list row with an empty column is a grid of its own (#5126), so its
// tracks can't take their size from the other rows. This measures what the
// list needs and hands CSS two lengths, so those rows line up: the widest
// repository cell with its name whole, from every pull request row, and the
// widest CI status on one line, from the rows that are grids of their own
// (CSS marks them with --own-grid). CSS decides how much of each a row has
// room for.

export function fitOwnColumns(list: HTMLElement): void {
  const rows = '.row:not(.issue-row)';
  const names = Array.from(
    list.querySelectorAll<HTMLElement>(`${rows} .repo-name`),
    (name) => {
      const repo = name.parentElement?.getBoundingClientRect();
      if (!repo?.width) return 0;
      return name.getBoundingClientRect().left - repo.left + name.scrollWidth;
    },
  );
  const states = Array.from(list.querySelectorAll<HTMLElement>(rows))
    .filter((row) => getComputedStyle(row).getPropertyValue('--own-grid'))
    .flatMap((row) =>
      Array.from(row.querySelectorAll<HTMLElement>('.state-group')),
    );
  // All the writes, then all the reads, so the list is laid out once.
  for (const state of states) state.style.width = 'max-content';
  const widths = states.map((state) => state.getBoundingClientRect().width);
  for (const state of states) state.style.removeProperty('width');
  set(list, '--repo-need', names);
  set(list, '--ci-need', widths);
}

// A name's width is a whole number of pixels, rounded either way.
function set(list: HTMLElement, property: string, widths: number[]): void {
  const widest = Math.max(0, ...widths);
  const value = `${widest ? Math.ceil(widest) + 1 : 0}px`;
  if (list.style.getPropertyValue(property) !== value)
    list.style.setProperty(property, value);
}
