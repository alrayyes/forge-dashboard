import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, type Route } from '@playwright/test';
import { serveChecks } from './checks-feed-helper';
import { PIPELINE } from './ci-pill-name-helper';
import { fullDashboard } from './server-fields-helper';
import { test } from './server-fixture';
import { showEveryCheck } from './show-every-check';

// The pipeline dialog opens on the checks the server kept of the pull request's
// last read, when it has a good one, and the live list lands over them in
// place. A 404 from the kept call is a miss, not an error. The server's side of
// that (when a copy is good) is the Go tests' to prove.

const PULL = {
  forge: 'github',
  repo: 'alrayyes/forge-dashboard',
  number: 42,
  title: 'Add structured logging',
  url: 'https://example.com/42',
  author: 'claude',
  draft: false,
  ci: 'pending',
  checks: { passed: 1, running: 1, waiting: 0, failed: 0 },
  labels: [],
  createdAt: new Date(Date.now() - 3600_000).toISOString(),
  updatedAt: new Date(Date.now() - 60_000).toISOString(),
  mergeStatus: 'blocked',
  kind: 'regular',
  behind: false,
  allowedActions: [],
};

// The board watches the first seven rows it shows, so the last of nine is one
// the page isn't watching.
const TARGET = 9;
const PULLS = Array.from({ length: TARGET }, (_, i) => ({
  ...PULL,
  number: 42 + i,
  title: `Change ${42 + i}`,
}));

const BUILD = {
  name: 'build',
  status: 'completed',
  conclusion: 'success',
  url: 'https://example.com/r/1',
};
const KEPT = [
  BUILD,
  { name: 'test', status: 'in_progress', url: 'https://example.com/r/2' },
];
const LIVE = [
  BUILD,
  {
    name: 'test',
    status: 'completed',
    conclusion: 'success',
    url: 'https://example.com/r/2',
  },
];

const dialog = (page: Page) => page.locator('#pipeline-dialog');

// The kept call answers `kept` (a list, or 404 for a miss); the live list is
// held until `release()`, or fails when `live` is an error.
async function setUp(
  page: Page,
  kept: unknown[] | 404,
  live: unknown[] | { error: string },
  row = TARGET - 1,
) {
  await showEveryCheck(page);
  const opened = PULLS[row].number;
  const calls: string[] = [];
  let release = () => {};
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  await serveChecks(page, async (subject) => {
    if (subject.number !== opened) return [];
    calls.push('live');
    await gate;
    return live;
  });
  await page.route(/\/api\/v1\/pull-requests\/checks\?/, (route: Route) => {
    const url = new URL(route.request().url());
    expect(url.searchParams.get('number')).toBe(String(opened));
    calls.push(url.searchParams.get('cached') === 'true' ? 'kept' : 'direct');
    if (kept === 404) {
      return route.fulfill({
        status: 404,
        contentType: 'application/json',
        body: JSON.stringify({
          error: 'no read of these checks is good to answer with',
        }),
      });
    }
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        checks: kept,
        readAt: new Date().toISOString(),
      }),
    });
  });
  await page.route('**/api/v1/dashboard', (route: Route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(fullDashboard(PULLS)),
    }),
  );
  await page.goto('/pull-requests.html');
  // A bare click event: a pointer resting on the pill for a moment would warm
  // its list first, and the row is meant to be one nothing watches.
  await page
    .locator('#pr-rows .row')
    .nth(row)
    .getByRole('button', PIPELINE)
    .dispatchEvent('click');

  return { calls, release };
}

async function noViolations(page: Page) {
  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();
  expect(results.violations).toEqual([]);
}

test.describe('pipeline dialog opens on the kept checks', () => {
  test('draws the kept jobs first, then the live list lands over them in place', async ({
    page,
  }) => {
    const { calls, release } = await setUp(page, KEPT, LIVE);
    const rows = dialog(page).locator('.pipeline-check');
    await expect(rows).toHaveCount(2);
    const running = rows.filter({ hasText: 'test' });
    const passed = rows.filter({ hasText: 'build' });
    await expect(running).toContainText('Running');
    // The kept call is the first request and the live list is still held.
    expect(calls[0]).toBe('kept');
    expect(calls).not.toContain('direct');
    await noViolations(page);

    const link = passed.getByRole('link').first();
    await link.focus();
    await passed.evaluate((node) => {
      (window as unknown as { __row: Element }).__row = node;
    });
    release();
    await expect(running).toContainText('Passed');
    // A row that stays in its group is the same node, and the keyboard is
    // still where it was.
    expect(
      await passed.evaluate(
        (node) => node === (window as unknown as { __row: Element }).__row,
      ),
    ).toBe(true);
    await expect(link).toBeFocused();
    await noViolations(page);
  });

  test('a 404 from the kept call reads live, with no error shown', async ({
    page,
  }) => {
    const { calls, release } = await setUp(page, 404, LIVE);
    release();
    const rows = dialog(page).locator('.pipeline-check');
    await expect(rows).toHaveCount(2);
    await expect(rows.nth(1)).toContainText('Passed');
    expect(calls).toEqual(['kept', 'live']);
    await expect(dialog(page).getByRole('alert')).toHaveCount(0);
    await expect(dialog(page)).not.toContainText("Couldn't load");
    await noViolations(page);
  });

  test('both failing says the checks could not load', async ({ page }) => {
    const { release } = await setUp(page, 404, { error: 'forge unreachable' });
    release();
    await expect(dialog(page)).toContainText("Couldn't load pipeline checks");
    await noViolations(page);
  });

  test('a row the board watches makes no kept call', async ({ page }) => {
    const { calls, release } = await setUp(page, KEPT, LIVE, 0);
    release();
    await expect(dialog(page).locator('.pipeline-check')).toHaveCount(2);
    expect(calls).toEqual(['live']);
  });
});
