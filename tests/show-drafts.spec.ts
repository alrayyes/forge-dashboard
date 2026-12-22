import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, type Route } from '@playwright/test';
import { dashboardBody } from './dashboard-body-helper';
import { forgeHealth } from './forge-health-helper';
import { draftFields } from './nav-counts-helper';
import { test } from './server-fixture';

// #791: draft pull requests are left out by the API unless asked for. The
// filter bar carries a quiet "Show drafts" toggle with a muted count of what
// is hidden; the choice persists like the other filters and rides on the
// dashboard fetch, the refresh POST and the live stream.

interface MockPR {
  forge: string;
  repo: string;
  number: number;
  title: string;
  url: string;
  author: string;
  draft: boolean;
  ci: string;
  labels: { name: string; color: string }[];
  createdAt: string;
  updatedAt: string;
  mergeStatus: string;
  behind: boolean;
}

function makePR(number: number, draft: boolean): MockPR {
  return {
    forge: 'github',
    repo: 'alrayyes/forge-dashboard',
    number,
    title: `${draft ? 'Draft' : 'Ready'} change ${number}`,
    url: `https://example.com/${number}`,
    author: 'claude',
    draft,
    ci: 'success',
    labels: [],
    createdAt: new Date().toISOString(),
    updatedAt: new Date(Date.now() - number * 1000).toISOString(),
    mergeStatus: 'blocked',
    behind: false,
  };
}

const READY = [1, 2, 3, 4, 5].map((n) => makePR(n, false));
const DRAFTS = [6, 7, 8].map((n) => makePR(n, true));

// Whether the forges hold any draft at all; a test flips it to play a draft
// closing between two refreshes (#3680).
let draftsExist = true;

// The API's own rule: drafts are absent and counted unless includeDrafts.
function answer(route: Route) {
  const include =
    new URL(route.request().url()).searchParams.get('includeDrafts') === 'true';
  if (!draftsExist) {
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(
        dashboardBody({
          generatedAt: new Date().toISOString(),
          forges: [forgeHealth('github')],
          pullRequests: READY,
          issues: [],
          repos: [],
          hiddenDrafts: 0,
          ...draftFields({ pullRequests: 0, releases: 0, bots: 0 }),
        }),
      ),
    });
  }
  return route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify(
      dashboardBody({
        generatedAt: new Date().toISOString(),
        forges: [forgeHealth('github')],
        pullRequests: include ? [...READY, ...DRAFTS] : READY,
        issues: [],
        repos: [],
        hiddenDrafts: include ? 0 : DRAFTS.length,
        ...draftFields({
          pullRequests: include ? 0 : DRAFTS.length,
          releases: 0,
          bots: 0,
        }),
      }),
    ),
  });
}

async function setup(page: Page) {
  const seen: string[] = [];
  await page.addInitScript(() => {
    const w = window as unknown as {
      __streamUrls: string[];
      EventSource: typeof EventSource;
    };
    w.__streamUrls = [];
    const Real = w.EventSource;
    w.EventSource = class extends Real {
      constructor(url: string | URL, init?: EventSourceInit) {
        super(url, init);
        w.__streamUrls.push(String(url));
      }
    };
  });
  // The stream's URL is recorded when the connection is constructed, so it
  // needn't answer. Left alone, the real one pushes the server's own empty
  // snapshot over the mocked one after a reload (#837).
  await page.route('**/api/v1/dashboard/stream*', (route: Route) =>
    route.abort(),
  );
  await page.route('**/api/v1/dashboard*', (route: Route) => {
    seen.push(route.request().url());
    return answer(route);
  });
  await page.route('**/api/v1/dashboard/refresh*', (route: Route) => {
    seen.push(`POST ${route.request().url()}`);
    return answer(route);
  });
  await page.goto('/pull-requests.html');
  return seen;
}

const toggle = (page: Page) =>
  page.getByRole('button', { name: /^Show drafts/ });
const rows = (page: Page) => page.locator('#pr-rows .row');

test.describe('show drafts (#791)', () => {
  test.beforeEach(() => {
    draftsExist = true;
  });

  test('drafts are left out by default, with a muted hidden count on an off toggle', async ({
    page,
  }) => {
    const seen = await setup(page);

    await expect(rows(page)).toHaveCount(5);
    await expect(page.locator('#pr-rows .attr-chip.draft')).toHaveCount(0);
    await expect(toggle(page)).toHaveAttribute('aria-pressed', 'false');
    await expect(toggle(page)).toContainText('3 hidden');
    expect(seen.some((u) => u.includes('includeDrafts'))).toBe(false);
  });

  test('turning it on shows the drafts, marked, and drops the count', async ({
    page,
  }) => {
    const seen = await setup(page);
    await toggle(page).click();

    await expect(rows(page)).toHaveCount(8);
    await expect(page.locator('#pr-rows .attr-chip.draft')).toHaveCount(3);
    await expect(toggle(page)).toHaveAttribute('aria-pressed', 'true');
    await expect(toggle(page)).not.toContainText('hidden');
    expect(seen.some((u) => u.includes('includeDrafts=true'))).toBe(true);
  });

  test('the choice survives a reload and goes on every fetch, refresh and the stream', async ({
    page,
  }) => {
    await setup(page);
    await toggle(page).click();
    await expect(rows(page)).toHaveCount(8);

    const seen: string[] = [];
    page.on('request', (r) => {
      if (r.url().includes('/api/v1/dashboard')) seen.push(r.url());
    });
    await page.reload();
    await expect(rows(page)).toHaveCount(8);
    await expect(toggle(page)).toHaveAttribute('aria-pressed', 'true');
    expect(seen.length).toBeGreaterThan(0);
    for (const url of seen) expect(url, url).toContain('includeDrafts=true');

    await page.locator('#force-refresh-button').click();
    await expect
      .poll(() => seen.filter((u) => u.includes('/refresh')).length)
      .toBeGreaterThan(0);
    for (const url of seen) expect(url, url).toContain('includeDrafts=true');

    const streams = await page.evaluate(
      () => (window as unknown as { __streamUrls: string[] }).__streamUrls,
    );
    expect(streams.length).toBeGreaterThan(0);
    for (const url of streams) expect(url).toContain('includeDrafts=true');
  });

  test('turning it off again reopens the stream without drafts', async ({
    page,
  }) => {
    await setup(page);
    await toggle(page).click();
    await expect(rows(page)).toHaveCount(8);
    await toggle(page).click();

    await expect(rows(page)).toHaveCount(5);
    await expect(toggle(page)).toContainText('3 hidden');
    const streams = await page.evaluate(
      () => (window as unknown as { __streamUrls: string[] }).__streamUrls,
    );
    expect(streams.at(-1)).not.toContain('includeDrafts');
  });

  test('the toggle has no axe-core violations, on or off', async ({ page }) => {
    await setup(page);
    for (const _ of [0, 1]) {
      const results = await new AxeBuilder({ page })
        .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
        .analyze();
      expect(results.violations).toEqual([]);
      await toggle(page).click();
    }
  });

  test.describe('with no draft to show (#3680)', () => {
    for (const [width, scheme] of [
      [390, 'light'],
      [390, 'dark'],
      [768, 'light'],
      [768, 'dark'],
      [1280, 'light'],
      [1280, 'dark'],
    ] as const) {
      test(`button drawn but dimmed, no axe violations, at ${width}px, ${scheme}`, async ({
        page,
      }) => {
        draftsExist = false;
        await page.emulateMedia({ colorScheme: scheme });
        await page.setViewportSize({ width, height: 800 });
        await setup(page);
        await expect(rows(page)).toHaveCount(5);
        // On a phone the button sits in the Filters sheet.
        if (width < 700)
          await page.getByRole('button', { name: /^Filters/ }).click();
        await expect(toggle(page)).toBeVisible();
        await expect(toggle(page)).toHaveAttribute('data-no-match', 'true');
        await expect(toggle(page)).toHaveAttribute(
          'title',
          'Nothing matches with the other filters',
        );
        const results = await new AxeBuilder({ page })
          .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
          .analyze();
        expect(results.violations).toEqual([]);
      });
    }

    test('a saved "on" choice with no draft left keeps the button and shows no draft rows', async ({
      page,
    }) => {
      await setup(page);
      await toggle(page).click();
      await expect(rows(page)).toHaveCount(8);

      draftsExist = false;
      await page.reload();
      await expect(rows(page)).toHaveCount(5);
      await expect(toggle(page)).toHaveCount(1);
      await expect(toggle(page)).not.toHaveAttribute('data-no-match', 'true');
    });

    test('the button is offered again when a draft appears', async ({
      page,
    }) => {
      draftsExist = false;
      await setup(page);
      await expect(toggle(page)).toHaveAttribute('data-no-match', 'true');

      draftsExist = true;
      await page.reload();
      await expect(toggle(page)).not.toHaveAttribute('data-no-match', 'true');
    });
  });
});
