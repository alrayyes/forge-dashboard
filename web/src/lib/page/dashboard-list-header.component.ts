import axe from 'axe-core';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import generated from '../../../../tests/generated/forge-capabilities.json';
import '../../../.storybook/app-styles.ts';
import { resetForgeCapabilities } from '../data/forges';
import { teachShippedForges } from '../data/forges-fixture';
import Dashboard from './Dashboard.svelte';

// The list's count sits in the section header, and Sort and Group on the search
// row under it, beside the search box (#5896). The real Dashboard
// is mounted over a stand-in answer from /api/v1/dashboard.

const table = generated as { forges: Record<string, object> };

const realFetch = window.fetch;
let unstubbed: string[] = [];
let answer: unknown = {};
// While set, the dashboard read never answers: the page is still waiting.
let holdRead = false;

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });

function forgetState() {
  sessionStorage.clear();
  localStorage.clear();
  // The filters are kept in a cookie, so a pill chosen in one test would
  // still be on in the next.
  for (const cookie of document.cookie.split(';')) {
    const name = cookie.split('=')[0].trim();
    if (name) document.cookie = `${name}=; max-age=0; path=/`;
  }
}

beforeEach(() => {
  forgetState();
  teachShippedForges();
  // The live stream never connects: the page draws what the read answered.
  vi.stubGlobal(
    'EventSource',
    class {
      addEventListener() {}
      removeEventListener() {}
      close() {}
    },
  );
  window.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
    const path = new URL(String(input), window.location.origin).pathname;
    if (path === '/api/v1/dashboard')
      return holdRead
        ? new Promise<Response>(() => {})
        : Promise.resolve(json(answer));
    if (path === '/api/v1/status')
      return Promise.resolve(json({ phase: 'ready', version: 'dev' }));
    if (path === '/api/v1/settings/filter-state')
      return Promise.resolve(json({}));
    if (path === '/api/v1/issues/details')
      return Promise.resolve(json({ issues: [] }));
    unstubbed.push(`${init?.method ?? 'GET'} ${path}`);
    return Promise.resolve(json({ error: 'not stubbed' }, 404));
  }) as typeof fetch;
});

afterEach(() => {
  forgetState();
  window.fetch = realFetch;
  holdRead = false;
  vi.unstubAllGlobals();
  resetForgeCapabilities();
  expect(unstubbed, 'requests with no stubbed answer').toEqual([]);
  unstubbed = [];
});

const stamp = new Date().toISOString();

const pr = (number: number, title: string, forge: string, repo: string) => ({
  forge,
  repo,
  number,
  title,
  url: `https://example.com/${number}`,
  author: 'claude',
  ci: 'success',
  labels: [],
  createdAt: stamp,
  updatedAt: stamp,
});

function answerWith(
  forges: string[],
  pullRequests: object[],
  issues: object[] = [],
) {
  answer = {
    generatedAt: stamp,
    forges: forges.map((forge) => ({
      forge,
      reachable: true,
      repoCount: 2,
      capabilities: { ...table.forges[forge] },
    })),
    repos: [],
    pullRequests,
    issues,
    openIssueCount: issues.length,
    readIntervalSeconds: 30,
  };
}

const PULLS = [
  pr(1, 'Wiki PR', 'github', 'acme/wiki'),
  pr(2, 'App PR one', 'github', 'acme/app'),
  pr(3, 'App PR two', 'github', 'acme/app'),
];

const find = (selector: string) =>
  document.querySelector(selector) as HTMLElement;
const WANTED =
  '#result-count, #issue-hidden-count, #title-filter, #pr-sort-select, #shared-group-select, .live-control';
// DOM order, which is the Tab and reading order.
const order = (within: string) =>
  [...document.querySelectorAll<HTMLElement>(`${within} :is(${WANTED})`)].map(
    (el) => el.id || 'live',
  );
const SEARCH_ROW = ['title-filter', 'pr-sort-select', 'shared-group-select'];

async function mount(
  view: 'pulls' | 'issues',
  width: number,
  settingsHiddenIssueCount = 0,
) {
  answerWith(
    ['github'],
    PULLS,
    PULLS.map((p) => ({ ...p, author: 'sam' })),
  );
  answer = { ...(answer as object), settingsHiddenIssueCount };
  await page.viewport(width, 900);
  await render(Dashboard, { view });
  await expect
    .poll(() => find('#result-count')?.textContent, { timeout: 5000 })
    .toContain('3');
}

for (const view of ['pulls', 'issues'] as const) {
  for (const width of [1280, 390]) {
    test(`${view} at ${width}px: Sort and Group follow the search box, under the header`, async () => {
      await mount(view, width);

      expect(order('.board-head')).toEqual(
        view === 'issues'
          ? ['result-count', 'issue-hidden-count', 'live']
          : ['result-count', 'live'],
      );
      expect(order('.filter-bar-top')).toEqual(SEARCH_ROW);
      // One count only.
      expect(document.querySelector('#issue-count')).toBeNull();
      await expect.element(find('#pr-sort-select')).toBeVisible();
      await expect.element(find('#shared-group-select')).toBeVisible();
      expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width);
      expect((await axe.run(find('section.board'))).violations).toEqual([]);
    });
  }
}

test('on a desktop the search box, Sort and Group share one line', async () => {
  await mount('pulls', 1280);
  const [search, sort, group] = SEARCH_ROW.map((id) =>
    find(`#${id}`).getBoundingClientRect(),
  );
  const middle = (r: DOMRect) => r.top + r.height / 2;
  expect(Math.abs(middle(sort) - middle(search))).toBeLessThan(2);
  expect(Math.abs(middle(group) - middle(search))).toBeLessThan(2);
  expect(sort.left).toBeGreaterThan(search.right);
  expect(group.left).toBeGreaterThan(sort.right);
  // The box takes the room the selects leave.
  expect(search.width).toBeGreaterThan(sort.width * 2);
});

// The header, then the search and filters, then the rows, all in one panel
// (#5896, criterion 1). The panel is the card, so the bar draws none of its own.
for (const view of ['pulls', 'issues'] as const) {
  for (const width of [1280, 390]) {
    test(`${view} at ${width}px: one panel holds the header, the search and the rows`, async () => {
      await mount(view, width);
      await expect.element(find('.filter-bar')).toBeVisible();

      const panel = find('section.board');
      const parts = [
        ...panel.querySelectorAll<HTMLElement>(
          '.board-head, .filter-bar, .list-region',
        ),
      ].map((el) => el.classList[0]);
      expect(parts).toEqual(['board-head', 'filter-bar', 'list-region']);
      const bar = getComputedStyle(find('.filter-bar'));
      expect(bar.boxShadow).toBe('none');
      expect([bar.borderTopWidth, bar.borderLeftWidth]).toEqual(['0px', '0px']);
      expect(bar.marginBottom).toBe('0px');
      expect(bar.borderBottomWidth).toBe('1px');
      expect((await axe.run(panel)).violations).toEqual([]);
    });
  }
}

// The panel clips to its rounded corners, which must not cut off a list of
// choices opened from a filter when there are few rows under it.
test('a held pick under the filters is inset from the edge of the panel', async () => {
  await mount('issues', 390);
  const line = document.createElement('p');
  line.className = 'held-pick';
  line.textContent = 'Label bug is not offered here.';
  find('section.board > .held-picks').append(line);
  const panel = find('section.board').getBoundingClientRect();
  const box = line.getBoundingClientRect();
  expect(box.left - panel.left).toBeGreaterThanOrEqual(12);
  expect(panel.right - box.right).toBeGreaterThanOrEqual(12);
});

test('a filter list opened on a short board is not clipped by the panel', async () => {
  await mount('pulls', 1280);
  const panel = find('section.board');
  expect(getComputedStyle(panel).overflow).toBe('clip');

  await page.elementLocator(find('.filter-bar .label-filter-button')).click();
  await expect
    .poll(() => getComputedStyle(panel).overflow, { timeout: 5000 })
    .toBe('visible');
});

test('on a phone Sort and Group share a row under the search box, as 44px targets', async () => {
  await mount('pulls', 390);
  const search = find('#title-filter').getBoundingClientRect();
  const sort = find('#pr-sort-select').getBoundingClientRect();
  const group = find('#shared-group-select').getBoundingClientRect();
  expect(sort.top).toBe(group.top);
  expect(sort.top).toBeGreaterThanOrEqual(search.bottom);
  expect(search.width).toBeGreaterThan(sort.width + group.width);
  expect(sort.height).toBeGreaterThanOrEqual(44);
  expect(group.height).toBeGreaterThanOrEqual(44);
});

test('on a desktop the search row holds a disabled Clear filters on an unfiltered list (#6171)', async () => {
  await mount('pulls', 1280);
  const clear = find('#clear-filters-button') as HTMLButtonElement;
  expect(clear.disabled).toBe(true);
  expect(clear.getClientRects()).toHaveLength(1);
  const search = find('#title-filter').getBoundingClientRect();
  expect(clear.getBoundingClientRect().top).toBeLessThan(search.bottom);
});

// "N hidden" is always in the header, after the count: plain text at 0, a link to
// Settings above it, since the settings are what hide an issue (#5896).
for (const [count, link] of [
  [0, false],
  [2, true],
] as const) {
  test(`issues: ${count} hidden by settings reads "${count} hidden" in the header`, async () => {
    await mount('issues', 1280, count);
    await expect
      .poll(() => find('#issue-hidden-count')?.textContent?.trim(), {
        timeout: 5000,
      })
      .toBe(`${count} hidden`);
    const el = find('#issue-hidden-count');
    expect(el.closest('.board-head')).not.toBeNull();
    const anchor = el.matches('a') ? el : el.querySelector('a');
    expect(anchor !== null).toBe(link);
    if (anchor)
      expect(anchor.getAttribute('href')).toBe('/settings.html#issue-settings');
    // The link names what it opens and keeps the visible words in its name
    // (WCAG 2.5.3).
    if (anchor) {
      const name = anchor.getAttribute('aria-label') ?? '';
      expect(name).toBe(`${count} hidden by your settings, open Settings`);
      expect(name).toContain(anchor.textContent?.trim());
    }
    // After the count.
    expect(order('.board-head')).toEqual([
      'result-count',
      'issue-hidden-count',
      'live',
    ]);
    // The old note under the header is gone.
    expect(document.querySelector('#issue-settings-note')).toBeNull();
  });
}

// Above 0 the Issues "N hidden" is a dashed button like the one on Pull requests:
// a 44px target on a phone, the 30px control above it (#5896, criterion 8).
for (const [width, min] of [
  [390, 44],
  [1280, 30],
] as const) {
  test(`issues at ${width}px: the "N hidden" link is ${min}px tall or more`, async () => {
    await mount('issues', width, 2);
    await expect
      .poll(() => find('#issue-hidden-count a')?.textContent?.trim(), {
        timeout: 5000,
      })
      .toBe('2 hidden');
    const link = find('#issue-hidden-count a');
    const box = link.getBoundingClientRect();
    expect(box.height).toBeGreaterThanOrEqual(min);
    if (width > 760) expect(box.height).toBeLessThan(44);
    expect(getComputedStyle(link).borderTopStyle).toBe('dashed');
    const resting = getComputedStyle(link).borderTopColor;
    await page.getByRole('link', { name: /hidden by your settings/ }).hover();
    expect(getComputedStyle(link).borderTopColor).not.toBe(resting);
    expect(
      (await axe.run(find('section.board .board-head'))).violations,
    ).toEqual([]);
  });
}

test('issues: nothing is drawn for hidden issues until the settings are known', async () => {
  holdRead = true;
  await page.viewport(1280, 900);
  await render(Dashboard, { view: 'issues' });
  await expect.element(find('.board-head h1')).toBeVisible();
  expect(document.querySelector('#issue-hidden-count')).toBeNull();
});

// The count is in the header and the pager in the list's footer, never among
// the filters, in the bar or in a phone's sheet (#6171).
for (const view of ['pulls', 'issues'] as const) {
  for (const width of [1280, 390]) {
    test(`${view} at ${width}px: the pager is under the rows, outside the filters`, async () => {
      const many = Array.from({ length: 60 }, (_, i) =>
        pr(i + 1, `Row ${i + 1}`, 'github', 'acme/app'),
      );
      answerWith(['github'], many, many);
      await page.viewport(width, 900);
      await render(Dashboard, { view });
      const pager = view === 'pulls' ? '#pr-pagination' : '#issue-pagination';
      await expect
        .poll(() => find(pager)?.getClientRects().length, { timeout: 5000 })
        .toBeGreaterThan(0);

      expect(find(pager).closest('.list-region')).not.toBeNull();
      for (const panel of [
        '.filter-bar',
        '#filter-controls',
        '#filter-sheet',
      ]) {
        expect(find(panel)).not.toBeNull();
        expect(
          find(panel).querySelector(
            '.pagination, #result-count, [id$="-pagination"]',
          ),
        ).toBeNull();
      }
    });
  }
}
