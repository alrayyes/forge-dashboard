// Where focus goes when a dialog closes and the control that opened it is gone
// (its row is filtered out, or it never had one). Each case names its own
// candidates, in order, and focusFallback picks the first one drawn. The last
// is the answer when none is, so it is the one a page always draws.

// A pull request opened from its address, its row filtered out. The title box
// hides over one row (#3823) and a hidden control can't take focus, so this
// names the first drawn and enabled of: the Filters button, which counts only
// on a phone, where it opens the sheet (the title box would open its
// suggestion list there, #4360), the title box, the sort and group boxes
// (disabled over one row, #3886), the age filters, then Clear filters. Callers
// pass drawnFallback,
// which skips a disabled control, so Clear filters (always drawn, disabled
// with nothing picked) is the answer only when nothing before it can take
// focus.
export const ADDRESS_CANDIDATES = [
  'filters-button',
  'title-filter',
  'pr-sort-select',
  'shared-group-select',
  'created-filter',
  'updated-filter',
  'clear-filters-button',
];

// A pop-up reached by a pill or an in-text reference, from either page: the
// Filters button on a phone, else the title box. Neither is a control a page
// can lack, so a hidden title box falls through to the first drawn control in
// the bar (#4360).
export const POPUP_CANDIDATES = ['filters-button', 'title-filter'];

// A Main branches row that a refresh took off the screen, with its dialog open
// or a control of its own in focus (#7309). The search box is in the bar
// whatever the list holds; a phone draws the Filters button before it.
export const BRANCH_ROW_CANDIDATES = ['filters-button', 'mb-search'];

export function focusFallback(
  candidates: readonly string[],
  isDrawn: (id: string) => boolean,
): string {
  return candidates.find(isDrawn) ?? candidates[candidates.length - 1];
}

// Where the dialog that replaces another sends focus on close. The dialog it
// replaces already knows what opened the chain; the pill the reader clicked
// lives in a dialog that is gone by then. The pill's own id stands in only
// when no swap came before (#4351).
export function chainedReturn(current: string | null, own: string): string {
  return current || own;
}

/**
 * Where a dialog that replaces another sends focus on close. `swap` is called
 * with the control clicked in the open dialog and returns the id focus goes
 * back to; `end` is called when a dialog opens, with its trigger, and ends the
 * chain unless that trigger is the one `swap` returned; `origin` is what
 * opened the dialog that is open now, for a control that has no row on the
 * page. `drawn` says whether an id is on the page.
 */
export function createFocusChain(drawn: (id: string) => boolean) {
  let swapped: string | null = null;
  let from = '';
  return {
    swap(own: string): string {
      swapped = chainedReturn(swapped, drawn(own) ? own : from);
      return swapped;
    },
    end(triggerId: string) {
      if (swapped !== triggerId) swapped = null;
      from = triggerId;
    },
    origin: () => chainedReturn(swapped, from),
  };
}
