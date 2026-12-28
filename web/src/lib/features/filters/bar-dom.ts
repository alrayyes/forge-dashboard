import { el } from '#lib/ui/dom.js';
import * as Filters from './offers.js';

// Where focus goes when a button under it hides: the All pill, or the value
// shown in its place (#8585) or, when
// the pill group has nothing to offer and is hidden too (#3669), the title
// filter. Focus lost inside the open Filters sheet stays in it, on the All
// pill or else the close button, since the bar is behind the modal.
export function focusFilterBar(from: Element | null = null) {
  // The first All or shown value that is drawn: the Forge group is hidden whole
  // when fewer than two forges are set up, and its All cannot take focus
  // (#3734). All comes first in its group, so it wins while it is drawn.
  const visibleAll = (root: string) =>
    [
      ...document.querySelectorAll<HTMLElement>(
        `${root} .quick-pill[data-pill="all"], ${root} .quick-pill[aria-checked="true"]`,
      ),
    ].find((el) => el.getClientRects().length > 0);
  // With the filters shut, and on a phone, no pill is drawn: the Filters
  // button takes it, never the title box (#6127, #5896).
  const target = from?.closest('#filter-sheet')
    ? (visibleAll('#filter-sheet') ??
      document.getElementById('filter-sheet-close'))
    : (visibleAll('.filter-bar .quick-pills') ??
      [
        document.getElementById('filters-button'),
        document.querySelector<HTMLElement>(
          '.filter-bar .col-filter[data-col="title"]',
        ),
      ].find((el) => !!el?.getClientRects().length));
  if (target && target.getClientRects().length > 0) {
    target.focus();
    return;
  }
  // Nothing above is drawn (a bar with no pills and no title box, #3886):
  // the first control in the bar that is drawn and enabled. A disabled
  // select can't take focus, so it is never the answer.
  if (from?.closest('#filter-sheet')) return;
  // Where nothing in the bar takes focus, the first row's button does.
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

// After a filter control hides or is disabled under focus, moves focus to
// one that can still take it. `focused` is the element that held it before.
export function keepFocusInBar(focused: Element | null) {
  if (
    focused instanceof HTMLElement &&
    focused.closest(
      '.quick-pills, .sheet-pills, .needs-group, .am-group, .refs-group, .blocked-group, .from-group',
    ) &&
    (focused.getClientRects().length === 0 ||
      (focused as HTMLButtonElement).disabled)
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

// A date filter with nothing picked shows the range every row is in (#8585).
// Only the control says so: `data-shared` tells the page it is no pick.
export function showSharedAge(selector: string, shared = ''): void {
  for (const select of document.querySelectorAll<HTMLSelectElement>(selector)) {
    if (shared) select.value = shared;
    select.toggleAttribute('data-shared', shared !== '');
  }
}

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
