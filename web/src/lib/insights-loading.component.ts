import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import Insights from '../routes/(app)/insights/+page.svelte';
import {
  resetDashboardRead,
  settleDashboardRead,
} from './dashboard-read.svelte.js';

// What arrives late on Insights holds its place while it is read, so nothing
// below it moves (#8453).

const realFetch = window.fetch;
const WIDTHS = [390, 768, 1280];
const HOUR = 3_600_000;

const ago = (hours: number) =>
  new Date(Date.now() - hours * HOUR).toISOString();

const item = (number: number) => ({
  forge: 'foundry',
  repo: 'somebody/app',
  number,
  title: `Item ${number}`,
  url: `https://example.test/${number}`,
  author: 'somebody',
  authorAvatarUrl: '',
  labels: [],
  createdAt: ago(number * 30),
  updatedAt: ago(1),
  ci: 'success',
});

const closedItems = Array.from({ length: 40 }, (_, i) => ({
  ...item(i + 100),
  createdAt: ago(i * 40 + 30),
  closedAt: ago(i * 12 + 1),
  closeReason: 'completed',
}));

const open = Array.from({ length: 12 }, (_, i) => item(i + 1));

type Answer = 'full' | 'empty' | 'fails';

// Holds the read of the closed issues until the returned function is called.
function holdClosed(answer: Answer) {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  window.fetch = (async (input: RequestInfo | URL) => {
    if (!/\/api\/v1\/(issues|pull-requests)\/closed$/.test(String(input)))
      return new Response('{}', { status: 404 });
    await gate;
    if (answer === 'fails') return new Response('', { status: 500 });
    return Response.json({
      windowDays: 90,
      filling: false,
      items: answer === 'full' ? closedItems : [],
    });
  }) as typeof fetch;
  return release;
}

const answerDashboard = () =>
  settleDashboardRead({
    generatedAt: new Date().toISOString(),
    forges: [],
    pullRequests: open,
    issues: open,
    repos: [],
    firstRefreshDone: true,
  } as never);

const card = (title: string) =>
  [...document.querySelectorAll('.card h2')]
    .find((h) => h.textContent?.trim() === title)
    ?.closest('.card') as HTMLElement;

const box = (title: string) => {
  const { top, height } = card(title).getBoundingClientRect();
  return { top: Math.round(top), height: Math.round(height) };
};

// The Issues tab's cards under the closed issues' read (#8502).
const LATE_AND_BELOW = [
  'Backlog',
  'Time to close',
  'Issue age',
  'Busiest repos',
];
const places = () => Object.fromEntries(LATE_AND_BELOW.map((t) => [t, box(t)]));

const closedStatus = () =>
  document.querySelector('[data-testid="closed-status"]')?.textContent?.trim();

const openTab = (tab: string) =>
  history.replaceState(history.state, '', `#${tab}`);

beforeEach(() => {
  holdClosed('empty');
  openTab('issues');
});

afterEach(() => {
  window.fetch = realFetch;
  resetDashboardRead();
  localStorage.clear();
  history.replaceState(history.state, '', location.pathname + location.search);
});

for (const width of WIDTHS) {
  for (const answer of ['full', 'empty', 'fails'] as const) {
    test(`nothing moves when the closed issues answer (${answer}) at ${width}`, async () => {
      const release = holdClosed(answer);
      await page.viewport(width, 844);
      answerDashboard();
      render(Insights);
      await document.fonts.ready;
      await expect
        .poll(() => card('Issue age')?.getAttribute('aria-busy'))
        .toBeNull();
      for (const title of ['Time to close', 'Backlog'])
        expect(card(title).getAttribute('aria-busy'), title).toBe('true');
      const before = places();

      release();

      await expect
        .poll(() => card('Backlog').getAttribute('aria-busy'))
        .toBeNull();
      expect(places()).toEqual(before);
    });
  }

  for (const [tab, titles] of [
    ['issues', ['Backlog', 'Time to close', 'Issue age']],
    ['pull-requests', ['CI status', 'Pull request age']],
  ] as const) {
    test(`the ${tab} chart cards keep their height while the dashboard is read at ${width}`, async () => {
      openTab(tab);
      await page.viewport(width, 844);
      render(Insights);
      await document.fonts.ready;
      const heights = () => titles.map((t) => box(t).height);
      await expect.poll(() => card(titles[0])).toBeTruthy();
      const before = heights();

      answerDashboard();

      await expect
        .poll(() => card(titles[titles.length - 1]).getAttribute('aria-busy'))
        .toBeNull();
      expect(heights()).toEqual(before);
    });
  }
}

for (const width of WIDTHS) {
  test(`nothing moves when the closed pull requests answer at ${width}`, async () => {
    openTab('pull-requests');
    const release = holdClosed('full');
    await page.viewport(width, 844);
    answerDashboard();
    render(Insights);
    await document.fonts.ready;
    await expect
      .poll(() => card('CI status')?.getAttribute('aria-busy'))
      .toBeNull();
    const titles = [
      'Time to merge',
      'Backlog',
      'Pull request age',
      'CI status',
    ];
    const at = () => titles.map(box);
    expect(card('Time to merge').getAttribute('aria-busy')).toBe('true');
    const before = at();

    release();

    await expect
      .poll(() => card('Backlog').getAttribute('aria-busy'))
      .toBeNull();
    expect(at()).toEqual(before);
  });
}

test('the placeholder is painted only after a wait, and says what loads', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  try {
    await page.viewport(1280, 844);
    answerDashboard();
    render(Insights);
    const skeleton = () =>
      card('Backlog').querySelector('[data-testid="list-skeleton"]') as Element;
    await expect.poll(skeleton).toBeTruthy();
    expect(skeleton().getAttribute('aria-hidden')).toBe('true');
    expect(closedStatus()).toBe('');
    const style = getComputedStyle(skeleton());
    expect(style.animationName).not.toBe('none');
    expect(style.animationDelay).toBe('0.2s');

    await vi.advanceTimersByTimeAsync(200);
    await expect.poll(closedStatus).toBe('Loading closed issues…');
  } finally {
    vi.useRealTimers();
  }
});

test('a quiet period keeps the height of the charts it has none of', async () => {
  const release = holdClosed('empty');
  await page.viewport(390, 844);
  settleDashboardRead({
    generatedAt: new Date().toISOString(),
    forges: [],
    pullRequests: [],
    issues: [],
    repos: [],
    firstRefreshDone: true,
  } as never);
  render(Insights);
  await document.fonts.ready;
  await expect
    .poll(() => card('Backlog')?.getAttribute('aria-busy'))
    .toBe('true');
  const before = places();

  release();

  await expect.poll(() => card('Backlog').getAttribute('aria-busy')).toBeNull();
  expect(places()).toEqual(before);
});
