import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { createFilterSheet } from './filter-sheet.js';

let phone: { matches: boolean } & EventTarget;

const el = <T extends HTMLElement = HTMLButtonElement>(id: string) =>
  document.getElementById(id) as T;
const sheet = () => el<HTMLDialogElement>('filter-sheet');
// A dialog's close event is queued, not fired by close() itself.
const closed = () =>
  new Promise((done) =>
    sheet().addEventListener('close', done, { once: true }),
  );

beforeEach(() => {
  // A first visit, whatever the setup file left (#5896).
  document.documentElement.removeAttribute('data-filters-open');
  localStorage.removeItem('forge-board-filters-open');
  phone = Object.assign(new EventTarget(), { matches: true });
  vi.spyOn(window, 'matchMedia').mockReturnValue(
    phone as unknown as MediaQueryList,
  );
  document.body.innerHTML = `
    <div id="bar">
      <div id="filter-controls"></div>
      <button id="filters-button" aria-expanded="false">Filters</button>
      <button id="clear-filters-button">Clear filters</button>
    </div>
    <dialog id="filter-sheet">
      <button id="filter-sheet-close">Close</button>
      <div id="filter-sheet-body"></div>
      <p id="filter-sheet-count"></p>
      <button id="filter-sheet-clear">Clear</button>
      <button id="filter-sheet-show">Show</button>
    </dialog>`;
});

afterEach(() => {
  vi.restoreAllMocks();
  document.body.replaceChildren();
  document.documentElement.removeAttribute('data-filters-open');
  localStorage.removeItem('forge-board-filters-open');
});

// A list page's bar, which folds its filters away above phone width (#5896).
function foldingBar() {
  el<HTMLElement>('bar').classList.add('folds');
}
const root = () => document.documentElement;
const expanded = () => el('filters-button').getAttribute('aria-expanded');

test('opening moves the controls into the sheet', () => {
  createFilterSheet();
  el('filters-button').click();

  expect(sheet().open).toBe(true);
  expect(el('filter-controls').parentElement?.id).toBe('filter-sheet-body');
  expect(el('filters-button').getAttribute('aria-expanded')).toBe('true');
});

test('a wide window keeps the sheet shut', () => {
  phone.matches = false;
  createFilterSheet();
  el('filters-button').click();

  expect(sheet().open).toBe(false);
  expect(el('filter-controls').parentElement?.id).toBe('bar');
});

test.each([
  ['the close button', () => el('filter-sheet-close').click()],
  ['Show results', () => el('filter-sheet-show').click()],
  ['a tap on the backdrop', () => sheet().click()],
  [
    'widening past the breakpoint',
    () => {
      phone.matches = false;
      phone.dispatchEvent(new Event('change'));
    },
  ],
])('%s puts the controls back where they were', async (_, close) => {
  createFilterSheet();
  el('filters-button').click();
  const done = closed();
  close();
  await done;

  expect(sheet().open).toBe(false);
  expect(el('filter-controls').nextElementSibling?.id).toBe('filters-button');
  expect(el('filters-button').getAttribute('aria-expanded')).toBe('false');
  expect(document.activeElement).toBe(el('filters-button'));
});

test('a tap inside the sheet leaves it open', () => {
  createFilterSheet();
  el('filters-button').click();
  el('filter-sheet-body').click();

  expect(sheet().open).toBe(true);
});

test("the sheet's Clear presses the bar's Clear filters", () => {
  createFilterSheet();
  const cleared = vi.fn();
  el('clear-filters-button').addEventListener('click', cleared);
  el('filter-sheet-clear').click();

  expect(cleared).toHaveBeenCalledOnce();
});

test('the buttons and the live region say the counts', () => {
  const { render } = createFilterSheet();
  render({ filters: 2, results: 1, unfiltered: false });

  expect(el('filters-button').textContent).toBe('Filters (2)');
  expect(el('filter-sheet-show').textContent).toBe('Show 1 result');
  expect(el('filter-sheet-count').textContent).toBe('1 result');
  expect(el('filter-sheet-clear').disabled).toBe(false);

  render({ filters: 0, results: 3, unfiltered: true });

  expect(el('filters-button').textContent).toBe('Filters');
  expect(el('filter-sheet-show').textContent).toBe('Show 3 results');
  expect(el('filter-sheet-count').textContent).toBe('3 results');
  expect(el('filter-sheet-clear').disabled).toBe(true);
});

test('an unchanged count is not written again', () => {
  const { render } = createFilterSheet();
  render({ filters: 0, results: 3, unfiltered: true });
  const text = el('filter-sheet-count').firstChild;
  render({ filters: 0, results: 3, unfiltered: true });

  expect(el('filter-sheet-count').firstChild).toBe(text);
});

test('destroy lets go of the window listener, so a redrawn bar leaves none behind', () => {
  const remove = vi.spyOn(phone, 'removeEventListener');
  const sheetApi = createFilterSheet();
  sheetApi.destroy();

  expect(remove).toHaveBeenCalledWith('change', expect.any(Function));
});

test('in a folding bar a wide window starts closed and opens the filters in place', () => {
  phone.matches = false;
  foldingBar();
  createFilterSheet();
  expect(expanded()).toBe('false');
  expect(el('filters-button').getAttribute('aria-controls')).toBe(
    'filter-controls',
  );
  expect(el('filters-button').hasAttribute('aria-haspopup')).toBe(false);

  el('filters-button').click();

  expect(sheet().open).toBe(false);
  expect(el('filter-controls').parentElement?.id).toBe('bar');
  expect(expanded()).toBe('true');
  expect(root().hasAttribute('data-filters-open')).toBe(true);

  el('filters-button').click();

  expect(expanded()).toBe('false');
  expect(root().hasAttribute('data-filters-open')).toBe(false);
});

test('the next bar, on this page or another, starts as the last one was left', () => {
  phone.matches = false;
  foldingBar();
  const first = createFilterSheet();
  el('filters-button').click();
  first.destroy();
  root().removeAttribute('data-filters-open');
  document.body.innerHTML =
    '<div class="folds"><button id="filters-button">Filters</button></div>';

  createFilterSheet();

  expect(expanded()).toBe('true');
  expect(root().hasAttribute('data-filters-open')).toBe(true);
});

test('a phone opens the sheet, shut at first whatever was left open', () => {
  localStorage.setItem('forge-board-filters-open', 'yes');
  foldingBar();
  createFilterSheet();
  expect(expanded()).toBe('false');
  expect(el('filters-button').getAttribute('aria-haspopup')).toBe('dialog');
  expect(el('filters-button').getAttribute('aria-controls')).toBe(
    'filter-sheet',
  );

  el('filters-button').click();

  expect(sheet().open).toBe(true);
});

test('crossing the breakpoint changes what the button says it does', () => {
  localStorage.setItem('forge-board-filters-open', 'yes');
  foldingBar();
  createFilterSheet();

  phone.matches = false;
  phone.dispatchEvent(new Event('change'));

  expect(expanded()).toBe('true');
  expect(el('filters-button').hasAttribute('aria-haspopup')).toBe(false);
});

test('a browser that refuses storage still opens the filters', () => {
  phone.matches = false;
  foldingBar();
  vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
    throw new Error('blocked');
  });
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
    throw new Error('blocked');
  });
  createFilterSheet();

  el('filters-button').click();

  expect(expanded()).toBe('true');
});
