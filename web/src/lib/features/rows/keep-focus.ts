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

const keyOf = (row: HTMLElement) => row.dataset.prKey ?? row.dataset.issueKey;

/** Where focus goes when its row left the list: the title of the next row that
 * stays, else of the one before it, else the list itself, which a screen
 * reader hears named (#5604). */
function afterRowLeft(
  list: HTMLElement,
  order: (string | undefined)[],
  at: number,
) {
  const gone = order[at];
  const rows = new Map<string | undefined, HTMLElement>();
  for (const row of list.querySelectorAll<HTMLElement>('.row'))
    if (!rows.has(keyOf(row))) rows.set(keyOf(row), row);
  // A row drawn anew is not gone; its own controls find the focus again.
  if (rows.has(gone)) return;
  const stays = (keys: (string | undefined)[]) =>
    keys.map((key) => rows.get(key)).find((row) => row !== undefined);
  const row = stays(order.slice(at + 1)) ?? stays(order.slice(0, at).reverse());
  const title = row?.querySelector<HTMLElement>(
    "button[id^='details-trigger-']",
  );
  if (title) return title.focus({ preventScroll: true });
  list.tabIndex = -1;
  list.setAttribute('role', 'group');
  list.setAttribute(
    'aria-label',
    list.id === 'issue-rows' ? 'Issues' : 'Pull requests',
  );
  list.focus({ preventScroll: true });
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
  const heldRow = held.closest<HTMLElement>('.row');
  const rowKey = heldRow?.dataset.prKey;
  const order = [...list.querySelectorAll<HTMLElement>('.row')].map(keyOf);
  const at = heldRow ? order.indexOf(keyOf(heldRow)) : -1;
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
  if (now) now.focus({ preventScroll: true });
  else if (heldRow && at >= 0 && !list.contains(heldRow))
    afterRowLeft(list, order, at);
}
