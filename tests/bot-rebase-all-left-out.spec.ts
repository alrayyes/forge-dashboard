import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, type Route } from '@playwright/test';
import { dashboardBody } from './dashboard-body-helper';
import { forgeHealth } from './forge-health-helper';
import { test } from './server-fixture';

// Rebase all says which out-of-date rows it leaves out and why (#3281), in
// the header strip and in the confirm dialog's second group.

function pr(number: number, overrides: Record<string, unknown> = {}) {
  return {
    forge: 'github',
    repo: 'acme/app',
    number,
    title: `Bump dependency ${number}`,
    url: `https://example.com/pull/${number}`,
    author: 'dependabot[bot]',
    draft: false,
    ci: 'pending',
    labels: [],
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    mergeStatus: 'blocked',
    behind: true,
    allowedActions: [
      { action: 'bot_rebase', primary: true },
      { action: 'bot_recreate' },
    ],
    ...overrides,
  };
}

async function open(page: Page, pullRequests: unknown[]) {
  await page.route('**/api/v1/dashboard/stream*', (route: Route) =>
    route.abort(),
  );
  await page.route(/\/api\/v1\/dashboard(\/refresh)?(\?.*)?$/, (route: Route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(
        dashboardBody({
          generatedAt: new Date().toISOString(),
          forges: [forgeHealth('github')],
          pullRequests,
          issues: [],
          repos: [],
          hiddenDrafts: 0,
        }),
      ),
    }),
  );
  await page.route('**/api/v1/pull-requests/bot-rebase', (route) =>
    route.fulfill({ status: 204 }),
  );
  await page.goto('/bots.html');
}

async function askOnce(page: Page, title: string) {
  await page
    .locator('#pr-rows > .row', { hasText: title })
    .getByRole('button', { name: /Dependabot: Rebase/ })
    .click();
}

async function expectNoAxeViolations(page: Page) {
  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();
  expect(results.violations).toEqual([]);
}

const blockedRow = (number: number) =>
  pr(number, {
    allowedActions: [
      {
        action: 'bot_rebase',
        blocked: { code: 'conflict', message: 'Conflicts need a human.' },
      },
      { action: 'bot_recreate' },
    ],
  });

test('the header names how many are left out and why', async ({ page }) => {
  await open(page, [pr(1), pr(2), pr(3)]);
  await askOnce(page, 'Bump dependency 2');
  await expect(
    page.getByRole('button', { name: 'Rebase all (2)' }),
  ).toBeVisible();
  await expect(page.locator('.rebase-all-headline')).toHaveText(
    '3 of 3 are out of date.',
  );
  await expect(page.locator('.rebase-all-reason')).toHaveText(
    '2 can be rebased. 1 is left out: Rebase requested.',
  );
});

test('the dialog lists the rows that rebase, then the ones left out', async ({
  page,
}) => {
  await open(page, [pr(1), pr(2), blockedRow(3)]);
  await askOnce(page, 'Bump dependency 2');
  await page.getByRole('button', { name: 'Rebase all (1)' }).click();
  const dialog = page.getByRole('dialog', { name: 'Rebase 1 pull request?' });
  await expect(dialog).toBeVisible();
  const will = dialog.locator('#rebase-all-list > li');
  await expect(will).toHaveCount(1);
  await expect(will).toContainText('#1');
  const left = dialog.locator('#rebase-all-left-out-list > li');
  await expect(left).toHaveCount(2);
  await expect(left.nth(0)).toContainText('#2');
  await expect(left.nth(0)).toContainText('Rebase requested.');
  await expect(left.nth(1)).toContainText('#3');
  await expect(left.nth(1)).toContainText('Conflicts need a human.');
  await expect(
    dialog.getByRole('heading', { name: 'Left out (2)' }),
  ).toBeVisible();
});

// A refusal locks the row's own rebase (#5135): Rebase all stops counting and
// listing it as rebasable, and the next snapshot frees it again.
test('a row a refusal locked is left out until a snapshot frees it', async ({
  page,
}) => {
  await open(page, [pr(1), pr(2), pr(3)]);
  await page.route('**/api/v1/pull-requests/bot-rebase', (route) => {
    if (route.request().postDataJSON().number === 2) {
      return route.fulfill({
        status: 409,
        contentType: 'application/json',
        body: JSON.stringify({
          error: 'Conflicts',
          code: 'conflict',
          message: 'Conflicts need a human.',
        }),
      });
    }
    return route.fulfill({ status: 204 });
  });
  await expect(
    page.getByRole('button', { name: 'Rebase all (3)' }),
  ).toBeVisible();
  const locked = page.locator('#pr-rows > .row', {
    hasText: 'Bump dependency 2',
  });
  await locked
    .getByRole('button', { name: 'Dependabot: Rebase', exact: true })
    .click();

  await expect(
    page.getByRole('button', { name: 'Rebase all (2)' }),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Rebase all (2)' }).click();
  const dialog = page.getByRole('dialog', { name: 'Rebase 2 pull requests?' });
  await expect(dialog.locator('#rebase-all-list > li')).toHaveCount(2);
  const left = dialog.locator('#rebase-all-left-out-list > li');
  await expect(left).toHaveCount(1);
  await expect(left).toContainText('#2');
  await expect(left).toContainText('Conflicts need a human.');
  await expectNoAxeViolations(page);
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();

  // A locked bot command offers no Retry; any fresh snapshot clears it.
  await expect(
    locked.getByRole('button', { name: 'Dependabot: Rebase', exact: true }),
  ).toHaveAttribute('aria-disabled', 'true');
  await page.locator('#force-refresh-button').click();
  await expect(
    page.getByRole('button', { name: 'Rebase all (3)' }),
  ).toBeVisible();
  await expectNoAxeViolations(page);
});

test('with every behind row rebasable there is no second group', async ({
  page,
}) => {
  await open(page, [pr(1), pr(2)]);
  await expect(page.locator('.rebase-all-reason')).toBeHidden();
  await page.getByRole('button', { name: 'Rebase all (2)' }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await expect(page.locator('#rebase-all-left-out')).toBeHidden();
  await expect(page.locator('#rebase-all-left-out-list > li')).toHaveCount(0);
});

for (const [scheme, width] of [
  ['light', 320],
  ['light', 390],
  ['dark', 390],
  ['light', 1280],
  ['dark', 1280],
] as const) {
  test(`the left-out header and dialog fit at ${width}px in ${scheme}`, async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme: scheme });
    await page.setViewportSize({ width, height: 800 });
    await open(page, [pr(1), pr(2), blockedRow(3)]);
    await askOnce(page, 'Bump dependency 2');
    const button = page.getByRole('button', { name: 'Rebase all (1)' });
    await button.click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();
    await expect(page.locator('#rebase-all-cancel')).toBeFocused();
    await expectNoAxeViolations(page);
    // Retried, so a layout still settling can't fail it; a page with no
    // width can't pass.
    await expect
      .poll(() =>
        page.evaluate(
          () =>
            document.documentElement.clientWidth > 0 &&
            document.documentElement.scrollWidth <=
              document.documentElement.clientWidth,
        ),
      )
      .toBe(true);
    if (width < 640) {
      for (const id of ['rebase-all-cancel', 'rebase-all-confirm']) {
        const button = page.locator(`#${id}`);
        await expect
          .poll(async () => ((await button.boundingBox())?.height ?? 0) >= 44, {
            message: `${id} is at least 44 tall`,
          })
          .toBe(true);
      }
    }
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(button).toBeFocused();
  });
}
