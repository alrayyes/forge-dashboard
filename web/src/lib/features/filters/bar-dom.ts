import { el } from '#lib/ui/dom.js';
import * as Filters from './offers.js';

// Where focus goes when a button under it hides: the All pill or, when
// the pill group has nothing to offer and is hidden too (#3669), the title
// filter. Focus lost inside the open Filters sheet stays in it, on the All
// pill or else the close button, since the bar is behind the modal.
export function focusFilterBar(from: Element | null = null) {
  // The first All that is drawn: a group left with only All is hidden
  // whole, and its All cannot take focus (#3734).
  const visibleAll = (root: string) =>
    [
      ...document.querySelectorAll<HTMLElement>(
        `${root} .quick-pill[data-pill="all"]`,
      ),
    ].find((el) => el.getClientRects().length > 0);
  const target = from?.closest('#filter-sheet')
    ? (visibleAll('#filter-sheet') ??
      document.getElementById('filter-sheet-close'))
    : (visibleAll('.filter-bar .quick-pills') ??
      document.querySelector<HTMLElement>(
        '.filter-bar .col-filter[data-col="title"]',
      ));
  if (target && target.getClientRects().length > 0) {
    target.focus();
    return;
  }
  // Nothing above is drawn (a bar with no pills and no title box, #3886):
  // the first control in the bar that is drawn and enabled. A disabled
  // select can't take focus, so it is never the answer.
  if (from?.closest('#filter-sheet')) return;
  // Over one row the whole bar is hidden, so the row takes the focus.
  [
    ...document.querySelectorAll<HTMLElement>(
      '.filter-bar button, .filter-bar select, .filter-bar input, #pr-rows button',
    ),
  ]
    .find(
      (el) =>
        el.getClientRects().length > 0 && !(el as HTMLButtonElement).disabled,
    )
    ?.focus();
}

// After a filter group hides under focus, moves focus to a control that
// is still there. `focused` is the element that held it before.
export function keepFocusInBar(focused: Element | null) {
  if (
    focused instanceof HTMLElement &&
    focused.closest('.quick-pills, .sheet-pills, .am-group, .refs-group') &&
    focused.getClientRects().length === 0
  )
    focusFilterBar(focused);
}

// The same control can sit in the bar or in the Filters sheet (#828), so
// every match gets the choices. True if the pick was stale in any of them.
export function populateEvery(
  selector: string,
  choices: Filters.Choice[],
  previous: string,
): boolean {
  let stale = false;
  for (const select of document.querySelectorAll<HTMLSelectElement>(selector))
    if (Filters.populateChoices(select, choices, previous)) stale = true;
  return stale;
}

// Restores the shared bar's controls to match the filters just
// loaded from the cookie. Only meaningful once real items exist:
// repo/author/label are dynamic <select>s populated from what's on
// screen. Runs once, right after the first combined item set — a
// later refresh must never repeat it, or it would stomp the title
// filter back to its lowercase canonical form over whatever case
// the user is mid-typing.
// The shared controls, wherever they currently are: in the bar, or in
// the Filters sheet while it's open (#828).
export const FILTER_CONTROLS =
  '.filter-bar .col-filter, #filter-sheet .col-filter';

// The chip's clear: press the segment's Any.
export function clearSegment(groupClass: string, attr: string) {
  document
    .querySelector<HTMLButtonElement>(`.${groupClass} [data-${attr}="any"]`)
    ?.click();
}

export function selectText(col: string, value: string): string {
  const select = document.querySelector<HTMLSelectElement>(
    `.col-filter[data-col="${col}"]`,
  );
  const option = Array.from(select?.options ?? []).find(
    (o) => o.value.toLowerCase() === value,
  );
  return option?.textContent?.trim() || value;
}

// Set a shared select back to "all" the way a person would, so the
// control's own handler applies it and saves it.
export function clearSelect(col: string) {
  const select = document.querySelector<HTMLSelectElement>(
    `.col-filter[data-col="${col}"]`,
  );
  if (!select) return;
  select.value = '';
  select.dispatchEvent(new Event('change', { bubbles: true }));
}
