import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, type Route } from '@playwright/test';
import { body as releasesBody } from '../web/src/lib/data/releases-fixture';
import { dashboardBody } from './dashboard-body-helper';
import { forgeHealth } from './forge-health-helper';
import { countFields, navCountsFor } from './nav-counts-helper';
import { test } from './server-fixture';

function makePR(overrides: Record<string, unknown> = {}) {
  return {
    forge: 'github',
    repo: 'alrayyes/forge-dashboard',
    number: 1,
    title: 'A pull request',
    url: 'https://example.com/1',
    author: 'ryankes',
    draft: false,
    ci: 'success',
    labels: [],
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    mergeStatus: 'mergeable',
    behind: false,
    kind: 'regular',
    ...overrides,
  };
}

function release(number: number, version: string, overrides = {}) {
  return makePR({
    number,
    title: `chore(main): release ${version}`,
    url: `https://example.com/${number}`,
    author: 'release-please[bot]',
    labels: [{ name: 'autorelease: pending', color: 'ededed' }],
    kind: 'release',
    ...overrides,
  });
}

function mockDashboard(page: Page, pullRequests: unknown[]) {
  return page.route('**/api/v1/dashboard*', (route: Route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(
        dashboardBody({
          generatedAt: new Date().toISOString(),
          forges: [forgeHealth('github')],
          pullRequests,
          issues: [],
          ...countFields(navCountsFor(pullRequests, 0)),
        }),
      ),
    }),
  );
}

const AXE_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'];

test.describe('Releases page (#1107)', () => {
  test.beforeEach(async ({ page }) => {
    // The live stream would push the server's own, newer snapshot over the
    // mock, and the page drops the older one as stale.
    await page.route('**/api/v1/dashboard/stream*', (route) => route.abort());
  });

  test('lists release pull requests only, each with its version, repo and CI status', async ({
    page,
  }) => {
    await mockDashboard(page, [
      release(10, '0.74.2', { repo: 'acme/ingress', ci: 'failure' }),
      makePR({ number: 2, title: 'Add structured logging' }),
      makePR({
        number: 3,
        title: 'Bump foo from 1 to 2',
        author: 'dependabot',
        kind: 'dependency',
      }),
    ]);
    await page.goto('/releases.html');

    const rows = page.locator('#pr-rows > .row');
    await expect(rows).toHaveCount(1);
    const row = rows.first();
    await expect(row).toContainText('acme/ingress');
    await expect(row).toContainText('v0.74.2');
    await expect(row.getByRole('button', { name: /Failed/ })).toBeVisible();
    await expect(
      page.getByRole('heading', { name: 'Waiting to ship' }),
    ).toBeVisible();
    await expect(page).toHaveTitle('Waiting to ship — Forge Board');
  });

  test('a release that can merge offers Merge; one that only waits on CI says so in one line', async ({
    page,
  }) => {
    await mockDashboard(page, [
      release(10, '0.74.2', { repo: 'acme/ready' }),
      release(11, '1.12.0', {
        repo: 'acme/waiting',
        ci: 'pending',
        mergeStatus: 'blocked',
      }),
    ]);
    await page.goto('/releases.html');

    const ready = page.locator('#pr-rows > .row', { hasText: 'acme/ready' });
    await expect(
      ready.getByRole('button', { name: 'Merge', exact: true }),
    ).not.toHaveAttribute('aria-disabled', 'true');

    const waiting = page.locator('#pr-rows > .row', {
      hasText: 'acme/waiting',
    });
    // Only waiting on CI: the pill says it, with no chip (#4528, #5886).
    await expect(
      waiting.getByRole('button', { name: 'Merge', exact: true }),
    ).toHaveCount(0);
    await expect(waiting).not.toContainText('Waiting for CI');
  });

  test('a release that is behind offers Update branch, and the page has no axe violations at desktop and phone width', async ({
    page,
  }) => {
    await mockDashboard(page, [
      release(10, '0.74.2'),
      release(11, '0.18.4', { behind: true, mergeStatus: 'blocked' }),
    ]);
    await page.goto('/releases.html');
    await expect(page.locator('#pr-rows > .row')).toHaveCount(2);

    const row = page.locator('#pr-rows > .row', { hasText: 'v0.18.4' });
    await expect(
      row.getByRole('button', { name: 'Update branch' }),
    ).toBeVisible();
    // The row says it once, in its status; no standing paragraph (#5894).
    await expect(row.locator('.release-behind-note')).toHaveCount(0);
    // The live Update branch is the signal, so the row has no badge too.
    await expect(row.locator('.attr-chip.behind')).toHaveCount(0);

    expect(
      (await new AxeBuilder({ page }).withTags(AXE_TAGS).analyze()).violations,
    ).toEqual([]);

    await page.setViewportSize({ width: 390, height: 844 });
    expect(
      (await new AxeBuilder({ page }).withTags(AXE_TAGS).analyze()).violations,
    ).toEqual([]);
    const overflow = await page.evaluate(
      () =>
        document.documentElement.scrollWidth -
        document.documentElement.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(0);
  });

  test('says nothing is waiting to ship when no release pull request is open', async ({
    page,
  }) => {
    await mockDashboard(page, [makePR({ number: 2 })]);
    await page.goto('/releases.html');

    await expect(page.locator('#pr-empty')).toBeVisible();
    await expect(page.locator('#pr-empty')).toContainText(
      'No release pull requests are open.',
    );
    await expect(page.locator('#pr-rows > .row')).toHaveCount(0);
  });

  test('lists what is published, and a tag opens the release dialog, with no axe violations', async ({
    page,
  }) => {
    await mockDashboard(page, [release(10, '0.74.2')]);
    await page.route('**/api/v1/releases?*', (route) =>
      route.fulfill({ json: releasesBody() }),
    );
    await page.route('**/api/v1/releases/details*', (route) =>
      route.fulfill({
        json: {
          tag: 'v2.1.0',
          name: 'Spring cleaning',
          url: 'https://github.com/demo-org/gadget-api/releases/tag/v2.1.0',
          publishedAt: '2026-10-01T10:00:00Z',
          prerelease: false,
          author: null,
          notes: {
            text: '## Fixes\n- The page keeps its place.',
            format: 'markdown',
            truncated: false,
            edited: false,
            reactions: {
              thumbsUp: { count: 0, logins: [] },
              thumbsDown: { count: 0, logins: [] },
            },
          },
        },
      }),
    );
    // The tab is named in the address, so this is a link to it (#9158).
    await page.goto('/releases.html#published');
    await expect(page).toHaveTitle('Published releases — Forge Board');
    await expect(page.locator('.release-row')).toHaveCount(3);
    const violations = async () =>
      (await new AxeBuilder({ page }).withTags(AXE_TAGS).analyze()).violations;
    expect(await violations()).toEqual([]);

    await page.getByRole('button', { name: /v2\.1\.0$/ }).click();
    const dialog = page.locator('dialog[open]');
    await expect(dialog.getByText('The page keeps its place.')).toBeVisible();
    expect(await violations()).toEqual([]);
  });

  test('the header links to it, and it marks itself as the current page', async ({
    page,
  }) => {
    await mockDashboard(page, [release(10, '0.74.2')]);
    await page.goto('/pull-requests.html');
    const link = page.locator('header').getByRole('link', { name: 'Releases' });
    await link.click();
    await expect(page).toHaveURL(/\/releases\.html$/);
    await expect(
      page.locator('header').getByRole('link', { name: 'Releases' }),
    ).toHaveAttribute('aria-current', 'page');
  });
});
