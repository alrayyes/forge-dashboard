import axe from 'axe-core';
import { flushSync, mount, unmount } from 'svelte';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { cdp, page } from 'vitest/browser';
import ListHeaderControls from '../../ListHeaderControls.svelte';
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

// The selects with the date filters, each in a box of its own as the page draws
// them.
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
// The sort select's e2e data: two rows of one repository, so it offers the
// Created sort and no Repository one.
const TWO = [first(), first()];

function draw(
  visibleRows: { forge: string; repo: string }[],
  saved = { sort: '', group: '' },
  focusFilterBar: (from: Element) => void = () => {},
  pulls = false,
) {
  drawListControls(document, {
    rows: visibleRows.length,
    visibleRows,
    pulls,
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

test('many rows offer sort, grouping and both date filters', () => {
  bar();
  draw(MANY);

  for (const id of ids) expect(select(id).hidden).toBe(false);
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

test('a date filter with no range to list is not drawn', () => {
  bar();
  const created = select('created-filter');
  while (created.options.length > 1) created.remove(1);
  draw(MANY);

  expect(created.hidden).toBe(true);
  expect(select('updated-filter').hidden).toBe(false);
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

const IN_MILESTONE = { ...first(), milestone: { title: 'v2.0' } };

test('a saved milestone grouping with no milestone in view shows the default, option disabled', () => {
  bar();
  draw(MANY, { sort: '', group: 'milestone' });

  const milestone = [...select('shared-group-select').options].find(
    (o) => o.value === 'milestone',
  ) as HTMLOptionElement;
  expect(select('shared-group-select').value).toBe('');
  expect(milestone.disabled).toBe(true);
  expect(milestone.hidden).toBe(false);
});

test('the Issues page offers grouping by milestone, last', () => {
  bar();
  draw([...MANY, IN_MILESTONE], { sort: '', group: 'milestone' });

  expect(offered('shared-group-select')).toEqual([
    '',
    'repo',
    'forge',
    'milestone',
  ]);
  expect(select('shared-group-select').value).toBe('milestone');
});

test('one repository with a milestone still offers Group', () => {
  bar();
  draw([IN_MILESTONE, first()]);

  expect(select('shared-group-select').hidden).toBe(false);
  expect(offered('shared-group-select')).toEqual(['', 'milestone']);
});

test('the Pull requests page does not offer grouping by milestone', () => {
  bar('pull requests');
  draw([...MANY, IN_MILESTONE], undefined, undefined, true);

  expect(offered('shared-group-select')).toEqual(['', 'repo', 'forge']);
});

test('no milestone on screen offers no milestone grouping', () => {
  bar();
  draw(MANY);

  expect(offered('shared-group-select')).not.toContain('milestone');
});

// Every option is drawn; one that would change nothing is disabled and says
// why (#6171).
const drawn = (id: string) =>
  [...select(id).options].filter((o) => !o.hidden).map((o) => o.value);
const option = (id: string, value: string) =>
  [...select(id).options].find((o) => o.value === value) as HTMLOptionElement;

test('one repository still draws the Repository sort, disabled with its reason', () => {
  bar();
  draw([first(), first()]);

  expect(drawn('pr-sort-select')).toEqual(['', 'created', 'repo']);
  const repo = option('pr-sort-select', 'repo');
  expect(repo.disabled).toBe(true);
  expect(repo.text).toBe('Sorted by Repository (none)');
  expect(repo.title).toBe('Only one repository in view');
  expect(option('pr-sort-select', 'created').disabled).toBe(false);
});

test('the grouping options stay drawn, and come back enabled with their own label', () => {
  bar();
  draw([first(), first(), first('acme/lib')]);

  expect(drawn('shared-group-select')).toEqual([
    '',
    'repo',
    'forge',
    'milestone',
  ]);
  expect(option('shared-group-select', 'forge').text).toBe(
    'Group by forge (none)',
  );
  expect(option('shared-group-select', 'forge').title).toBe(
    'Only one forge in view',
  );
  expect(option('shared-group-select', 'milestone').title).toBe(
    'No row is in a milestone',
  );

  draw(MANY);
  expect(option('shared-group-select', 'forge').text).toBe('Group by forge');
  expect(option('shared-group-select', 'forge').title).toBe('');
  expect(option('shared-group-select', 'forge').disabled).toBe(false);
});

test('the Pull requests page leaves the milestone grouping out', () => {
  bar('pull requests');
  draw(MANY, undefined, undefined, true);

  expect(drawn('shared-group-select')).toEqual(['', 'repo', 'forge']);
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

// The sort select's drawn arrow sits in the select's reserved end padding, so
// the "Sorted by Last activity" label never runs under it (#4849). Moved from
// sort-select-arrow.spec.ts (#5931).

// The list header as the page draws it, so the sort select can be measured.
function listHeader(noun: 'issues' | 'pull requests') {
  const root = document.body.appendChild(document.createElement('div'));
  const header = root.appendChild(document.createElement('div'));
  header.className = 'board-head';
  const controls = header.appendChild(document.createElement('div'));
  controls.className = 'board-head-controls';
  mounted.push(
    mount(ListHeaderControls, { target: controls, props: { noun } }),
  );
  flushSync();
  return { root, header };
}

async function media(name: string, value: string) {
  await cdp().send('Emulation.setEmulatedMedia', {
    features: [{ name, value }],
  });
}

// The select's text box ends left of where its arrow starts, and the shown
// label fits that box. The arrow is two 5px gradients drawn in the padding.
function overlap(): string[] {
  const out: string[] = [];
  for (const sel of document.querySelectorAll<HTMLSelectElement>(
    '.board-head-controls select.group-select',
  )) {
    const r = sel.getBoundingClientRect();
    if (r.width === 0) continue;
    const cs = getComputedStyle(sel);
    const border = parseFloat(cs.borderRightWidth);
    const textRight = r.right - border - parseFloat(cs.paddingRight);
    const textLeft =
      r.left + parseFloat(cs.borderLeftWidth) + parseFloat(cs.paddingLeft);
    // The first gradient is the chevron's left arm: 5px wide, inset from the
    // padding box (inside the border) by the calc(100% - Npx) in its
    // background-position.
    const inset = Number(
      /calc\(100% - ([\d.]+)px\)/.exec(cs.backgroundPosition)?.[1] ?? 0,
    );
    const arrowLeft = r.right - border - inset - 5;
    if (textRight + 2 > arrowLeft)
      out.push(
        `${sel.id}: text box ends ${textRight}, under 2px short of arrow at ${arrowLeft}`,
      );
    const ctx = document.createElement('canvas').getContext('2d');
    if (ctx) {
      ctx.font = `${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
      const w = ctx.measureText(sel.selectedOptions[0]?.text ?? '').width;
      if (textLeft + w + 2 > arrowLeft)
        out.push(
          `${sel.id}: label ends ${textLeft + w} past arrow at ${arrowLeft}`,
        );
    }
  }
  return out;
}

afterEach(() => {
  document.documentElement.style.removeProperty('font-size');
});

for (const noun of ['pull requests', 'issues'] as const) {
  test(`${noun}: forced colors leave the phone sort select its native end padding (#4874)`, async () => {
    await page.viewport(390, 900);
    await media('forced-colors', 'active');
    try {
      listHeader(noun);
      draw(MANY);
      expect(
        parseFloat(getComputedStyle(select('pr-sort-select')).paddingRight),
      ).toBeLessThan(16);
    } finally {
      await media('forced-colors', 'none');
    }
  });

  for (const width of [320, 390, 768, 1280]) {
    for (const theme of ['light', 'dark'] as const) {
      for (const text of [100, 175]) {
        test(`${noun}: the sort label stays left of its arrow at ${width}px, ${theme}, ${text}% text (#4849)`, async () => {
          await page.viewport(width, 900);
          document.documentElement.setAttribute('data-theme', theme);
          document.documentElement.style.setProperty(
            'font-size',
            `${text}%`,
            'important',
          );
          const { header } = listHeader(noun);
          draw(MANY);
          expect(select('pr-sort-select').hidden).toBe(false);
          expect(overlap()).toEqual([]);
          const result = await axe.run(header);
          expect(result.violations).toEqual([]);
        });
      }
    }
  }
}
