import { expect, type Page } from '@playwright/test';
import { fullDashboard } from './server-fields-helper';
import { test } from './server-fixture';

// https://github.com/alrayyes/forge-dashboard/issues/7359
//
// The phone's bottom bar is fixed, and the page reserves its height. A tab
// whose counts wrap onto two rows makes the bar taller than one row, so the
// reserved room follows the bar as drawn and the footer stays above it.

const NOW = new Date().toISOString();

// Every state a pull request count can show, so the PRs pill needs two rows.
const pullRequests = Array.from({ length: 24 }, (_, i) => ({
  forge: 'github',
  repo: 'alrayyes/forge-dashboard',
  number: i + 1,
  title: `Change number ${i + 1}`,
  url: `https://example.com/pulls/${i + 1}`,
  author: 'alrayyes',
  kind: 'regular',
  draft: false,
  ci: ['failure', 'success', 'pending', 'none'][i % 4],
  labels: [],
  createdAt: NOW,
  updatedAt: NOW,
  mergeStatus: i % 3 === 0 ? 'conflicting' : 'mergeable',
  behind: i % 2 === 0,
}));

async function open(page: Page) {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.route('**/api/v1/dashboard/stream*', (route) => route.abort());
  await page.route('**/api/v1/dashboard*', (route) =>
    route.fulfill({ json: fullDashboard(pullRequests) }),
  );
  await page.goto('/pull-requests.html');
  await expect(page.locator('.row').first()).toBeVisible();
}

// How far the bar reaches over the footer once the page is scrolled to its end.
const covered = (page: Page) =>
  page.evaluate(async () => {
    window.scrollTo(0, document.documentElement.scrollHeight);
    await new Promise((done) =>
      requestAnimationFrame(() => requestAnimationFrame(done)),
    );
    const top = (s: string) =>
      (document.querySelector(s) as HTMLElement).getBoundingClientRect();
    return {
      over: Math.round(top('footer').bottom - top('.bottom-nav').top),
      bar: Math.round(top('.bottom-nav').height),
    };
  });

test('the footer ends above a bar whose counts take two rows', async ({
  page,
}) => {
  await open(page);

  // Guards the premise: without a taller bar this would prove nothing.
  await expect.poll(async () => (await covered(page)).bar).toBeGreaterThan(70);
  await expect
    .poll(async () => (await covered(page)).over)
    .toBeLessThanOrEqual(0);
});
