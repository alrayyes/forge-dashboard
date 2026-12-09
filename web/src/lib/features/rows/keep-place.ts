// Keeping the reader's place while the lists are drawn again: neither the
// scroll position nor the focus may move under them.

import { captureScrollAnchor, rowKeyOf, type ScrollAnchor } from './row-dom.js';

export function createKeepPlace(
  // The page has just scrolled itself to here.
  scrolledTo: (y: number) => void,
) {
  // Draws without the reader's place on the page moving.
  function keepPlace(draw: () => void) {
    const anchor = captureScrollAnchor();
    draw();
    restoreScrollAnchor(anchor);
  }

  // The lists keep the focus on what stays in them, and find an id or a link
  // again in a row drawn anew. Most of a pull request row's controls are new on
  // every draw, so focus on one of them is found again here, and so is focus on
  // a button or link that went, the row's own queue button among them (#3279,
  // #982).
  function keepFocusAcross(draw: () => void) {
    const active = document.activeElement;
    // A wait chip holds focus too: it takes it from a button it hides while
    // that button's request runs (#3279).
    // The row's Cancel auto-merge gives way to that chip too while its
    // request runs (#4971).
    const inChip =
      active instanceof HTMLElement &&
      (!!active.closest('.wait-chip') ||
        active.dataset.focusSlot === 'cancel-auto-merge');
    const key =
      active instanceof HTMLButtonElement ||
      active instanceof HTMLAnchorElement ||
      inChip
        ? active.closest<HTMLElement>('#pr-rows .row')?.dataset.prKey
        : undefined;
    const at = key ? shownRows().findIndex((r) => r.dataset.prKey === key) : -1;
    const label = active?.textContent;
    const className = active?.className;
    const slot = active instanceof HTMLElement ? active.dataset.focusSlot : '';
    keepPlace(draw);
    if (!key) return;
    // Nothing to find while something shown has the focus.
    const now = document.activeElement;
    if (now && now !== document.body && !now.closest('[hidden]')) return;
    const rows = shownRows();
    const row = rows.find((r) => r.dataset.prKey === key);
    // The row itself went, so the one now in its place takes the focus, or
    // the filter above an empty list (#6431).
    if (!row) {
      const next = rows[Math.min(at, rows.length - 1)];
      (
        next?.querySelector<HTMLElement>("button[id^='details-trigger-']") ??
        document.getElementById('title-filter')
      )?.focus({ preventScroll: true });
      return;
    }
    // A hidden button cannot take focus (the chip of an auto-merge being
    // disarmed hides while its request runs), so only the shown ones count.
    const buttons = Array.from(row?.querySelectorAll('button') ?? []).filter(
      (b) => !b.closest('[hidden]'),
    );
    // The same button, found by what it says. A request that is replaced by
    // its cancel says something else, so a button also names the slot it
    // fills, and the one now in that slot takes the focus. Failing that, the
    // chip that stands in for it, and last the row's title button, so focus
    // never drops to the page (#3279).
    const target =
      buttons.find(
        (b) => b.className === className && b.textContent === label,
      ) ??
      (slot ? buttons.find((b) => b.dataset.focusSlot === slot) : undefined) ??
      // A requested Renovate rebase turns into its cancel under the chip.
      (inChip
        ? buttons.find((b) => b.dataset.focusSlot === 'renovate-rebase')
        : undefined) ??
      (inChip
        ? row?.querySelector<HTMLElement>('.wait-chip:not([hidden])')
        : undefined) ??
      row?.querySelector<HTMLElement>("button[id^='details-trigger-']");
    // A chip standing in for a button keeps its slot, so a request that
    // fails gives the focus back to that button.
    if (target && slot && !target.dataset.focusSlot)
      target.dataset.focusSlot = slot;
    target?.focus({ preventScroll: true });
  }

  const shownRows = () =>
    Array.from(document.querySelectorAll<HTMLElement>('#pr-rows .row'));

  function restoreScrollAnchor(anchor: ScrollAnchor) {
    if (!anchor) return;
    const now = new Map<string, HTMLElement>();
    for (const row of document.querySelectorAll<HTMLElement>(
      '#pr-rows .row, #issue-rows .row',
    )) {
      const key = rowKeyOf(row);
      if (key && !now.has(key)) now.set(key, row);
    }
    for (const candidate of anchor) {
      const row = now.get(candidate.key);
      if (!row) continue;
      const delta = row.getBoundingClientRect().top - candidate.top;
      if (Math.abs(delta) >= 0.5) {
        window.scrollBy(0, delta);
        scrolledTo(window.scrollY);
      }
      return;
    }
  }

  return { keepPlace, keepFocusAcross };
}
