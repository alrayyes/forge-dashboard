import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, type Route } from '@playwright/test';
import { closeActionsDialog, openActionsDialog } from './actions-dialog-helper';
import { PIPELINE } from './ci-pill-name-helper';
import { dashboardBody } from './dashboard-body-helper';
import {
  type Forge as ForgeName,
  forgeHealth,
  openForgeStatus,
} from './forge-health-helper';
import { test } from './server-fixture';

// #1199: a forge that can't be reached is treated like a spent rate limit
// (#755): its mutating controls aren't drawn, the status details carry a
// single Retry, and the rows' own reasons are left alone.

function makePR(number: number, overrides: Record<string, unknown> = {}) {
  return {
    forge: 'github',
    repo: 'alrayyes/forge-dashboard',
    number,
    title: `Pull request ${number}`,
    url: `https://example.com/${number}`,
    author: 'claude',
    draft: false,
    ci: 'success',
    labels: [],
    createdAt: new Date().toISOString(),
    updatedAt: new Date(Date.now() - number * 1000).toISOString(),
    mergeStatus: 'mergeable',
    behind: true,
    kind: 'regular',
    ...overrides,
  };
}

const down = (extra: Record<string, unknown> = {}) =>
  forgeHealth((extra.forge ?? 'github') as ForgeName, {
    reachable: false,
    errorKind: 'unreachable',
    error: 'dial tcp 140.82.121.6:443: i/o timeout',
    staleSince: new Date(Date.now() - 5 * 60_000).toISOString(),
    ...extra,
  });
const up = (forge: ForgeName = 'github') => forgeHealth(forge);

function mockDashboard(
  page: Page,
  forges: unknown[],
  pullRequests: unknown[],
  state: { current?: { forges: unknown[] } } = {},
) {
  const body = () =>
    JSON.stringify(
      dashboardBody({
        generatedAt: new Date().toISOString(),
        forges: state.current?.forges ?? forges,
        pullRequests,
        issues: [],
      }),
    );
  // The snapshot, and the forced refresh (a different path) the status details' Retry
  // sends.
  return page.route(
    /\/api\/v1\/dashboard(\/refresh|\/stream)?(\?.*)?$/,
    (route: Route) => {
      // The stream isn't part of this journey.
      if (route.request().url().includes('/stream')) return route.abort();
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: body(),
      });
    },
  );
}

// A row the server offers auto-merge on while CI runs, so the toggle is drawn
// where nothing locks it: the checks below prove it is gone, not just absent.
const CI_BLOCK = {
  code: 'checks_pending',
  message: 'Waiting for CI to finish',
};
const OFFERS_AUTO_MERGE = {
  ci: 'pending',
  status: CI_BLOCK,
  allowedActions: [
    { action: 'merge', blocked: CI_BLOCK },
    { action: 'auto_merge' },
    { action: 'close' },
  ],
};

const MUTATING = [
  'Merge',
  'Update branch',
  'Close',
  'Enable auto-merge',
  'Auto-merge',
  'Dependabot: Rebase',
  'Renovate: Rebase',
];

test.describe('an unreachable forge goes read-only (#1199)', () => {
  test('its rows draw no mutating control, no per-row Retry and no pointer to a status line', async ({
    page,
  }) => {
    await mockDashboard(
      page,
      [down()],
      [makePR(1, OFFERS_AUTO_MERGE), makePR(2)],
    );
    await page.goto('/pull-requests.html');

    const row = page.locator('#pr-rows .row').first();
    await expect(row.getByText(/Pull request/)).toBeVisible();
    await expect(row.getByRole('switch')).toHaveCount(0);
    for (const name of MUTATING)
      await expect(row.getByRole('button', { name, exact: true })).toHaveCount(
        0,
      );
    // The row's dialog is read-only too: no mutating control in it.
    const dialog = await openActionsDialog(row);
    for (const name of MUTATING)
      await expect(
        dialog.getByRole('button', { name, exact: true }),
      ).toHaveCount(0);
    await closeActionsDialog(dialog);
    await expect(page.locator('#pr-rows')).not.toContainText(
      'See the forge status above',
    );
    await expect(
      page.locator('#pr-rows').getByRole('button', { name: /Retry/ }),
    ).toHaveCount(0);
    await expect(row.getByRole('button', PIPELINE)).toBeEnabled();
  });

  test('Retry forces a refresh, and when the forge answers the controls return with a toast and the outage clears', async ({
    page,
  }) => {
    const state: { current?: { forges: unknown[] } } = {};
    await mockDashboard(page, [down()], [makePR(1)], state);
    await page.goto('/pull-requests.html');
    // The mock builds its body when it answers, so flipping state before the
    // page's snapshot has been served and drawn would hand that snapshot the
    // reachable forge. A count of 0 passes before anything renders, so wait for
    // the outage is said first.
    await expect(page.locator('#forge-health-live')).toContainText(
      'unreachable',
    );
    const row = page.locator('#pr-rows .row').first();
    await expect(
      row.getByRole('button', { name: 'Merge', exact: true }),
    ).toHaveCount(0);

    state.current = { forges: [up()] };
    const refresh = page.waitForRequest(
      (r) =>
        r.url().includes('/api/v1/dashboard/refresh') && r.method() === 'POST',
    );
    const status = await openForgeStatus(page);
    await status.getByRole('button', { name: 'Retry' }).click();
    await refresh;

    await expect(
      row.getByRole('button', { name: 'Merge', exact: true }),
    ).toBeVisible();
    await expect(
      page.locator('#feedback-toasts .feedback-toast'),
    ).toContainText('GitHub is reachable again');
  });

  test('a forge going down while the list is open loses its controls without a reload', async ({
    page,
  }) => {
    const state: { current?: { forges: unknown[] } } = {};
    await mockDashboard(page, [up()], [makePR(1)], state);
    await page.goto('/pull-requests.html');
    const row = page.locator('#pr-rows .row').first();
    await expect(
      row.getByRole('button', { name: 'Merge', exact: true }),
    ).toBeVisible();

    state.current = { forges: [down()] };
    await page.locator('#force-refresh-button').click();

    await expect(
      row.getByRole('button', { name: 'Merge', exact: true }),
    ).toHaveCount(0);
    await expect(page.locator('#forge-health-live')).toContainText(
      'unreachable',
    );
  });

  test('another forge is unaffected, and a reachable forge keeps the row’s own state', async ({
    page,
  }) => {
    await mockDashboard(
      page,
      [down(), up('forgejo')],
      [
        makePR(1, { title: 'On GitHub' }),
        makePR(2, {
          forge: 'forgejo',
          repo: 'alrayyes/other',
          title: 'On Forgejo',
          url: 'https://example.com/forgejo/2',
          ci: 'pending',
          mergeStatus: 'blocked',
          behind: false,
        }),
      ],
    );
    await page.goto('/pull-requests.html');

    const gh = page.locator('#pr-rows .row', { hasText: 'On GitHub' });
    const fj = page.locator('#pr-rows .row', { hasText: 'On Forgejo' });
    await expect(
      gh.getByRole('button', { name: 'Merge', exact: true }),
    ).toHaveCount(0);
    // Its own state, a wait on CI, is not overwritten by the read-only mode:
    // the pill says it and the row draws no read-only chip.
    await expect(fj.locator('.wait-chip')).toHaveCount(0);
    await expect(fj.locator('.ci-pill')).toContainText('Running');
  });
});

// Reads since the failure mean the forge answers (#6364).
test('a failed full refresh with newer reads is not called unreachable', async ({
  page,
}) => {
  const partial = down({
    errorKind: 'unknown',
    freshestReadAt: new Date(Date.now() - 60_000).toISOString(),
    staleRepoCount: 2,
  });
  await mockDashboard(page, [partial], [makePR(1)]);
  await page.goto('/pull-requests.html');

  await expect(page.locator('#forge-health-live')).toHaveText(
    'GitHub full refresh failed',
  );
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
});

// A screen reader only speaks changes to a region it already knows, so the
// region is on the page before the first answer (WCAG 4.1.3).
test('the health live region is there before any data', async ({ page }) => {
  await page.route('**/api/v1/dashboard*', (route) => route.abort());
  await page.goto('/pull-requests.html');

  const live = page.locator('#forge-health-live');
  await expect(live).toHaveAttribute('aria-live', 'polite');
  await expect(live).toHaveText('');
});
