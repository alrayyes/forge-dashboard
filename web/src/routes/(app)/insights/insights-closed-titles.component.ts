import axe from 'axe-core';
import { flushSync } from 'svelte';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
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
import Insights from './+page.svelte';

// The closed lists are read without titles until a title search needs them
// (#8702).

const realFetch = window.fetch;
const ago = (hours: number) =>
  new Date(Date.now() - hours * 3_600_000).toISOString();

const closed = (title: string, number: number) => ({
  forge: 'foundry',
  repo: 'somebody/app',
  number,
  title,
  author: 'somebody',
  labels: [],
  createdAt: ago(5),
  closedAt: ago(1),
  closeReason: 'completed',
});

const ITEMS = [closed('Fix the parser', 1), closed('Write the docs', 2)];

// Every closed read asked for. A titled one waits for `release`.
function serve({ titlesFail = false } = {}) {
  const asked: string[] = [];
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  window.fetch = (async (input: RequestInfo | URL) => {
    const kind = closedKindOf(input);
    if (!kind) return new Response('{}', { status: 404 });
    const url = String(input);
    asked.push(url);
    if (url.includes('titles=true')) {
      await gate;
      if (titlesFail) return new Response('', { status: 500 });
    }
    return compactClosed(input, kind === 'issues' ? ITEMS : []);
  }) as typeof fetch;
  return { asked, release };
}

async function open() {
  await page.viewport(1280, 900);
  history.replaceState(history.state, '', '#issues');
  settleDashboardRead({
    generatedAt: new Date().toISOString(),
    forges: [],
    pullRequests: [],
    issues: [],
    repos: [],
    firstRefreshDone: true,
  } as never);
  await render(Insights);
  flushSync();
}

const timeCard = () =>
  [...document.querySelectorAll('.card h2')]
    .find((h) => h.textContent?.trim() === 'Time to close')
    ?.closest('.card') as HTMLElement;

const busy = () => timeCard().getAttribute('aria-busy');

const closedFigure = () => {
  const label = [...timeCard().querySelectorAll('dt')].find(
    (dt) => dt.textContent?.trim() === 'Closed',
  );
  return label?.nextElementSibling?.textContent?.trim();
};

const titleBox = () => page.getByLabelText('Filter by title');

const forget = () => {
  for (const cookie of document.cookie.split(';')) {
    const name = cookie.split('=')[0].trim();
    // biome-ignore lint/suspicious/noDocumentCookie: clearing test state
    if (name) document.cookie = `${name}=; max-age=0; path=/`;
  }
  localStorage.clear();
};

beforeEach(forget);

afterEach(() => {
  window.fetch = realFetch;
  resetDashboardRead();
  history.replaceState(history.state, '', location.pathname + location.search);
  forget();
});

test('reads no titles until the title box holds a term', async () => {
  const { asked, release } = serve();
  await open();
  await expect.poll(closedFigure).toBe('2');
  expect(asked.filter((url) => url.includes('titles'))).toEqual([]);

  await titleBox().fill('parser');
  // Nothing that ignores the term is drawn while the titles are on their way.
  await expect.poll(busy).toBe('true');
  release();
  await expect.poll(closedFigure).toBe('1');
  expect(busy()).toBeNull();
  expect(asked.filter((url) => url.includes('titles'))).toHaveLength(2);
});

// The charts follow the box after a pause (#8710), so until then they have no
// term to wait for titles for.
test('a letter leaves the cards drawn until the pause ends', async () => {
  const { release } = serve();
  await open();
  await expect.poll(closedFigure).toBe('2');
  const box = document.querySelector(
    '#insights-title-filter',
  ) as HTMLInputElement;
  vi.useFakeTimers();
  try {
    box.value = 'p';
    box.dispatchEvent(new Event('input'));
    flushSync();
    expect(busy()).toBeNull();
    expect(closedFigure()).toBe('2');
    vi.runAllTimers();
    flushSync();
    expect(busy()).toBe('true');
  } finally {
    vi.useRealTimers();
  }
  release();
  await expect.poll(closedFigure).toBe('1');
});

test('a saved term asks for titles at once', async () => {
  const { asked, release } = serve();
  // biome-ignore lint/suspicious/noDocumentCookie: a saved pick
  document.cookie = `forge-board-filters=${encodeURIComponent(
    JSON.stringify({
      shared: { title: 'parser' },
      pr: {},
      issue: {},
      view: {},
    }),
  )}; path=/`;
  await open();
  await expect.poll(() => asked.length).toBe(2);
  expect(asked.every((url) => url.endsWith('?titles=true'))).toBe(true);
  expect(busy()).toBe('true');
  release();
  await expect.poll(closedFigure).toBe('1');
  expect(asked).toHaveLength(2);
});

test('says so when the titles can’t be read, with no axe violations', async () => {
  const { release } = serve({ titlesFail: true });
  await open();
  await expect.poll(closedFigure).toBe('2');
  await titleBox().fill('parser');
  release();
  await expect.poll(() => timeCard().textContent).toContain('Data unavailable');
  const result = await axe.run(document.body, {
    runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'],
  });
  expect(result.violations.map((v) => v.id)).toEqual([]);
});
