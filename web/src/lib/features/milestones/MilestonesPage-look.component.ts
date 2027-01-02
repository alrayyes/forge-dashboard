import axe from 'axe-core';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import { body, LIST, ready, server } from '../../data/milestones-page-fixture';
import { AXE_TAGS } from '../../dialogs/dialog-axe';
import MilestonesPage from './MilestonesPage.svelte';

// How the Milestones page looks with the app's styles (#8259): axe finds
// nothing in either scheme, nothing scrolls sideways, and every control is 44px
// on a phone. The page's behaviour is in MilestonesPage.component.ts.

const realFetch = window.fetch;

const SIZES: [number, number][] = [
  [1280, 900],
  [768, 900],
  [390, 844],
  [320, 640],
  [740, 320],
  [480, 270],
];
const SCHEMES = ['light', 'dark'] as const;

const LONG =
  'Move the settings pages to the new layout without losing anyone’s saved choices along the way';
// The fixture, then a name too long for one line and a milestone with nothing
// in it, both last by due date.
const LOOKS = [
  ...LIST,
  { ...LIST[0], number: 6, title: LONG, dueOn: null },
  {
    ...LIST[0],
    number: 7,
    title: 'Ideas',
    dueOn: null,
    openCount: 0,
    closedCount: 0,
  },
];

async function open(width: number, height: number, scheme: 'light' | 'dark') {
  document.documentElement.setAttribute('data-theme', scheme);
  // What the first query and a search that matches nothing answer.
  const open = LOOKS.filter((x) => x.state === 'open');
  window.fetch = server((query) =>
    query.get('q') ? body([], { all: LOOKS.length }) : body(open),
  );
  await page.viewport(width, height);
  await render(MilestonesPage);
  await expect.element(ready()).toBeVisible();
  await document.fonts.ready;
}

beforeEach(() => {
  document.documentElement.setAttribute('data-theme', 'light');
});
afterEach(() => {
  window.fetch = realFetch;
  document.body.replaceChildren();
  document.documentElement.removeAttribute('data-theme');
});

const violations = async () =>
  (await axe.run(document.body, { runOnly: AXE_TAGS })).violations.map(
    (v) => `${v.id}: ${v.help}`,
  );

for (const [width, height] of SIZES) {
  for (const scheme of SCHEMES) {
    const at = `${width}x${height}, ${scheme}`;

    test(`${at}: axe finds nothing`, async () => {
      await open(width, height, scheme);
      expect(await violations()).toEqual([]);
    });

    test(`${at}: the page does not scroll sideways`, async () => {
      await open(width, height, scheme);
      const root = document.documentElement;
      expect(root.scrollWidth).toBeLessThanOrEqual(root.clientWidth);
    });
  }
}

test('axe finds nothing on the empty state, light and dark', async () => {
  for (const scheme of SCHEMES) {
    await open(390, 844, scheme);
    // On a phone the search box lives in the Filters sheet.
    await userEvent.click(
      page.getByRole('button', { name: 'Filters', exact: true }),
    );
    await userEvent.fill(page.getByLabelText('Search milestones'), 'roadmap');
    await userEvent.click(page.getByRole('button', { name: /^Show/ }));
    await expect
      .element(page.getByText(/No open milestone matches/).first())
      .toBeVisible();
    expect(await violations()).toEqual([]);
    document.body.replaceChildren();
  }
});

test('at 390px every control is at least 44px', async () => {
  await open(390, 844, 'light');
  const small = [
    ...document.querySelectorAll(
      'button:not(.filter-pill), select, input, .mile-row a, .pagination a',
    ),
  ]
    .filter((el) => (el as HTMLElement).offsetParent !== null)
    .map((el) => ({
      el,
      box: (el as HTMLElement).getBoundingClientRect(),
    }))
    .filter(({ box }) => box.height < 43.5)
    .map(
      ({ el, box }) =>
        `${el.tagName}.${el.className} ${el.textContent?.slice(0, 20)} ${Math.round(box.height)}px`,
    );
  expect(small).toEqual([]);
});

test('an overdue row has an amber left edge, a done row a green one', async () => {
  await open(1280, 900, 'light');
  const rows = [...document.querySelectorAll('.mile-row')] as HTMLElement[];
  const edge = (r: HTMLElement) => getComputedStyle(r).borderLeftColor;
  expect(edge(rows[0])).not.toBe(edge(rows[1]));
  expect(edge(rows[3])).not.toBe(edge(rows[1]));
  expect(edge(rows[3])).not.toBe(edge(rows[0]));
});

test('the filter controls are the shared sizes: 32px pills and fields above a phone, a 44px hit area on one', async () => {
  await open(1280, 900, 'light');
  for (const el of document.querySelectorAll(
    '.filter-bar .filter-pill, .filter-bar .filter-field, .filter-bar .clear-filters',
  )) {
    expect(el.getBoundingClientRect().height, el.className).toBe(32);
  }
  document.body.replaceChildren();
  await open(390, 844, 'light');
  await userEvent.click(
    page.getByRole('button', { name: 'Filters', exact: true }),
  );
  await expect
    .element(page.getByRole('dialog', { name: 'Filters' }))
    .toBeVisible();
  const field = document.querySelector('#milestones-search') as HTMLElement;
  expect(field.getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
  for (const el of document.querySelectorAll('.filter-pill')) {
    expect(el.getBoundingClientRect().height).toBe(32);
  }
});

for (const [width, height] of [
  [390, 844],
  [768, 900],
] as const) {
  for (const scheme of SCHEMES) {
    test(`${width}x${height}, ${scheme}: axe finds nothing with the Filters sheet open`, async () => {
      await open(width, height, scheme);
      if (width > 760) return;
      await userEvent.click(
        page.getByRole('button', { name: 'Filters', exact: true }),
      );
      await expect
        .element(page.getByRole('dialog', { name: 'Filters' }))
        .toBeVisible();
      expect(await violations()).toEqual([]);
    });
  }
}

// The pager is the shared one: Previous, the page numbers and Next sit
// together in .pagination-pages with the gap the other lists use, not spread
// across the card (#8417).
test('the pager groups Previous, the pages and Next, as the other lists do', async () => {
  const many = Array.from({ length: 60 }, (_, i) => ({
    ...LIST[0],
    number: 100 + i,
    title: `Milestone ${i}`,
    dueOn: null,
  }));
  document.documentElement.setAttribute('data-theme', 'dark');
  window.fetch = server(() => body(many.slice(0, 25), { total: many.length }));
  await page.viewport(1280, 900);
  await render(MilestonesPage);
  await expect.element(ready()).toBeVisible();
  const group = document.querySelector('.pagination .pagination-pages');
  expect(group, 'a .pagination-pages group').not.toBeNull();
  const box = (el: Element) => el.getBoundingClientRect();
  const buttons = [...(group as Element).querySelectorAll('button')];
  expect(buttons.map((b) => b.textContent)).toEqual([
    'Previous',
    '1',
    '2',
    '3',
    'Next',
  ]);
  const gap = Number.parseFloat(getComputedStyle(group as Element).columnGap);
  for (let i = 1; i < buttons.length; i++) {
    const between = box(buttons[i]).left - box(buttons[i - 1]).right;
    expect(between, buttons[i].textContent ?? '').toBeCloseTo(gap, 0);
  }
  expect(document.querySelector('.mb-pagination')).toBeNull();
});

const all = (selector: string) => [
  ...document.querySelectorAll<HTMLElement>(selector),
];
const box = (el: Element) => el.getBoundingClientRect();

test('the name is 15px, weight 600, and wraps in full (#8493)', async () => {
  for (const [width, height] of [
    [1280, 900],
    [390, 844],
  ]) {
    await open(width, height, 'light');
    const title = all('.mile-title').find(
      (el) => el.textContent?.trim() === LONG,
    ) as HTMLElement;
    const style = getComputedStyle(title);
    expect(style.fontSize).toBe('15px');
    expect(style.fontWeight).toBe('600');
    expect(style.whiteSpace).toBe('normal');
    expect(title.scrollWidth).toBeLessThanOrEqual(title.clientWidth);
    document.body.replaceChildren();
  }
});

test('above 760px every progress column is 220px and starts at one place (#8493)', async () => {
  for (const width of [1280, 768]) {
    await open(width, 900, 'light');
    const columns = all('.mile-progress').map(box);
    expect(columns.map((c) => c.width)).toEqual(columns.map(() => 220));
    expect(new Set(columns.map((c) => c.left)).size).toBe(1);
    document.body.replaceChildren();
  }
});

test('at 760px and below progress is under the text, full width (#8493)', async () => {
  for (const width of [760, 390]) {
    await open(width, 844, 'light');
    for (const row of all('.mile-row')) {
      const text = box(row.querySelector('.mile-text') as Element);
      const progress = box(row.querySelector('.mile-progress') as Element);
      expect(progress.top).toBeGreaterThanOrEqual(text.bottom);
      expect(progress.width).toBeCloseTo(text.width, 0);
    }
    document.body.replaceChildren();
  }
});

test('a phone’s repository link stays on top of the title’s hit area (#8493)', async () => {
  await open(390, 844, 'light');
  const link = all('.mile-row a.repo-link')[0];
  const at = box(link);
  expect(document.elementFromPoint(at.left + 2, at.top + 1)).toBe(link);
});

test('a milestone with no issues has the grey edge (#8493)', async () => {
  await open(1280, 900, 'light');
  const edge = (name: string) =>
    getComputedStyle(
      all('.mile-row').find((r) => r.dataset.edge === name) as HTMLElement,
    ).borderLeftColor;
  expect(edge('empty')).not.toBe(edge('done'));
  expect(edge('empty')).not.toBe(edge('open'));
});
