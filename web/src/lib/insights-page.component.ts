import axe from 'axe-core';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import Insights from '../routes/(app)/insights/+page.svelte';
import {
  resetDashboardRead,
  settleDashboardRead,
} from './dashboard-read.svelte.js';
import { dialogAxe } from './dialog-axe';

// The Insights page, mounted with the app's styles over a stubbed API.

const realFetch = window.fetch;

const pull = (forge: string, number: number, extra: object = {}) => ({
  forge,
  repo: 'somebody/app',
  number,
  title: `Pull ${number}`,
  url: `https://example.test/${number}`,
  author: 'somebody',
  labels: [],
  createdAt: new Date().toISOString(),
  updatedAt: new Date().toISOString(),
  ci: 'success',
  ...extra,
});

const all = (selector: string) => [
  ...document.querySelectorAll<HTMLElement>(selector),
];

async function open({
  pullRequests = [] as object[],
  issues = [] as object[],
  width = 1280,
} = {}) {
  await page.viewport(width, 844);
  settleDashboardRead({
    generatedAt: new Date().toISOString(),
    forges: [],
    pullRequests,
    issues,
    repos: [],
    firstRefreshDone: true,
  } as never);
  return render(Insights);
}

async function axeViolations() {
  const result = await axe.run(document.body, {
    runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'],
  });
  return result.violations.map((v) => v.id);
}

beforeEach(() => {
  // No saved filters on the server, and nothing else is asked for.
  window.fetch = (() =>
    Promise.resolve(
      new Response('{}', { status: 404 }),
    )) as unknown as typeof fetch;
});

afterEach(() => {
  window.fetch = realFetch;
  resetDashboardRead();
  // The filter state is a cookie, so one test's picks would reach the next.
  for (const cookie of document.cookie.split(';')) {
    const name = cookie.split('=')[0].trim();
    // biome-ignore lint/suspicious/noDocumentCookie: clearing test state
    if (name) document.cookie = `${name}=; max-age=0; path=/`;
  }
  localStorage.clear();
});

test('Busiest repos lists the same name on two forges apart, each with its forge', async () => {
  await open({ pullRequests: [pull('foundry', 1), pull('citadel', 2)] });

  await expect.poll(() => all('#repo-pr-ranking .rank-row').length).toBe(2);
  const marks = all('#repo-pr-ranking .rank-row .forge-badge').map((el) =>
    el.textContent?.trim().toLowerCase(),
  );
  expect(marks.sort((a, b) => String(a).localeCompare(String(b)))).toEqual([
    'citadel',
    'foundry',
  ]);
  expect(await axeViolations()).toEqual([]);
});

test('filters that hide everything say so, are announced, and can be cleared', async () => {
  await open({ pullRequests: [pull('foundry', 1)] });
  await page.getByLabelText('Filter by title').fill('nothing like it');

  const status = page.getByRole('status').filter({
    hasText: 'Your filters match no open pull requests.',
  });
  await expect.element(status).toBeInTheDocument();
  expect(document.querySelector('#ci-status-empty')?.textContent?.trim()).toBe(
    'No pull requests match your filters.',
  );
  expect(await axeViolations()).toEqual([]);

  await page.getByRole('button', { name: 'Clear filters' }).click();

  await expect.poll(() => all('#ci-status-chart').length).toBe(1);
  await expect.element(page.getByLabelText('Filter by title')).toHaveValue('');
  expect(document.activeElement?.getAttribute('role')).toBe('search');
});

test('with nothing open at all the cards keep their wording', async () => {
  await open();

  await expect
    .poll(() => document.querySelector('#ci-status-empty')?.textContent?.trim())
    .toBe('No open pull requests.');
  expect(document.body.textContent).not.toContain('Your filters match');
});

test('a screen reader gets each chart number once, from its table', async () => {
  await open({
    pullRequests: [pull('foundry', 1)],
    issues: [pull('foundry', 2)],
  });

  await expect.poll(() => all('#ci-status-chart').length).toBe(1);
  // The CI chart's links are read (#6197); nothing else in it is.
  const spoken = document.createTreeWalker(
    document.getElementById('ci-status-chart') as Node,
    NodeFilter.SHOW_TEXT,
  );
  while (spoken.nextNode()) {
    const text = spoken.currentNode.textContent?.trim();
    const holder = spoken.currentNode.parentElement;
    if (text) expect(holder?.closest('a, [aria-hidden]'), text).not.toBeNull();
  }
  for (const id of ['ci-status', 'pr-age', 'issue-age']) {
    const chart = document.getElementById(`${id}-chart`);
    if (id !== 'ci-status')
      expect(chart?.getAttribute('aria-hidden'), id).toBe('true');
    expect(
      document.getElementById(`${id}-table`)?.closest('[aria-hidden]'),
      id,
    ).toBeNull();
  }
});

test('Busiest repos reads each repository and its count as one list item', async () => {
  await open({ pullRequests: [pull('foundry', 1), pull('foundry', 2)] });

  const list = page.getByRole('list', { name: 'Pull requests' });
  await expect.element(list).toBeInTheDocument();
  const items = list.getByRole('listitem').elements();
  expect(
    items.map((li) => li.textContent?.replace(/\s+/g, ' ').trim()),
  ).toEqual(['foundry somebody/app 2']);
  expect(await axeViolations()).toEqual([]);
});

const card = (name: string) => {
  const heading = all('.insights-wrap h2').find((h) => h.textContent === name);
  const box = heading?.closest('.card') ?? document.createElement('div');
  return box.getBoundingClientRect();
};

const noOverflow = () =>
  document.documentElement.scrollWidth <= window.innerWidth;

test('a wide screen pairs the charts and spans Filters and Busiest repos', async () => {
  await open({ pullRequests: [pull('foundry', 1)], width: 1600 });
  await expect.poll(() => all('#ci-status-chart').length).toBe(1);

  const wrap = document.querySelector('.insights-wrap') as HTMLElement;
  expect(wrap.getBoundingClientRect().width).toBe(1400);
  expect(card('Filters').width).toBe(1400);
  expect(card('Busiest repos').width).toBe(1400);
  for (const [left, right] of [
    ['CI status', 'Pull request age'],
    ['Issue age', 'API rate limits'],
  ]) {
    expect(card(left).top, left).toBe(card(right).top);
    expect(card(left).right, left).toBeLessThan(card(right).left);
  }
  expect(card('Busiest repos').top).toBeGreaterThan(card('Issue age').bottom);
  expect(noOverflow()).toBe(true);
});

test.each([1280, 1099, 390])('no sideways scroll at %ipx', async (width) => {
  await open({ pullRequests: [pull('foundry', 1)], width });
  await expect.poll(() => all('#ci-status-chart').length).toBe(1);

  expect(noOverflow()).toBe(true);
  const paired = card('CI status').top === card('Pull request age').top;
  expect(paired).toBe(width >= 1100);
  expect(await axeViolations()).toEqual([]);
});

const sheet = () =>
  document.querySelector<HTMLDialogElement>('#insights-filter-sheet');

test('a phone folds the filters behind a button with a summary', async () => {
  await open({ pullRequests: [pull('foundry', 1)], width: 390 });
  await expect.poll(() => all('#ci-status-chart').length).toBe(1);

  const trigger = page.getByRole('button', { name: 'Filters', exact: true });
  await expect.element(trigger).toBeVisible();
  await expect
    .element(page.getByLabelText('Filter by title'))
    .not.toBeVisible();
  expect(document.body.textContent).toContain('No filters');
  expect(
    document.getElementById('ci-status-chart')?.getBoundingClientRect().bottom,
  ).toBeLessThan(700);

  await trigger.click();
  expect(sheet()?.open).toBe(true);
  await page.getByLabelText('Filter by title').fill('nothing like it');
  // axe skips contrast inside the open sheet, so the helper keeps a copy of it
  // and checks that at the end, once the sheet has closed.
  const sheetAxe = dialogAxe(() => sheet() as HTMLDialogElement);
  expect(
    await sheetAxe.clean(document.body, [
      'wcag2a',
      'wcag2aa',
      'wcag21a',
      'wcag21aa',
    ]),
  ).toEqual([]);
  await page.getByRole('button', { name: 'Done' }).click();

  expect(sheet()?.open).toBe(false);
  expect(document.querySelector('.insights-filter-summary')?.textContent).toBe(
    'Title "nothing like it"',
  );
  await expect
    .poll(() => document.activeElement?.textContent?.trim())
    .toBe('Filters');
  expect(noOverflow()).toBe(true);
  expect(await axeViolations()).toEqual([]);

  await page.getByRole('button', { name: 'Clear filters' }).click();
  await expect
    .poll(() => document.activeElement?.textContent?.trim())
    .toBe('Filters');
  expect(await sheetAxe.contrastClean(), 'contrast').toEqual([]);
});

test('the phone summary names picks as their controls write them', async () => {
  await open({
    pullRequests: [
      pull('foundry', 1, {
        repo: 'Somebody/App',
        author: 'Somebody',
        labels: [{ name: 'Bug', color: 'ff0000' }],
      }),
      pull('foundry', 2, { repo: 'other/tool', author: 'other' }),
      // Enough left after each pick for the next control to stay offered.
      pull('foundry', 3, { repo: 'Somebody/App', author: 'other' }),
      pull('foundry', 4, {
        repo: 'Somebody/App',
        author: 'Somebody',
        labels: [{ name: 'Docs', color: '00ff00' }],
      }),
    ],
    width: 390,
  });
  await page.getByRole('button', { name: 'Filters', exact: true }).click();
  for (const [filter, choice] of [
    ['Repo', 'Somebody/App'],
    ['Author', 'Somebody'],
    ['Label', 'Bug'],
  ]) {
    const id = `shared-${filter.toLowerCase()}-filter`;
    const button = () => document.getElementById(`${id}-button`) as HTMLElement;
    button().click();
    await page.getByRole('checkbox', { name: choice, exact: true }).click();
    button().click();
  }
  await page.getByRole('button', { name: 'Done' }).click();

  await expect
    .poll(() => document.querySelector('.insights-filter-summary')?.textContent)
    .toBe('Repo Somebody/App, Author Somebody, Label Bug');
});

test('the phone sheet announces that the filters match nothing', async () => {
  await open({ pullRequests: [pull('foundry', 1)], width: 390 });
  await page.getByRole('button', { name: 'Filters', exact: true }).click();
  await page.getByLabelText('Filter by title').fill('nothing like it');

  await expect
    .poll(
      () =>
        sheet()?.querySelector('#insights-filter-sheet-status')?.textContent,
    )
    .toBe('Your filters match no open pull requests.');
});

test.each([768, 1280])('at %ipx the filters stay open', async (width) => {
  await open({ pullRequests: [pull('foundry', 1)], width });

  await expect.element(page.getByLabelText('Filter by title')).toBeVisible();
  await expect
    .element(page.getByRole('button', { name: 'Filters', exact: true }))
    .not.toBeInTheDocument();
  expect(await axeViolations()).toEqual([]);
});

// The layout keeps reading after the first complete answer, and Insights shows
// each one: the charts and the rate limits follow, and a reset time that has
// passed gives way to the next one instead of staying on "resets within a
// minute".
test.each([390, 768, 1280])(
  'a later answer updates the charts and rate limits at %ipx',
  async (width) => {
    const budget = (remaining: number, resetsAt: string) => ({
      name: 'rest',
      limit: 5000,
      remaining,
      resetsAt,
    });
    const answer = (
      pullRequests: object[],
      remaining: number,
      resetsAt: string,
    ) =>
      ({
        generatedAt: new Date().toISOString(),
        forges: [
          {
            forge: 'foundry',
            rateLimits: [budget(remaining, resetsAt)],
          },
        ],
        pullRequests,
        issues: [],
        repos: [],
        firstRefreshDone: true,
      }) as never;
    const past = new Date(Date.now() - 60_000).toISOString();
    const later = new Date(Date.now() + 30 * 60_000).toISOString();

    await page.viewport(width, 844);
    settleDashboardRead(answer([pull('foundry', 1)], 100, past));
    await render(Insights);
    await expect.poll(() => all('#repo-pr-ranking .rank-row').length).toBe(1);
    await expect
      .poll(() => all('.rate-limit-reset')[0]?.textContent?.trim())
      .toContain('resets within a minute');

    settleDashboardRead(
      answer(
        [pull('foundry', 1), pull('foundry', 2, { repo: 'a/b' })],
        4000,
        later,
      ),
    );

    await expect.poll(() => all('#repo-pr-ranking .rank-row').length).toBe(2);
    await expect
      .poll(() => all('.rate-limit-reset')[0]?.textContent)
      .toMatch(/^resets at /);
    expect(await axeViolations()).toEqual([]);
  },
);
