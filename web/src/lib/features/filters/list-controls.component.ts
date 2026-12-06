import axe from 'axe-core';
import { flushSync, mount, unmount } from 'svelte';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { page } from 'vitest/browser';
import DateFilters from './DateFilters.svelte';
import GroupSelect from './GroupSelect.svelte';
import { drawListControls } from './list-controls.js';
import SortSelect from './SortSelect.svelte';

// The sort and grouping selects and the Created and Updated filters, drawn
// over the rows in view: gone over one row or none, each option offered only
// where it makes a difference, a set control kept so it can be undone, and
// focus moved off a select that hides under it (#3886, #4680). The decisions
// are in single-row-controls.test.ts; this runs them against the real markup
// and the page's stylesheet. Moved from filter-bar-single-row.spec.ts.

const mounted: ReturnType<typeof mount>[] = [];

// The bar as the page draws it: the filters in the bar, the sort in the result
// bar below.
function bar(noun: 'issues' | 'pull requests' = 'issues') {
  const root = document.body.appendChild(document.createElement('div'));
  const filters = root.appendChild(document.createElement('div'));
  filters.className = 'filter-bar';
  const controls = filters.appendChild(document.createElement('div'));
  controls.className = 'filter-controls';
  const result = root.appendChild(document.createElement('div'));
  result.className = 'result-bar';
  mounted.push(
    mount(GroupSelect, { target: controls }),
    mount(DateFilters, { target: controls }),
    mount(SortSelect, { target: result, props: { noun } }),
  );
  flushSync();
  return root;
}

const row = (forge: string, repo: string) => ({ forge, repo });
const first = (repo = 'acme/app') => row('alpha', repo);
const MANY = [first(), first(), first('acme/lib'), row('beta', 'acme/tool')];
const ONE = [row('beta', 'acme/tool')];

function draw(
  visibleRows: { forge: string; repo: string }[],
  saved = { sort: '', group: '' },
  focusFilterBar: (from: Element) => void = () => {},
) {
  drawListControls(document, {
    rows: visibleRows.length,
    visibleRows,
    saved,
    focusFilterBar,
  });
}

const select = (id: string) => document.getElementById(id) as HTMLSelectElement;
const offered = (id: string) =>
  [...select(id).options]
    .filter((o) => !o.hidden && !o.disabled)
    .map((o) => o.value);
const ids = [
  'pr-sort-select',
  'shared-group-select',
  'created-filter',
  'updated-filter',
];

// The desktop bar. A narrow frame folds the filters into the phone sheet.
beforeEach(async () => {
  await page.viewport(1280, 800);
});

afterEach(() => {
  for (const part of mounted.splice(0)) void unmount(part);
  document.body.replaceChildren();
  document.documentElement.removeAttribute('data-theme');
});

test('many rows offer sort, grouping and both date filters, with no note', () => {
  bar();
  draw(MANY);

  for (const id of ids) expect(select(id).hidden).toBe(false);
  expect(document.getElementById('list-controls-note')).toBeNull();
});

test('one row drops all four, and the bar raises no alert', () => {
  bar();
  draw(ONE);

  for (const id of ids) expect(select(id).hidden).toBe(true);
  expect(document.querySelector('.filter-bar [role="alert"]')).toBeNull();
  expect(document.querySelectorAll('select:not([hidden])')).toHaveLength(0);
});

test('zero rows behave like one', () => {
  bar();
  draw([]);

  for (const id of ids) expect(select(id).hidden).toBe(true);
});

test('a set Created filter stays over one row and can be undone', () => {
  bar();
  draw(MANY);
  select('created-filter').value = '1440';
  draw(ONE);

  expect(select('created-filter').hidden).toBe(false);
  expect(select('updated-filter').hidden).toBe(true);
  expect(select('pr-sort-select').hidden).toBe(true);

  select('created-filter').value = '';
  draw(ONE);
  expect(select('created-filter').hidden).toBe(true);
});

test('a saved sort and grouping are kept while the selects are gone', () => {
  bar();
  draw(MANY, { sort: 'created', group: 'repo' });
  draw(ONE, { sort: 'created', group: 'repo' });
  expect(select('pr-sort-select').hidden).toBe(true);
  draw(MANY, { sort: 'created', group: 'repo' });

  expect(select('pr-sort-select').value).toBe('created');
  expect(select('shared-group-select').value).toBe('repo');
});

test('several rows from one repo hide Group and the Repository sort', () => {
  bar();
  draw([first(), first(), first()]);

  expect(select('shared-group-select').hidden).toBe(true);
  expect(select('pr-sort-select').hidden).toBe(false);
  expect(offered('pr-sort-select')).toEqual(['', 'created']);
});

test('two repos on one forge offer grouping by repository only', () => {
  bar();
  draw([first(), first(), first('acme/lib')]);

  expect(select('shared-group-select').hidden).toBe(false);
  expect(offered('shared-group-select')).toEqual(['', 'repo']);
  expect(offered('pr-sort-select')).toEqual(['', 'created', 'repo']);
});

test('two forges offer both groupings', () => {
  bar();
  draw(MANY);

  expect(offered('shared-group-select')).toEqual(['', 'repo', 'forge']);
});

test('a saved grouping that is not on offer shows as the default', () => {
  bar();
  draw([first(), first(), first()], { sort: 'repo', group: 'forge' });

  expect(select('pr-sort-select').value).toBe('');
  expect(select('shared-group-select').value).toBe('');
});

for (const name of ['pr-sort-select', 'shared-group-select']) {
  test(`a focused ${name} that hides hands focus on, once`, () => {
    bar();
    draw(MANY);
    select(name).focus();
    const focusFilterBar = vi.fn();
    draw(ONE, undefined, focusFilterBar);

    expect(select(name).hidden).toBe(true);
    expect(focusFilterBar).toHaveBeenCalledTimes(1);
    expect(focusFilterBar).toHaveBeenCalledWith(select(name));
  });
}

test('a select that stays does not move focus', () => {
  bar();
  draw(MANY);
  select('pr-sort-select').focus();
  const focusFilterBar = vi.fn();
  draw(MANY, undefined, focusFilterBar);

  expect(focusFilterBar).not.toHaveBeenCalled();
});

const states = {
  many: MANY,
  one: ONE,
  zero: [] as { forge: string; repo: string }[],
};

for (const [state, rows] of Object.entries(states)) {
  for (const theme of ['light', 'dark'] as const) {
    test(`axe is clean over ${state} rows in ${theme}`, async () => {
      document.documentElement.setAttribute('data-theme', theme);
      bar();
      draw(rows);
      // The state is drawn before axe looks, so a bar that never reached it
      // cannot pass for it.
      expect(select('pr-sort-select').hidden).toBe(state !== 'many');
      const result = await axe.run(document.body, {
        runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'],
      });
      expect(result.violations).toEqual([]);
    });
  }
}
