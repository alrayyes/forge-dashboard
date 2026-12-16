import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, type Route } from '@playwright/test';
import { dashboardBody } from './dashboard-body-helper';
import { forgeHealth } from './forge-health-helper';
import { pickedValues, pickOnly, togglePicks } from './label-filter-helper';
import { type PillGroup, quickPill } from './quick-pills-helper';
import { test } from './server-fixture';

// #6171: every quick pill is drawn. One that would show nothing is disabled and
// says why; the one that is active stays enabled, so it can be cleared.
// https://github.com/alrayyes/forge-dashboard/issues/6171

function pr(number: number, overrides: Record<string, unknown> = {}) {
  return {
    forge: 'github',
    repo: 'alrayyes/app',
    number,
    title: `Pull request ${number}`,
    url: `https://example.com/pull/${number}`,
    author: 'claude',
    draft: false,
    ci: 'success',
    labels: [],
    createdAt: new Date().toISOString(),
    updatedAt: new Date(Date.now() - (100 - number) * 1000).toISOString(),
    mergeStatus: 'mergeable',
    ...overrides,
  };
}

function issue(number: number, overrides: Record<string, unknown> = {}) {
  return {
    forge: 'github',
    repo: 'alrayyes/app',
    number,
    title: `Issue ${number}`,
    url: `https://example.com/issues/${number}`,
    author: 'ryan',
    labels: [],
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    ...overrides,
  };
}

async function serve(
  page: Page,
  pullRequests: unknown[],
  issues: unknown[] = [],
) {
  await page.route('**/api/v1/dashboard*', (route: Route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(
        dashboardBody({
          generatedAt: new Date().toISOString(),
          forges: [forgeHealth('github'), forgeHealth('forgejo')],
          pullRequests,
          issues,
          openIssueCount: issues.length,
          repos: [],
          hiddenDrafts: 0,
        }),
      ),
    }),
  );
}

async function open(
  page: Page,
  path: string,
  pullRequests: unknown[],
  issues: unknown[] = [],
) {
  await page.route('**/api/v1/dashboard/stream*', (route: Route) =>
    route.abort(),
  );
  await serve(page, pullRequests, issues);
  await page.goto(path);
}

const pill = (page: Page, name: string, group?: PillGroup) =>
  quickPill(page, name, group);

test.describe('quick pills stay put and disable what matches nothing (#6171)', () => {
  test('only the pills some pull request matches are enabled', async ({
    page,
  }) => {
    await open(page, '/pull-requests.html', [
      pr(1, { ci: 'success', readyToMerge: true }),
      pr(2, { ci: 'failure' }),
    ]);
    await expect(page.locator('#pr-rows > .row')).toHaveCount(2);

    for (const name of ['Failing', 'Ready']) {
      await expect(pill(page, name)).toBeEnabled();
    }
    await expect(pill(page, 'GitHub')).toBeEnabled();
    for (const name of [
      'Conflicting',
      'Out of date',
      'Needs review',
      'Review requested',
    ]) {
      await expect(pill(page, name)).toBeEnabled();
      await expect(pill(page, name)).toHaveAttribute('data-no-match', 'true');
      await expect(pill(page, name)).toHaveAttribute(
        'title',
        'Nothing matches with the other filters',
      );
    }
    // Forge can't be picked, so it takes focus and no press.
    await expect(pill(page, 'Forgejo')).toBeDisabled();
    await expect(pill(page, 'Forgejo')).toHaveAttribute(
      'title',
      'Nothing matches with the other filters',
    );
  });

  test('a pill nothing matches can be picked, and the list says nothing matches (#7363)', async ({
    page,
  }) => {
    // Two rows: the filter bar is hidden over one (#3670).
    await open(page, '/pull-requests.html', [
      pr(1, { ci: 'success' }),
      pr(2, { ci: 'success' }),
    ]);
    const failing = pill(page, 'Failing');
    await expect(failing).toHaveAttribute('data-no-match', 'true');
    await expect(failing).toHaveAccessibleDescription(
      'Nothing matches with the other filters',
    );

    await failing.click();

    await expect(failing).toHaveAttribute('aria-pressed', 'true');
    await expect(failing).not.toHaveAttribute('data-no-match', 'true');
    await expect(page.locator('#pr-rows > .row')).toHaveCount(0);
    await expect(
      page.getByRole('button', { name: 'Clear filters' }),
    ).toBeVisible();
  });

  test('a Forge pill nothing matches takes focus, says why, and picks nothing (#7341)', async ({
    page,
  }) => {
    await open(page, '/pull-requests.html', [pr(1), pr(2)]);
    const forgejo = pill(page, 'Forgejo');

    await page.keyboard.press('Tab');
    await forgejo.focus();
    await expect(forgejo).toBeFocused();
    await expect(forgejo).toHaveAccessibleDescription(
      'Nothing matches with the other filters',
    );

    await forgejo.dispatchEvent('click');

    await expect(page.locator('#filter-no-match-note')).toHaveText(
      'Nothing matches with the other filters',
    );
    await expect(forgejo).toHaveAttribute('aria-pressed', 'false');
    await expect(page.locator('#pr-rows > .row')).toHaveCount(2);
  });

  test('the pills follow the other filters', async ({ page }) => {
    await open(page, '/pull-requests.html', [
      pr(1, { ci: 'success', readyToMerge: true }),
      pr(2, { ci: 'failure', author: 'dana' }),
      pr(3, { ci: 'success' }),
    ]);
    await expect(pill(page, 'Failing')).toBeEnabled();

    await pickOnly(page, 'author', 'github:claude');

    await expect(pill(page, 'Failing')).toHaveAttribute(
      'data-no-match',
      'true',
    );
    await expect(pill(page, 'Ready')).toBeEnabled();
  });

  test('the active pill stays offered after a reload that finds nothing for it', async ({
    page,
  }) => {
    await open(page, '/pull-requests.html', [
      pr(1, { ci: 'success' }),
      pr(2, { ci: 'failure' }),
    ]);
    const saved = page.waitForResponse(
      (r) =>
        r.url().includes('/api/v1/settings/filter-state') &&
        r.request().method() !== 'GET',
    );
    await pill(page, 'Failing').click();
    await saved;

    await page.unroute('**/api/v1/dashboard*');
    await serve(page, [pr(1, { ci: 'success' })]);
    await page.reload();

    await expect(pill(page, 'Failing')).toBeEnabled();
    await expect(pill(page, 'Failing')).toHaveAttribute('aria-pressed', 'true');
    await expect(pill(page, 'All', 'ci')).toBeVisible();
  });

  test('the Issues page enables a forge only while it has issues', async ({
    page,
  }) => {
    await open(page, '/issues.html', [], [issue(1), issue(2)]);
    await expect(page.locator('#issue-rows > .row')).toHaveCount(2);
    await expect(pill(page, 'GitHub')).toBeEnabled();
    await expect(pill(page, 'Forgejo')).toBeDisabled();

    await page.unrouteAll({ behavior: 'ignoreErrors' });
    await open(
      page,
      '/issues.html',
      [],
      [issue(1), issue(2, { forge: 'forgejo' })],
    );
    await expect(pill(page, 'All', 'forge')).toBeVisible();
    await expect(pill(page, 'GitHub')).toBeEnabled();
    await expect(pill(page, 'Forgejo')).toBeEnabled();
  });

  test('the forge pills in the Filters sheet follow the same rule on a phone', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await open(page, '/pull-requests.html', [
      pr(1, { ci: 'success' }),
      pr(2, { ci: 'success' }),
    ]);
    await expect(page.locator('#pr-rows > .row')).toHaveCount(2);

    await page.getByRole('button', { name: /^Filters/ }).click();
    const sheet = page.locator('dialog#filter-sheet');

    // Every row is on GitHub: Forgejo matches nothing.
    await expect(sheet.getByRole('button', { name: 'GitHub' })).toBeEnabled();
    await expect(sheet.getByRole('button', { name: 'Forgejo' })).toBeDisabled();

    await page.keyboard.press('Escape');
    await page.unrouteAll({ behavior: 'ignoreErrors' });
    await open(page, '/pull-requests.html', [
      pr(1, { ci: 'success' }),
      pr(2, { ci: 'success', forge: 'forgejo', repo: 'h/x' }),
    ]);
    await expect(page.locator('#pr-rows > .row')).toHaveCount(2);
    await page.getByRole('button', { name: /^Filters/ }).click();
    await expect(sheet.getByRole('button', { name: 'GitHub' })).toBeEnabled();
    await expect(sheet.getByRole('button', { name: 'Forgejo' })).toBeEnabled();
  });

  test('a pill that becomes useful once a pick clears is offered at once', async ({
    page,
  }) => {
    await open(page, '/pull-requests.html', [
      pr(1, { ci: 'failure', repo: 'alrayyes/app' }),
      pr(2, { ci: 'success', forge: 'forgejo', repo: 'h/x' }),
    ]);
    await expect(page.locator('#pr-rows > .row')).toHaveCount(2);
    await pickOnly(page, 'repo', 'forgejo:h/x');
    // The repo pick leaves only the passing Forgejo pull request.
    await expect(pill(page, 'Failing')).toHaveAttribute(
      'data-no-match',
      'true',
    );

    await togglePicks(page, 'repo', 'forgejo:h/x');

    // Clearing the repo pick shows the failing GitHub pull request again, and
    // its pill is offered without another action.
    await expect.poll(() => pickedValues(page, 'repo')).toEqual([]);
    await expect(page.locator('#pr-rows > .row')).toHaveCount(2);
    await expect(pill(page, 'Failing')).toBeEnabled();
  });

  test('has no axe-core violations with pills disabled, and no overflow', async ({
    page,
  }) => {
    for (const width of [390, 1280]) {
      await page.setViewportSize({ width, height: 844 });
      await open(page, '/pull-requests.html', [
        pr(1, { ci: 'failure' }),
        pr(2, { ci: 'success' }),
      ]);
      await expect(page.locator('#pr-rows > .row')).toHaveCount(2);
      if (width === 390)
        await page.getByRole('button', { name: /^Filters/ }).click();
      // At 390 the pills are in the sheet.
      const running =
        width === 390
          ? page
              .locator('dialog#filter-sheet')
              .getByRole('button', { name: /^Running/ })
          : pill(page, 'Running');
      await expect(running).toHaveAttribute('data-no-match', 'true');

      const results = await new AxeBuilder({ page })
        .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
        .analyze();
      expect(results.violations).toEqual([]);
      const overflow = await page.evaluate(
        () =>
          document.documentElement.scrollWidth -
          document.documentElement.clientWidth,
      );
      expect(overflow).toBeLessThanOrEqual(0);
    }
  });
});
