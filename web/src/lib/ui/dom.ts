import { flushSync } from 'svelte';
import { focusFallback } from '#lib/ui/address-focus.js';

// The page's own code reads and measures straight after it says something, so
// what Svelte has waiting is drawn now. A fault in that is reported, and does
// not stop the page (#5265).
export function drawNow() {
  try {
    flushSync();
  } catch (error) {
    reportError(error);
  }
}

export function el(
  tag: string,
  className: string = '',
  text: string = '',
): HTMLElement {
  const e = document.createElement(tag);
  if (className) e.className = className;
  if (text) e.textContent = text;
  return e;
}

export function buttonEl(
  className: string = '',
  text: string = '',
): HTMLButtonElement {
  return el('button', className, text) as HTMLButtonElement;
}

// A pending action's button stays focusable: a native `disabled`
// drops focus, so a keyboard or screen reader user loses their place
// (#690). aria-disabled keeps it, and clicks are ignored in the
// handler instead.
export function markPending(button: HTMLButtonElement, pending: boolean) {
  if (pending) button.setAttribute('aria-disabled', 'true');
  else button.removeAttribute('aria-disabled');
}

export function isPending(button: HTMLButtonElement): boolean {
  return button.getAttribute('aria-disabled') === 'true';
}

// The first of a candidate list that is drawn and enabled (#3844): a
// disabled select takes no focus (#3886). The Filters button counts only where it opens a sheet: on a
// phone it stands in for the title box, and wider screens draw it too (#5896)
// but keep the box.
export function drawnFallback(candidates: readonly string[]) {
  return focusFallback(candidates, (id) => {
    const el = document.getElementById(id);
    if (id === 'filters-button' && !el?.hasAttribute('aria-haspopup'))
      return false;
    return (
      (el?.getClientRects().length ?? 0) > 0 &&
      !(el as HTMLButtonElement).disabled
    );
  });
}

// Where a closing dialog sends focus: the first of `preferred` that is drawn,
// since a hidden control can't take focus. A filter bar control stands in,
// and where no bar is drawn (#4464) the first drawn row title is the last
// stop before the page. Over a pull request list with no rows the bar is
// passed over, so focusBoardAfterClose can give the list itself the focus.
export function focusFirstDrawn(preferred: (Element | null | undefined)[]) {
  const drawn = (el: Element | null | undefined): el is HTMLElement =>
    el instanceof HTMLElement && el.getClientRects().length > 0;
  const list = document.getElementById('pr-rows');
  const bar =
    list && !list.querySelector('.row')
      ? []
      : [
          ...document.querySelectorAll(
            // Main branches names its own fallback (BRANCH_ROW_CANDIDATES),
            // and its bar holds the page heading's controls too.
            '.filter-bar:not(.mb-bar) :is(button, select, input):not(:disabled)',
          ),
        ];
  [
    ...preferred,
    // A pill group is entered on All or, with All hidden, on the value shown
    // in its place (#8585), never on one of its other pills.
    ...bar.filter(
      (el) =>
        !el.matches('.quick-pill[aria-checked="false"]:not([data-pill="all"])'),
    ),
    ...document.querySelectorAll(
      ':is(#pr-rows, #issue-rows) .row button.title',
    ),
  ]
    .find(drawn)
    ?.focus();
}

export function onPhone(): boolean {
  return window.matchMedia('(width <= 760px)').matches;
}

export function modalDialogOpen(): boolean {
  return document.querySelector('dialog[open]') !== null;
}
