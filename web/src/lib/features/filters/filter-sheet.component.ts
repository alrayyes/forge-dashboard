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
});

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
