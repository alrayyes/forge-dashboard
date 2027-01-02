import axe from 'axe-core';
import { flushSync } from 'svelte';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import {
  closedKindOf,
  compactClosed,
} from '#lib/data/closed-compact-fixture.js';
import {
  resetDashboardRead,
  settleDashboardRead,
} from '#lib/data/dashboard-read.svelte.js';
import * as Filters from '#lib/filters.js';
import Insights from './+page.svelte';

// Backlog and Time to merge on the Pull requests tab (#8504). The cards are the
// Issues tab's own two, so what they share with it is tested there; this is
// what the pull request side says and counts.

const realFetch = window.fetch;
const HOUR = 3_600_000;
const ago = (hours: number) =>
  new Date(Date.now() - hours * HOUR).toISOString();

const pull = (number: number, repo = 'somebody/app') => ({
  forge: 'github',
  repo,
  number,
  title: `Pull ${number}`,
  url: `https://example.test/${number}`,
  author: 'somebody',
  authorAvatarUrl: '',
  draft: false,
  labels: [],
  createdAt: ago(48),
  updatedAt: ago(1),
  ci: 'success',
});

const gone = (
  number: number,
  openHours: number,
  merged: boolean,
  repo?: string,
) => ({
  ...pull(number, repo),
  createdAt: ago(openHours + 1),
  closedAt: ago(1),
  mergedAt: merged ? ago(1) : null,
});

// Three merged, one of them in another repository, and one closed unmerged.
const CLOSED = [
  gone(11, 2, true),
  gone(12, 4, true),
  gone(13, 240, true, 'somebody/other'),
  gone(14, 5, false),
];

type Reply = { items?: object[]; filling?: boolean; status?: number };

function serve(pulls: Reply = {}) {
  window.fetch = (async (input: RequestInfo | URL) => {
    const kind = closedKindOf(input);
    if (kind === 'pull-requests') {
      if (pulls.status) return new Response('', { status: pulls.status });
      return compactClosed(input, pulls.items ?? CLOSED, pulls.filling);
    }
    if (kind === 'issues') return compactClosed(input, []);
    return Response.json({});
  }) as typeof fetch;
}

async function open(pulls: Reply = {}, width = 1280) {
  serve(pulls);
  await page.viewport(width, 900);
  settleDashboardRead({
    generatedAt: new Date().toISOString(),
    forges: [],
    pullRequests: [pull(1), pull(2), pull(3, 'somebody/other')],
    issues: [],
    repos: [],
    firstRefreshDone: true,
  } as never);
  render(Insights);
  await document.fonts.ready;
  await expect
    .poll(() => card('Time to merge')?.getAttribute('aria-busy'))
    .toBeNull();
}

const card = (title: string) =>
  [...document.querySelectorAll('.card h2')]
    .find((h) => h.textContent?.trim() === title)
    ?.closest('.card') as HTMLElement;

const text = (title: string) =>
  card(title).textContent?.replace(/\s+/g, ' ').trim() ?? '';

const figure = (title: string, name: string) =>
  [...card(title).querySelectorAll('dt')]
    .find((dt) => dt.textContent?.trim() === name)
    ?.nextElementSibling?.textContent?.trim();

const pressed = (title: string) =>
  card(title).querySelector('[aria-pressed="true"]')?.textContent?.trim();

beforeEach(() => {
  history.replaceState(history.state, '', '#pull-requests');
});

afterEach(() => {
  window.fetch = realFetch;
  resetDashboardRead();
  localStorage.clear();
  document.cookie.split(';').forEach((c) => {
    // biome-ignore lint/suspicious/noDocumentCookie: clears the saved filters between tests.
    document.cookie = `${c.split('=')[0].trim()}=; max-age=0; path=/`;
  });
  document.documentElement.removeAttribute('data-theme');
  history.replaceState(history.state, '', location.pathname + location.search);
});

test('the tab has Backlog and Time to merge above the cards it had', async () => {
  await open();
  const titles = [...document.querySelectorAll('.insights-cards h2')].map((h) =>
    h.textContent?.trim(),
  );
  expect(titles).toEqual([
    'Backlog',
    'Time to merge',
    'Pull request age',
    'CI status',
    'Busiest repos',
  ]);
  expect(text('Backlog')).toContain(
    'Open pull requests over the last 30 days, with what opened and closed each day. Closed includes merged.',
  );
  expect(figure('Backlog', 'Open now')).toContain('3');
  expect(text('Backlog')).toContain('30 days: 7 opened, 4 closed');
  expect(text('Time to merge')).toContain(
    'How long pull requests merged in the last 30 days had been open. Leaves out ones closed without merging.',
  );
  await expect
    .poll(() => figure('Time to merge', 'Half merged within'))
    .toBe('4 hours');
  expect(figure('Time to merge', '85% merged within')).toBe('10 days');
  expect(figure('Time to merge', 'Merged')).toBe('3');
  expect(figure('Time to merge', 'Closed without merging')).toBe('1');
  expect(
    card('Time to merge').querySelector('[data-age-bucket]')?.ariaLabel,
  ).toContain('2 merged, 67%');
});

test('a period picked on one card is picked on all four', async () => {
  await open();
  await page.getByRole('button', { name: '7 days' }).last().click();
  expect(pressed('Backlog')).toBe('7 days');
  expect(pressed('Time to merge')).toBe('7 days');
  await page.getByRole('tab', { name: 'Issues', exact: true }).click();
  await expect.poll(() => pressed('Time to close')).toBe('7 days');
  expect(pressed('Backlog')).toBe('7 days');
});

test('both cards follow the page filters', async () => {
  const state = Filters.loadState();
  state.shared.repo = 'github:somebody/other';
  serve();
  Filters.saveState(state);
  await open();
  await expect.poll(() => figure('Time to merge', 'Merged')).toBe('1');
  expect(figure('Time to merge', 'Closed without merging')).toBe('0');
  expect(text('Backlog')).toContain('30 days: 2 opened, 1 closed');
});

test('only unmerged ones are still counted', async () => {
  await open({ items: [gone(14, 5, false)] });
  await expect
    .poll(() => figure('Time to merge', 'Closed without merging'))
    .toBe('1');
  expect(figure('Time to merge', 'Half merged within')).toBe('None');
});

test('a quiet period says pull requests', async () => {
  await open({ items: [] });
  expect(text('Time to merge')).toContain(
    'No pull requests merged in the last 30 days.',
  );
});

test('a first fill says the counts may grow', async () => {
  await open({ filling: true });
  for (const title of ['Backlog', 'Time to merge'])
    expect(text(title)).toContain(
      'Still filling: the server is reading the last 90 days of closed pull requests, so these counts may grow.',
    );
});

test('a failed read says the data is unavailable', async () => {
  await open({ status: 500 });
  for (const title of ['Backlog', 'Time to merge'])
    expect(text(title)).toContain('Data unavailable');
});

const rect = (title: string) => card(title).getBoundingClientRect();

test('Backlog is as tall as the two cards beside it on a wide screen', async () => {
  await open();
  expect(rect('Time to merge').left).toBeGreaterThan(rect('Backlog').left);
  expect(rect('Time to merge').top).toBe(rect('Backlog').top);
  expect(rect('Pull request age').left).toBe(rect('Time to merge').left);
  expect(rect('Backlog').bottom).toBeGreaterThanOrEqual(
    rect('Pull request age').bottom - 1,
  );
  expect(rect('CI status').top).toBe(rect('Busiest repos').top);
});

for (const theme of ['light', 'dark']) {
  for (const width of [390, 768, 1280]) {
    test(`has no axe violations and no sideways scroll, ${theme} at ${width}`, async () => {
      document.documentElement.setAttribute('data-theme', theme);
      await open({}, width);
      await expect.poll(() => figure('Time to merge', 'Merged')).toBe('3');
      const results = await axe.run(document.body, {
        runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'],
      });
      expect(results.violations).toEqual([]);
      expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(
        window.innerWidth,
      );
    });
  }
}

// Rebuilding the choices walks every open and closed item, so it is a task of
// its own and does not lengthen the one that draws the cards (#8710).
test('emptying the title box draws the cards before the choices', async () => {
  await open();
  const box = document.querySelector<HTMLInputElement>(
    '#insights-title-filter',
  ) as HTMLInputElement;
  const type = (value: string) => {
    box.value = value;
    box.dispatchEvent(new Event('input'));
    box.dispatchEvent(new Event('change'));
  };
  const repos = () =>
    document.querySelectorAll('#shared-repo-filter input[type="checkbox"]')
      .length;
  await expect.poll(repos).toBe(2);
  type('pull 3');
  await expect.poll(() => figure('Backlog', 'Open now')).toContain('1');
  await expect.poll(repos).toBe(1);

  type('');
  flushSync();
  expect(figure('Backlog', 'Open now')).toContain('3');
  expect(repos()).toBe(1);
  await expect.poll(repos).toBe(2);
});
