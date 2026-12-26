import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { wireColumnFilters } from './column-filters.js';

// The shared bar's own controls apply to both boards at once. Real Chromium,
// since the wiring listens for input and change events on the controls.
let calls: string[];
const page = () => ({
  set: (col: string, value: string) => calls.push(`set ${col}=${value}`),
  resetBoards: () => calls.push('reset'),
  updateOptions: (typing?: boolean) =>
    calls.push(typing ? 'options typing' : 'options'),
  save: (col: string) => calls.push(`save ${col}`),
  render: () => calls.push('render'),
  typed: () => calls.push('typed'),
});

const type = (input: HTMLInputElement, value: string) => {
  input.value = value;
  input.dispatchEvent(new Event('input'));
};

beforeEach(() => {
  vi.useFakeTimers();
  calls = [];
  document.body.innerHTML = `
    <div class="filter-bar">
      <select class="col-filter" data-col="forge">
        <option value="">All</option><option value="Forgejo">Forgejo</option>
      </select>
      <input class="col-filter" data-col="title" type="text" />
      <input class="col-filter" data-col="author" type="text" />
      <input class="col-filter" data-col="sort" type="radio" value="Keep Case" />
    </div>`;
  wireColumnFilters(page());
});

afterEach(() => {
  vi.useRealTimers();
  document.body.replaceChildren();
});

const control = (col: string) =>
  document.querySelector(`[data-col=${col}]`) as HTMLInputElement;

test('a forge pick is stored lowercased, then narrows the choices', () => {
  const select = control('forge') as unknown as HTMLSelectElement;
  select.value = 'Forgejo';
  select.dispatchEvent(new Event('change'));

  expect(calls).toEqual([
    'set forge=forgejo',
    'reset',
    'options',
    'save forge',
    'render',
  ]);
});

// What is saved follows every letter; the list waits for a pause (#8710).
test('typing in the title trims and saves it, and filters after a pause', () => {
  type(control('title'), '  Fix Bu');
  type(control('title'), '  Fix Bug ');
  expect(calls).toEqual([
    'set title=fix bu',
    'save title',
    'typed',
    'set title=fix bug',
    'save title',
    'typed',
  ]);

  calls = [];
  vi.runAllTimers();
  expect(calls).toEqual(['reset', 'options typing', 'render']);
});

test('Enter filters without the pause, and only once', () => {
  type(control('title'), 'fix');
  calls = [];
  control('title').dispatchEvent(new Event('change'));
  expect(calls).toEqual(['reset', 'options typing', 'render']);

  calls = [];
  vi.runAllTimers();
  control('title').dispatchEvent(new Event('change'));
  expect(calls).toEqual([]);
});

test('an emptied title box filters without the pause', () => {
  type(control('title'), '');

  expect(calls).toEqual([
    'set title=',
    'save title',
    'typed',
    'reset',
    'options typing',
    'render',
  ]);
});

test('a control that is no facet leaves the choices alone', () => {
  const author = control('author');
  author.value = 'Ann';
  author.dispatchEvent(new Event('change'));

  expect(calls).toEqual(['set author=ann', 'reset', 'save author', 'render']);
});

test('a radio keeps its value as it is', () => {
  const radio = control('sort');
  radio.dispatchEvent(new Event('change'));

  expect(calls[0]).toBe('set sort=Keep Case');
});
