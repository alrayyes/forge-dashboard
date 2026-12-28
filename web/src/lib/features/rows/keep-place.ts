// Keeping the reader's place while the lists are drawn again: neither the
// scroll position nor the focus may move under them.

import { captureScrollAnchor, rowKeyOf, type ScrollAnchor } from './row-dom.js';

// Where the focus was in a pull request row before the draw.
interface HeldFocus {
  key: string;
  /** The row's place among the rows. */
  at: number;
  inChip: boolean;
  label: string | null | undefined;
  className: string | undefined;
  slot: string | undefined;
}

const shownRows = () =>
  Array.from(document.querySelectorAll<HTMLElement>('#pr-rows .row'));

// A wait chip holds focus too: it takes it from a button it hides while that
// button's request runs (#3279). The row's Cancel auto-merge gives way to that
// chip too while its request runs (#4971).
const inWaitChip = (active: Element | null) =>
  active instanceof HTMLElement &&
  (!!active.closest('.wait-chip') ||
    active.dataset.focusSlot === 'cancel-auto-merge');

const rowKeyHolding = (active: Element | null, inChip: boolean) =>
  active instanceof HTMLButtonElement ||
  active instanceof HTMLAnchorElement ||
  inChip
    ? active?.closest<HTMLElement>('#pr-rows .row')?.dataset.prKey
    : undefined;

function holdFocus(): HeldFocus | undefined {
  const active = document.activeElement;
  const inChip = inWaitChip(active);
  const key = rowKeyHolding(active, inChip);
  if (!key) return undefined;
  return {
    key,
    at: shownRows().findIndex((r) => r.dataset.prKey === key),
    inChip,
    label: active?.textContent,
    className: active?.className,
    slot: active instanceof HTMLElement ? active.dataset.focusSlot : '',
  };
}

// Something shown has the focus, so there is nothing to find.
function focusIsShown() {
  const now = document.activeElement;
  return !!now && now !== document.body && !now.closest('[hidden]');
}

const titleButton = (row: HTMLElement | undefined) =>
  row?.querySelector<HTMLElement>("button[id^='details-trigger-']");

// The row itself went, so the one now in its place takes the focus, or the
// filter above an empty list (#6431).
function focusInPlaceOf(rows: HTMLElement[], at: number) {
  const next = rows[Math.min(at, rows.length - 1)];
  (titleButton(next) ?? document.getElementById('title-filter'))?.focus({
    preventScroll: true,
  });
}

// What stands in a wait chip's place: a requested Renovate rebase turns into
// its cancel under the chip, and failing that the chip itself.
const chipStandIn = (row: HTMLElement, buttons: HTMLButtonElement[]) =>
  buttons.find((b) => b.dataset.focusSlot === 'renovate-rebase') ??
  row.querySelector<HTMLElement>('.wait-chip:not([hidden])');

// The same button, found by what it says. A request that is replaced by its
// cancel says something else, so a button also names the slot it fills, and the
// one now in that slot takes the focus. Failing that, the chip that stands in
// for it, and last the row's title button, so focus never drops to the page
// (#3279).
function focusTarget(row: HTMLElement, held: HeldFocus) {
  const { label, className, slot, inChip } = held;
  // A hidden button cannot take focus (the chip of an auto-merge being disarmed
  // hides while its request runs), so only the shown ones count.
  const buttons = Array.from(row.querySelectorAll('button')).filter(
    (b) => !b.closest('[hidden]'),
  );
  return (
    buttons.find((b) => b.className === className && b.textContent === label) ??
    (slot ? buttons.find((b) => b.dataset.focusSlot === slot) : undefined) ??
    (inChip ? chipStandIn(row, buttons) : undefined) ??
    titleButton(row)
  );
}

function giveFocusBack(held: HeldFocus) {
  if (focusIsShown()) return;
  const rows = shownRows();
  const row = rows.find((r) => r.dataset.prKey === held.key);
  if (!row) {
    focusInPlaceOf(rows, held.at);
    return;
  }
  const target = focusTarget(row, held);
  // A chip standing in for a button keeps its slot, so a request that fails
  // gives the focus back to that button.
  if (target && held.slot && !target.dataset.focusSlot)
    target.dataset.focusSlot = held.slot;
  target?.focus({ preventScroll: true });
}

// The rows on screen by key, the first of each.
function rowsByKey() {
  const rows = new Map<string, HTMLElement>();
  for (const row of document.querySelectorAll<HTMLElement>(
    '#pr-rows .row, #issue-rows .row',
  )) {
    const key = rowKeyOf(row);
    if (key && !rows.has(key)) rows.set(key, row);
  }
  return rows;
}

// The keys that kept their order among the others: the longest run of rows
// still in the order they were in. A row that left for the top is outside it,
// so the page doesn't follow it there.
function stayedInOrder(
  anchor: NonNullable<ScrollAnchor>,
  now: Map<string, HTMLElement>,
): Set<string> {
  const places = [...now.keys()];
  const before = anchor
    .filter((row) => now.has(row.key))
    .sort((a, b) => a.top - b.top)
    .map(({ key }) => ({ key, place: places.indexOf(key) }));
  // For each row, the longest run in order that ends on it.
  const runs: string[][] = [];
  for (const [at, row] of before.entries()) {
    let longest: string[] = [];
    for (const [earlier, run] of runs.entries())
      if (before[earlier].place < row.place && run.length > longest.length)
        longest = run;
    runs[at] = [...longest, row.key];
  }
  return new Set(
    runs.reduce((a, b) => (b.length > a.length ? b : a), [] as string[]),
  );
}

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
    const held = holdFocus();
    keepPlace(draw);
    if (held) giveFocusBack(held);
  }

  function restoreScrollAnchor(anchor: ScrollAnchor) {
    if (!anchor) return;
    const now = rowsByKey();
    const stayed = stayedInOrder(anchor, now);
    const candidate = anchor.find((row) => stayed.has(row.key));
    const row = candidate && now.get(candidate.key);
    if (!row) return;
    const delta = row.getBoundingClientRect().top - candidate.top;
    if (Math.abs(delta) >= 0.5) {
      window.scrollBy(0, delta);
      scrolledTo(window.scrollY);
    }
  }

  return { keepPlace, keepFocusAcross };
}
