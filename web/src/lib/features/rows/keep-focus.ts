// A keyed list keeps a row's element across a draw, but moving a row takes the
// focus off what is in it, and a row that joins or leaves a stack is drawn
// anew. This puts the focus back (#5182).

/** The row drawn anew for the one `held` was in, and in it what `held` was:
 * the row itself, or a link, which has no id, by where it goes. */
function inRowDrawnAnew(
  list: HTMLElement,
  rowKey: string,
  held: HTMLElement,
): HTMLElement | undefined {
  const row = list.querySelector<HTMLElement>(
    `.row[data-pr-key="${CSS.escape(rowKey)}"]`,
  );
  if (!row) return;
  if (held.classList.contains('row')) return row;
  if (!(held instanceof HTMLAnchorElement)) return;
  return [...row.querySelectorAll('a')].find(
    (a) =>
      a.className === held.className &&
      a.getAttribute('href') === held.getAttribute('href') &&
      !a.closest('[hidden]'),
  );
}

/** Runs `draw`, and should it drop the focus that was in `list`, gives it back
 * to the same element, or to its like where that was drawn anew. Focus that
 * `draw` put elsewhere stays there. */
export function keepingFocus(list: HTMLElement, draw: () => void): void {
  const held = document.activeElement;
  if (!(held instanceof HTMLElement) || !list.contains(held)) {
    draw();
    return;
  }
  // Read now: a row that is taken down may not say it afterwards.
  const rowKey = held.closest<HTMLElement>('.row')?.dataset.prKey;
  draw();
  if (document.activeElement && document.activeElement !== document.body)
    return;
  let now: HTMLElement | null | undefined = held;
  if (!list.contains(held)) {
    now = held.id
      ? list.querySelector<HTMLElement>(`#${CSS.escape(held.id)}`)
      : rowKey
        ? inRowDrawnAnew(list, rowKey, held)
        : undefined;
  }
  now?.focus({ preventScroll: true });
}
