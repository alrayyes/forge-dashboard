import { afterEach, beforeEach, expect, test } from 'vitest';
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
});

beforeEach(() => {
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

afterEach(() => document.body.replaceChildren());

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

test('typing in the title trims it and only suggests', () => {
  const title = control('title');
  title.value = '  Fix Bug ';
  title.dispatchEvent(new Event('input'));

  expect(calls).toEqual([
    'set title=fix bug',
    'reset',
    'options typing',
    'save title',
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
