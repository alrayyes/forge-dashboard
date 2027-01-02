import { afterEach, expect, test } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import {
  resetDashboardRead,
  settleDashboardRead,
} from '#lib/data/dashboard-read.svelte.js';
import { resetForgeCapabilities } from '#lib/data/forges.js';
import { teachShippedForges } from '#lib/data/forges-fixture.js';
import Insights from './+page.svelte';

// Insights has no From control, but a saved pick narrows its counts, so the
// Filters count and Clear filters take it in (#9003).

const realFetch = window.fetch;
const stamp = new Date().toISOString();

const issue = (number: number, authorIsMe: boolean) => ({
  forge: 'github',
  repo: 'demo-org/gadget-api',
  number,
  title: `Change ${number}`,
  url: `https://example.test/${number}`,
  author: authorIsMe ? 'ann' : 'bob',
  authorIsMe,
  labels: [],
  createdAt: stamp,
  updatedAt: stamp,
});

afterEach(() => {
  window.fetch = realFetch;
  resetDashboardRead();
  resetForgeCapabilities();
  for (const cookie of document.cookie.split(';')) {
    const name = cookie.split('=')[0].trim();
    // biome-ignore lint/suspicious/noDocumentCookie: clearing test state
    if (name) document.cookie = `${name}=; max-age=0; path=/`;
  }
  localStorage.clear();
  history.replaceState(history.state, '', location.pathname + location.search);
});

const savedCookie = () =>
  decodeURIComponent(
    document.cookie.match(/forge-board-filters=([^;]*)/)?.[1] ?? '{}',
  );

test('counts a saved From pick, and Clear filters drops it', async () => {
  window.fetch = (() =>
    Promise.resolve(
      new Response('{}', { status: 404 }),
    )) as unknown as typeof fetch;
  teachShippedForges();
  // biome-ignore lint/suspicious/noDocumentCookie: the saved filters
  document.cookie = `forge-board-filters=${encodeURIComponent(
    JSON.stringify({ shared: { from: 'outside' } }),
  )}; path=/`;
  history.replaceState(history.state, '', '#issues');
  await page.viewport(1280, 844);
  settleDashboardRead({
    generatedAt: stamp,
    forges: [],
    pullRequests: [],
    issues: [issue(1, true), issue(2, false), issue(3, true)],
    repos: [],
    firstRefreshDone: true,
  } as never);
  await render(Insights);
  const count = () =>
    document
      .querySelector('a.count-link[href^="/issues.html"]')
      ?.getAttribute('aria-label') ?? '';
  await expect.poll(() => Number.parseInt(count(), 10)).toBe(1);

  await expect
    .poll(() => document.getElementById('filters-button')?.textContent?.trim())
    .toBe('Filters (1)');
  const clear = document.getElementById(
    'clear-filters-button',
  ) as HTMLButtonElement;
  expect(clear.disabled).toBe(false);
  clear.click();

  await expect.poll(() => Number.parseInt(count(), 10)).toBe(3);
  expect(JSON.parse(savedCookie()).shared.from ?? '').toBe('');
  expect(document.getElementById('filters-button')?.textContent?.trim()).toBe(
    'Filters',
  );
});
