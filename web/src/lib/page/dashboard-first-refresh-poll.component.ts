import { beforeEach } from 'vitest';
import { dashboardBody } from '../../../../tests/dashboard-body-helper';
import table from '../../../../tests/generated/forge-capabilities.json';
import { firstRefresh } from '../data/first-refresh.svelte.js';
import { expect, type Route, test } from './pipeline-run-output-harness';

// The first refresh (#1672): what the Pull requests Dashboard does with each
// answer of its own read, and when it reads again.
//
// Moved from tests/first-refresh-first-paint.spec.ts (#5931) with the test
// bodies kept, except that a read count is checked right after the clock runs:
// here a waiting check moves the fake clock on too. What stayed there needs the app's layout or a real
// first paint: its wait before the skeleton, the nav pills and the count of
// reads across the whole app.

// `forge-health-helper` and `nav-counts-helper` import Playwright, so the
// entries are built here.
const forgeHealth = (forge: keyof typeof table.forges) => ({
  forge,
  reachable: true,
  repoCount: 1,
  capabilities: { ...table.forges[forge] },
});

function pr(number: number) {
  return {
    forge: 'github',
    repo: 'alrayyes/forge-dashboard',
    number,
    title: `Pull request ${number}`,
    url: `https://example.com/pulls/${number}`,
    author: 'claude',
    kind: 'regular',
    draft: false,
    ci: 'success',
    labels: [],
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    mergeStatus: 'blocked',
    behind: false,
  };
}

type Answer = {
  done?: boolean;
  withItems?: boolean;
  generatedAt?: string;
  readIntervalSeconds?: number;
};

function snapshot(a: Answer) {
  const prs = a.withItems ? [pr(1)] : [];
  const body: Record<string, unknown> = dashboardBody({
    generatedAt: a.generatedAt ?? new Date().toISOString(),
    readIntervalSeconds: a.readIntervalSeconds ?? 30,
    forges: [forgeHealth('github')],
    pullRequests: prs,
    issues: [],
    repos: [],
    hiddenDrafts: 0,
  });
  if (a.done !== undefined) body.firstRefreshDone = a.done;
  return JSON.stringify(body);
}

// The harness does not reset what the first refresh left behind.
beforeEach(() => {
  firstRefresh.done = undefined;
  firstRefresh.settled = false;
  firstRefresh.waited = false;
  firstRefresh.startedAt = undefined;
  // A stream that never opens, as the aborted route left the spec's.
  window.EventSource = class {
    readyState = 0;
    close() {}
    addEventListener() {}
  } as unknown as typeof EventSource;
});

test.describe('first refresh loading from the first paint (#1672)', () => {
  test('the zero time shows no "updated ... ago", a real one does', async ({
    page,
  }) => {
    const zero = '0001-01-01T00:00:00Z';
    let answer: Answer = {
      done: false,
      generatedAt: zero,
      readIntervalSeconds: 1,
    };
    await page.route('**/api/v1/dashboard*', (route: Route) =>
      new URL(route.request().url()).pathname === '/api/v1/dashboard'
        ? route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: snapshot(answer),
          })
        : route.fallback(),
    );
    await page.goto('/pull-requests.html');
    const refreshed = page.locator('.live-updated');
    await expect(page.getByTestId('list-skeleton')).toBeVisible();
    await expect(refreshed).toHaveCount(0);

    // Done, but still the zero time: still nothing to show.
    answer = { done: true, generatedAt: zero, readIntervalSeconds: 1 };
    await expect(page.getByTestId('list-skeleton')).toHaveCount(0);
    await expect(refreshed).toHaveCount(0);
    await expect(page.locator('body')).not.toContainText(/\d{4,}d ago/);

    answer = { done: true, readIntervalSeconds: 1 };
    await expect(refreshed).toBeVisible();
    await expect(refreshed).toHaveText(/^\d+s ago$/);
  });

  test('the page re-reads after the advised interval and swaps the skeleton for rows', async ({
    page,
  }) => {
    await page.clock.install();
    let reads = 0;
    await page.route('**/api/v1/dashboard*', (route: Route) => {
      if (new URL(route.request().url()).pathname !== '/api/v1/dashboard')
        return route.fallback();
      reads++;
      const body =
        reads === 1
          ? snapshot({ done: false, readIntervalSeconds: 2 })
          : snapshot({ done: true, withItems: true, readIntervalSeconds: 30 });
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body,
      });
    });
    await page.goto('/pull-requests.html');
    await expect(page.getByTestId('list-skeleton')).toBeVisible();
    expect(reads).toBe(1);

    // Short of the advised 2 s: no second read.
    await page.clock.runFor(1500);
    expect(reads).toBe(1);
    await page.clock.runFor(700);
    expect(reads).toBe(2);
    await expect(page.locator('#pr-rows .row')).toHaveCount(1);
    await expect(page.getByTestId('list-skeleton')).toHaveCount(0);
  });

  test('only one /api/v1/dashboard request is in flight while the first answer is held', async ({
    page,
  }) => {
    await page.clock.install();
    let reads = 0;
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    await page.route('**/api/v1/dashboard*', async (route: Route) => {
      if (new URL(route.request().url()).pathname !== '/api/v1/dashboard')
        return route.fallback();
      reads++;
      await gate;
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: snapshot({ done: false, readIntervalSeconds: 2 }),
      });
    });
    await page.goto('/pull-requests.html');
    await expect.poll(() => reads).toBe(1);
    // Past the old 10 s default, within the 15 s the server holds a read: the
    // poll has not started, so no second held request joined the first.
    await page.clock.runFor(14_000);
    expect(reads).toBe(1);

    // The first answer arms the poll, after the interval it advised.
    release();
    await expect(page.getByTestId('list-skeleton')).toBeVisible();
    await page.clock.runFor(1500);
    expect(reads).toBe(1);
    await page.clock.runFor(700);
    expect(reads).toBe(2);
  });

  test('a poll held by the server is not joined by more, and the next one follows its answer', async ({
    page,
  }) => {
    await page.clock.install();
    let reads = 0;
    let inFlight = 0;
    let maxInFlight = 0;
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    await page.route('**/api/v1/dashboard*', async (route: Route) => {
      if (new URL(route.request().url()).pathname !== '/api/v1/dashboard')
        return route.fallback();
      reads++;
      inFlight++;
      maxInFlight = Math.max(maxInFlight, inFlight);
      if (reads === 2) await gate;
      inFlight--;
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: snapshot({ done: reads >= 3, readIntervalSeconds: 2 }),
      });
    });
    await page.goto('/pull-requests.html');
    await expect.poll(() => reads).toBe(1);
    // The first answer is false with a 2 s advice; the poll's read is held.
    await page.clock.runFor(2500);
    expect(reads).toBe(2);
    await page.clock.runFor(15_000);
    expect(reads).toBe(2);
    expect(maxInFlight).toBe(1);

    // The next poll goes out after the held one's answer, not before.
    release();
    await expect(page.getByTestId('list-skeleton')).toBeVisible();
    await page.clock.runFor(1500);
    expect(reads).toBe(2);
    await page.clock.runFor(700);
    expect(reads).toBe(3);
    expect(maxInFlight).toBe(1);
  });

  test('a poll read that never answers is aborted, and the poll resumes', async ({
    page,
  }) => {
    await page.clock.install();
    let reads = 0;
    await page.route('**/api/v1/dashboard*', async (route: Route) => {
      if (new URL(route.request().url()).pathname !== '/api/v1/dashboard')
        return route.fallback();
      reads++;
      // The second read hangs for good, like a half-open connection.
      if (reads === 2) return new Promise<void>(() => {});
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: snapshot({
          done: reads >= 3,
          withItems: reads >= 3,
          readIntervalSeconds: 2,
        }),
      });
    });
    await page.goto('/pull-requests.html');
    await expect.poll(() => reads).toBe(1);
    await page.clock.runFor(2500);
    expect(reads).toBe(2);
    await page.clock.runFor(35_000);
    await expect.poll(() => reads).toBeGreaterThanOrEqual(3);
    await expect(page.locator('#pr-rows .row')).toHaveCount(1);
  });

  test('a failed first request still arms the poll, so the page recovers', async ({
    page,
  }) => {
    await page.clock.install();
    let reads = 0;
    await page.route('**/api/v1/dashboard*', (route: Route) => {
      if (new URL(route.request().url()).pathname !== '/api/v1/dashboard')
        return route.fallback();
      reads++;
      if (reads === 1) return route.abort();
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: snapshot({ done: true, withItems: true }),
      });
    });
    await page.goto('/pull-requests.html');
    await expect.poll(() => reads).toBe(1);
    await page.clock.runFor(10_500);
    await expect(page.locator('#pr-rows .row')).toHaveCount(1);
    expect(reads).toBe(2);
  });

  for (const advice of [0, -3, 1e12]) {
    test(`an advised interval of ${advice} falls back to a safe poll`, async ({
      page,
    }) => {
      await page.clock.install();
      let reads = 0;
      await page.route('**/api/v1/dashboard*', (route: Route) => {
        if (new URL(route.request().url()).pathname !== '/api/v1/dashboard')
          return route.fallback();
        reads++;
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: snapshot({ done: true, readIntervalSeconds: advice }),
        });
      });
      await page.goto('/pull-requests.html');
      await expect.poll(() => reads).toBe(1);
      // No tight loop, and the poll still runs: the cap is 300 s, the
      // fallback for the others the 10 s default.
      const huge = advice > 1000;
      await page.clock.runFor(huge ? 301_000 : 60_000);
      await expect.poll(() => reads).toBeGreaterThanOrEqual(2);
      expect(reads).toBeLessThanOrEqual(huge ? 3 : 8);
    });
  }
});
