// A wide-list row with an empty column is a grid of its own (#5126), so its
// tracks can't take their size from the other rows. This measures the one
// length the list needs and hands it to CSS, so those rows line up: the widest
// repository cell with its name whole, from every pull request row. CSS
// decides how much of it a row has room for. The CI track needs no measure:
// the pill has one width in every state.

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
  set(list, '--repo-need', names);
}

// A name's width is a whole number of pixels, rounded either way.
function set(list: HTMLElement, property: string, widths: number[]): void {
  const widest = Math.max(0, ...widths);
  const value = `${widest ? Math.ceil(widest) + 1 : 0}px`;
  if (list.style.getPropertyValue(property) !== value)
    list.style.setProperty(property, value);
}
