import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, type Route } from '@playwright/test';
import { dashboardBody } from './dashboard-body-helper';
import { forgeHealth } from './forge-health-helper';
import { test } from './server-fixture';

// A behind pull request the forge still calls mergeable keeps Merge as its
// row button, and the Update branch the server lists used to sit only in the
// pop-up: the row showed an Out of date chip, a gap, then Merge. The row now
// draws Update branch beside the primary action, once, and never a second copy
// when the Behind warning already holds it.
// https://github.com/alrayyes/forge-dashboard/issues/3691

function pr(overrides: Record<string, unknown> = {}) {
  return {
    forge: 'github',
    repo: 'alrayyes/app',
    number: 7,
    title: 'Add the thing',
    url: 'https://example.com/pull/7',
    author: 'claude',
    draft: false,
    ci: 'success',
    labels: [],
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    mergeStatus: 'mergeable',
    behind: true,
    ...overrides,
  };
}

async function open(page: Page, width: number, pullRequest: unknown) {
  await page.setViewportSize({ width, height: 844 });
  await page.route('**/api/v1/dashboard/stream*', (route: Route) =>
    route.abort(),
  );
  await page.route('**/api/v1/dashboard*', (route: Route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(
        dashboardBody({
          generatedAt: new Date().toISOString(),
          forges: [forgeHealth('github')],
          pullRequests: [pullRequest],
          issues: [],
          repos: [],
          hiddenDrafts: 0,
        }),
      ),
    }),
  );
  await page.goto('/pull-requests.html');
  const row = page.locator('#pr-rows > .row').first();
  await row.waitFor();
  return row;
}

for (const width of [360, 390, 1280]) {
  test(`a mergeable behind pull request offers Update branch beside Merge at ${width}px (#3691)`, async ({
    page,
  }) => {
    const row = await open(page, width, pr());
    const update = row.getByRole('button', { name: 'Update branch' });
    await expect(update).toHaveCount(1);
    await update.scrollIntoViewIfNeeded();
    await expect(update).toBeVisible();
    await expect(row.getByRole('button', { name: 'Merge' })).toBeVisible();
    if (width < 780) {
      const box = await update.boundingBox();
      expect(box?.height).toBeGreaterThanOrEqual(44);
      expect(box!.x).toBeGreaterThanOrEqual(0);
      expect(box!.x + box!.width).toBeLessThanOrEqual(width);
    }
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(width);
    await update.focus();
    await expect(update).toBeFocused();

    if (width !== 360) {
      const results = await new AxeBuilder({ page })
        .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
        .analyze();
      expect(results.violations).toEqual([]);
    }
  });
}

test('a behind pull request with the warning has Update branch once, beside the chip, not the warning (#6481, #7280)', async ({
  page,
}) => {
  const row = await open(page, 390, pr({ mergeStatus: 'blocked' }));
  await expect(row.getByRole('button', { name: 'Update branch' })).toHaveCount(
    1,
  );
  await expect(row.locator('.status-area').getByRole('button')).toHaveCount(0);
});

test('a behind pull request with a known conflict draws no Update branch on its row (#3770)', async ({
  page,
}) => {
  const row = await open(page, 390, pr({ mergeStatus: 'conflicting' }));
  await expect(row.getByRole('button', { name: 'Update branch' })).toHaveCount(
    0,
  );
});

test('a mergeable behind pull request has a live Update branch, distinct from Merge', async ({
  page,
}) => {
  const row = await open(page, 390, pr());
  const update = row.getByRole('button', { name: 'Update branch' });
  await expect(update).not.toHaveAttribute('aria-disabled', 'true');
  await expect(
    row.getByRole('button', { name: 'Merge', exact: true }),
  ).toHaveCount(1);
});

test('a bot pull request draws Update branch on its row beside the Behind chip (#5430)', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.route('**/api/v1/dashboard/stream*', (route: Route) =>
    route.abort(),
  );
  await page.route('**/api/v1/dashboard*', (route: Route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(
        dashboardBody({
          generatedAt: new Date().toISOString(),
          forges: [forgeHealth('github')],
          pullRequests: [pr({ author: 'dependabot[bot]', kind: 'dependency' })],
          issues: [],
          repos: [],
          hiddenDrafts: 0,
        }),
      ),
    }),
  );
  await page.goto('/bots.html');
  const row = page.locator('#pr-rows > .row').first();
  await row.waitFor();
  await expect(row.getByRole('button', { name: 'Update branch' })).toHaveCount(
    1,
  );
  await expect(row.locator('.merge-pill.behind')).toHaveCount(1);
});

// These two state allowedActions and status themselves, so they test what the
// row does with the server's answer rather than with the stand-in's table
// (#3700).
test('a status fix of update_branch beside a Merge primary draws one Update branch, in the action column (#6481)', async ({
  page,
}) => {
  const row = await open(
    page,
    390,
    pr({
      allowedActions: [
        { action: 'merge', primary: true },
        { action: 'update_branch' },
        { action: 'close' },
      ],
      status: {
        code: 'behind',
        message: 'Behind the base branch',
        action: 'update_branch',
      },
    }),
  );
  await expect(row.getByRole('button', { name: 'Update branch' })).toHaveCount(
    1,
  );
  await expect(row.locator('.status-area').getByRole('button')).toHaveCount(0);
});

test('a behind bot pull request whose allowedActions omit update_branch gets none drawn by the page', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.route('**/api/v1/dashboard/stream*', (route: Route) =>
    route.abort(),
  );
  await page.route('**/api/v1/dashboard*', (route: Route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(
        dashboardBody({
          generatedAt: new Date().toISOString(),
          forges: [forgeHealth('github')],
          pullRequests: [
            pr({
              author: 'dependabot[bot]',
              kind: 'dependency',
              allowedActions: [
                { action: 'merge', primary: true },
                { action: 'close' },
              ],
              status: null,
            }),
          ],
          issues: [],
          repos: [],
          hiddenDrafts: 0,
        }),
      ),
    }),
  );
  await page.goto('/bots.html');
  const row = page.locator('#pr-rows > .row').first();
  await row.waitFor();
  await expect(
    row.getByRole('button', { name: 'Merge', exact: true }),
  ).toHaveCount(1);
  await expect(row.getByRole('button', { name: 'Update branch' })).toHaveCount(
    0,
  );
});

test('Update branch leaves the row while Merge is confirming', async ({
  page,
}) => {
  const row = await open(page, 390, pr());
  await row.getByRole('button', { name: 'Merge', exact: true }).click();
  await expect(row.getByRole('button', { name: /Confirm/ })).toBeVisible();
  await expect(row.getByRole('button', { name: 'Update branch' })).toHaveCount(
    0,
  );
});

test('Update branch leaves the row while Merge is running', async ({
  page,
}) => {
  await page.route(
    '**/api/v1/pull-requests/merge',
    () => new Promise(() => {}),
  );
  const row = await open(page, 390, pr());
  await row.getByRole('button', { name: 'Merge', exact: true }).click();
  await row.getByRole('button', { name: /Confirm/ }).click();
  await expect(row.getByRole('button', { name: 'Update branch' })).toHaveCount(
    0,
  );
});

// doUpdateBranch sets the queued phase before the fetch, and the button reads
// Queued… until the next render, which comes after the 202. The row then
// swaps it for the chip alone (#4532).
test('a clicked Update branch on the row shows Queued and is disabled until the forge answers', async ({
  page,
}) => {
  await page.route(
    '**/api/v1/pull-requests/update-branch',
    () => new Promise(() => {}),
  );
  const row = await open(page, 390, pr());
  await row.getByRole('button', { name: 'Update branch' }).click();
  await expect(row.getByRole('button', { name: 'Queued…' })).toBeDisabled();
});

test('a pull request that is not behind has no Update branch on the row', async ({
  page,
}) => {
  const row = await open(page, 390, pr({ behind: false }));
  await expect(row.getByRole('button', { name: /Update branch/ })).toHaveCount(
    0,
  );
});

for (const width of [360, 390]) {
  test(`on a phone at ${width}px Update branch and Merge are compact, 44px tall, Update beside the chip above Merge (#3691, #7280)`, async ({
    page,
  }) => {
    const row = await open(page, width, pr());
    const update = row.getByRole('button', { name: 'Update branch' });
    const merge = row.getByRole('button', { name: 'Merge', exact: true });
    await update.scrollIntoViewIfNeeded();
    const u = (await update.boundingBox())!;
    const m = (await merge.boundingBox())!;
    const card = (await row.boundingBox())!;
    for (const b of [u, m]) {
      expect(b.height).toBeGreaterThanOrEqual(44);
      expect(b.height).toBeLessThan(56);
      expect(b.width).toBeLessThan(card.width * 0.6);
    }
    // Update sits beside the Behind chip, above the Merge tier of the card.
    expect(u.y + u.height).toBeLessThanOrEqual(m.y);
  });
}

test('a lone Merge on a phone is as wide as its label, not the card (#5886)', async ({
  page,
}) => {
  const row = await open(page, 390, pr({ behind: false }));
  const merge = (await row
    .getByRole('button', { name: 'Merge', exact: true })
    .boundingBox())!;
  const card = (await row.boundingBox())!;
  expect(merge.height).toBeGreaterThanOrEqual(44);
  expect(merge.width).toBeLessThan(card.width * 0.6);
});

test('a branch update drops the old CI result from the pill at once (#7063)', async ({
  page,
}) => {
  await page.route('**/api/v1/pull-requests/update-branch', (route: Route) =>
    route.fulfill({ status: 202, body: '' }),
  );
  const row = await open(
    page,
    1280,
    pr({
      ci: 'failure',
      checks: {
        passed: 2,
        running: 0,
        waiting: 0,
        failed: 1,
        skipped: 0,
        unknown: 0,
      },
    }),
  );
  await expect(row.getByRole('button', { name: /^Failed/ })).toBeVisible();
  await row.getByRole('button', { name: 'Update branch' }).first().click();

  await expect(
    row.getByRole('button', {
      name: /^Running The list of checks is not complete yet/,
    }),
  ).toBeVisible();
  await expect(row.getByRole('button', { name: /^Fail/ })).toHaveCount(0);
});
