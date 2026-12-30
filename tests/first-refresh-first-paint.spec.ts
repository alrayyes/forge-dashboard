import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, type Route } from '@playwright/test';
import { dashboardBody } from './dashboard-body-helper';
import { forgeHealth } from './forge-health-helper';
import { countFields, navCountsFor } from './nav-counts-helper';
import { test } from './server-fixture';

// The skeleton shows from the first paint, not once the first answer lands.
// The server holds GET /api/v1/dashboard for up to 15 s on a cold start, and
// until then the page used to be blank.
// https://github.com/alrayyes/forge-dashboard/issues/1672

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
    ...countFields(navCountsFor(prs, 0)),
  });
  if (a.done !== undefined) body.firstRefreshDone = a.done;
  return JSON.stringify(body);
}

// Holds every /api/v1/dashboard answer until `release()` is called, then
// answers `after`.
async function holdFirstAnswer(page: Page, after: Answer) {
  let release: () => void = () => {};
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route('**/api/v1/dashboard/stream*', (route: Route) =>
    route.abort(),
  );
  await page.route('**/api/v1/dashboard*', async (route: Route) => {
    if (new URL(route.request().url()).pathname !== '/api/v1/dashboard')
      return route.fallback();
    await gate;
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: snapshot(after),
    });
  });
  return release;
}

const navPills = (page: Page) =>
  page.getByRole('navigation', { name: 'Main' }).locator('.nav-total');

const LISTS = [
  {
    name: 'Pull requests',
    line: 'Loading your pull requests…',
    url: '/pull-requests.html',
    emptyText: /No open pull requests/,
  },
  {
    name: 'Releases',
    line: 'Loading your release pull requests…',
    url: '/releases.html',
    emptyText: /No release pull requests are open/,
  },
  {
    name: 'Bots',
    line: 'Loading your bot pull requests…',
    url: '/bots.html',
    emptyText: /No bot pull requests are open/,
  },
  {
    name: 'Issues',
    line: 'Loading your issues…',
    url: '/issues.html',
    emptyText: /No open issues/,
  },
];

test.describe('first refresh loading from the first paint (#1672)', () => {
  for (const list of LISTS) {
    test(`${list.name} shows the loading state while the first answer is held`, async ({
      page,
    }) => {
      const release = await holdFirstAnswer(page, {
        done: true,
        withItems: false,
      });
      await page.goto(list.url);

      // Nothing has answered yet.
      const region = page.locator('.list-region');
      await expect(region).toHaveAttribute('aria-busy', 'true');
      await expect(region.getByTestId('list-skeleton')).toBeVisible();
      await expect(page.getByTestId('first-refresh-status')).toHaveText(
        list.line,
      );
      await expect(page.getByText(list.emptyText)).toBeHidden();
      for (const text of await navPills(page).allTextContents())
        expect(text.trim()).toBe('–');

      release();
      await expect(page.getByText(list.emptyText)).toBeVisible();
      await expect(region).not.toHaveAttribute('aria-busy', /.*/);
      await expect(page.getByTestId('first-refresh-status')).toHaveText('');
    });
  }

  test('Branches shows the loading state while the first answer is held', async ({
    page,
  }) => {
    const release = await holdFirstAnswer(page, { done: true });
    await page.goto('/');
    await expect(page.locator('.list-region')).toHaveAttribute(
      'aria-busy',
      'true',
    );
    await expect(page.getByTestId('first-refresh-status')).toHaveText(
      'Loading your branches…',
    );
    await expect(page.getByTestId('no-repos')).toBeHidden();
    release();
    await expect(page.getByTestId('no-repos')).toBeVisible();
  });

  test('a held answer of true brings the rows in', async ({ page }) => {
    const release = await holdFirstAnswer(page, {
      done: true,
      withItems: true,
    });
    await page.goto('/pull-requests.html');
    await expect(page.getByTestId('list-skeleton')).toBeVisible();
    await expect(page.locator('#pr-rows .row')).toBeHidden();
    release();
    await expect(page.locator('#pr-rows .row')).toHaveCount(1);
    await expect(page.getByTestId('list-skeleton')).toHaveCount(0);
  });

  test('a held answer of false keeps the skeleton', async ({ page }) => {
    const release = await holdFirstAnswer(page, { done: false });
    await page.goto('/pull-requests.html');
    await expect(page.getByTestId('list-skeleton')).toBeVisible();
    release();
    await expect(page.locator('.list-region')).toHaveAttribute(
      'aria-busy',
      'true',
    );
    await expect(page.getByTestId('list-skeleton')).toBeVisible();
    await expect(page.getByText(/No open pull requests/)).toBeHidden();
  });

  test('a warm load flashes no skeleton and announces nothing', async ({
    page,
  }) => {
    await page.addInitScript(() => {
      const w = window as unknown as { __seen: string[] };
      w.__seen = [];
      new MutationObserver(() => {
        if (document.querySelector('[data-testid="list-skeleton"]'))
          w.__seen.push('skeleton');
        if (document.querySelector('[aria-busy="true"]')) w.__seen.push('busy');
        const status = document.querySelector(
          '[data-testid="first-refresh-status"]',
        );
        if (status?.textContent?.trim()) w.__seen.push('status');
      }).observe(document, {
        childList: true,
        subtree: true,
        characterData: true,
      });
    });
    // The page clock is faked so the late timer runs when the test says,
    // not after a guessed real-time pause.
    // install() alone lets the fake clock tick with real time, so on a busy
    // host the skeleton's show delay can expire before the answer lands. Stop
    // it, so the page is "warm" by construction and only runFor() moves time.
    await page.clock.install({ time: 0 });
    await page.clock.pauseAt(1000);
    const release = await holdFirstAnswer(page, {
      done: true,
      withItems: true,
    });
    release();
    await page.goto('/pull-requests.html');
    await expect(page.locator('#pr-rows .row')).toHaveCount(1);
    // Let any late timer run, then check nothing ever showed.
    await page.clock.runFor(2000);
    expect(
      await page.evaluate(
        () => (window as unknown as { __seen: string[] }).__seen,
      ),
    ).toEqual([]);
  });

  test('a failed first request settles to the real state and does not hang', async ({
    page,
  }) => {
    await page.route('**/api/v1/dashboard/stream*', (route: Route) =>
      route.abort(),
    );
    await page.route('**/api/v1/dashboard*', (route: Route) =>
      new URL(route.request().url()).pathname === '/api/v1/dashboard'
        ? route.abort()
        : route.fallback(),
    );
    await page.goto('/pull-requests.html');
    await expect(page.getByTestId('list-skeleton')).toHaveCount(0);
    await expect(page.getByTestId('first-refresh-status')).toHaveText('');
    await expect(page.locator('.list-region')).not.toHaveAttribute(
      'aria-busy',
      /.*/,
    );
  });

  test(`pending at 360px in the light and dark scheme passes axe after the content assertions`, async ({
    page,
  }) => {
    for (const scheme of ['light', 'dark'] as const) {
      await test.step(`${scheme}`, async () => {
        await page.setViewportSize({ width: 360, height: 740 });

        await page.emulateMedia({
          colorScheme: scheme,
          reducedMotion: 'reduce',
        });

        await holdFirstAnswer(page, { done: true });

        await page.goto('/pull-requests.html');

        await expect(page.getByTestId('list-skeleton')).toBeVisible();

        await expect(page.getByTestId('first-refresh-status')).toHaveText(
          'Loading your pull requests…',
        );

        await expect(page.locator('.skeleton-bar').first()).toHaveCSS(
          'animation-name',
          'none',
        );

        const overflow = await page.evaluate(
          () =>
            document.documentElement.scrollWidth -
            document.documentElement.clientWidth,
        );

        expect(overflow).toBeLessThanOrEqual(0);

        const results = await new AxeBuilder({ page })
          .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
          .analyze();

        expect(results.violations).toEqual([]);
      });
    }
  });

  test('a first read that never answers is aborted, so the page settles', async ({
    page,
  }) => {
    await page.clock.install();
    let reads = 0;
    await page.route('**/api/v1/dashboard/stream*', (route: Route) =>
      route.abort(),
    );
    await page.route('**/api/v1/dashboard*', async (route: Route) => {
      if (new URL(route.request().url()).pathname !== '/api/v1/dashboard')
        return route.fallback();
      reads++;
      if (reads === 1) return new Promise<void>(() => {});
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: snapshot({ done: true, withItems: true }),
      });
    });
    await page.goto('/pull-requests.html');
    await expect.poll(() => reads).toBe(1);
    await expect(page.getByTestId('list-skeleton')).toBeVisible();
    await page.clock.runFor(35_000);
    await expect(page.locator('#pr-rows .row')).toHaveCount(1);
    expect(reads).toBe(2);
  });
});
