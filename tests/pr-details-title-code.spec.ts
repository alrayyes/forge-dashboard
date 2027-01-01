import AxeBuilder from '@axe-core/playwright';
import { expect, type Page } from '@playwright/test';
import { dashboardBody } from './dashboard-body-helper';
import { pullRequestDetailsBody } from './details-body-helper';
import { forgeHealth } from './forge-health-helper';
import { test } from './server-fixture';

// Paired backticks in the details pop-up title show as inline code.
// The splitting rules are unit tested in web/src/lib/features/details/title-code.test.ts; this
// spec proves the wiring, the look and the layout once.
// https://github.com/alrayyes/forge-dashboard/issues/3358
// Mocks /api/v1/dashboard and /api/v1/pull-requests/details only.

const BUMP = 'fix(deps): bump golang from `d9b6a1b` to `dc0963f`';

async function openDialog(page: Page, title: string) {
  await page.route('**/api/v1/dashboard/stream*', (route) => route.abort());
  await page.route('**/api/v1/dashboard*', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(
        dashboardBody({
          generatedAt: new Date().toISOString(),
          forges: [forgeHealth('github')],
          pullRequests: [
            {
              forge: 'github',
              repo: 'alrayyes/forge-dashboard',
              number: 42,
              title,
              url: 'https://example.com/42',
              author: 'ryankes',
              draft: false,
              ci: 'success',
              labels: [],
              createdAt: new Date(Date.now() - 3_600_000).toISOString(),
              updatedAt: new Date().toISOString(),
              mergeStatus: 'mergeable',
              behind: false,
              kind: 'regular',
            },
          ],
          issues: [],
        }),
      ),
    }),
  );
  await page.route('**/api/v1/pull-requests/details*', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(
        pullRequestDetailsBody({
          description: null,
          comments: [],
          commentCount: 0,
          commentsTruncated: false,
          releaseNotes: null,
        }),
      ),
    }),
  );
  await page.goto('/pull-requests.html');
  await page
    .locator('#pr-rows .row')
    .first()
    .getByRole('button', { name: /^#\d+ / })
    .click();
  const dialog = page.getByRole('dialog', { name: /^Pull request details/ });
  await expect(dialog).toBeVisible();
  return dialog;
}

for (const [scheme, width] of [
  ['light', 320],
  ['dark', 320],
  ['light', 390],
  ['dark', 390],
] as const) {
  test(`paired backticks show as inline code (${scheme}, ${width}px)`, async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme: scheme });
    await page.setViewportSize({ width, height: 740 });
    const dialog = await openDialog(page, BUMP);
    const title = dialog.locator('.details-title');

    await expect(title).toHaveText(
      'fix(deps): bump golang from d9b6a1b to dc0963f',
    );
    const spans = title.locator('code');
    await expect(spans).toHaveText(['d9b6a1b', 'dc0963f']);

    // Monospace face and a tint that differs from the dialog surface.
    await expect(spans.first()).toHaveCSS('font-family', /mono/i);
    await expect(spans.first()).not.toHaveCSS(
      'background-color',
      'rgba(0, 0, 0, 0)',
    );

    // A digest never breaks mid-word.
    await expect
      .poll(() =>
        spans.evaluateAll((els) => els.map((el) => el.getClientRects().length)),
      )
      .toEqual([1, 1]);

    await expect
      .poll(() => dialog.evaluate((el) => el.scrollWidth - el.clientWidth))
      .toBe(0);

    const results = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
      .analyze();
    expect(results.violations).toEqual([]);
  });
}

test('the heading reads the span text without the backticks', async ({
  page,
}) => {
  const dialog = await openDialog(page, BUMP);
  await expect(
    dialog.getByRole('heading', {
      name: 'fix(deps): bump golang from d9b6a1b to dc0963f',
      exact: true,
    }),
  ).toBeVisible();
});

test('a digest in the title never breaks mid-digest', async ({ page }) => {
  // The title lets long words wrap anywhere; a span must opt out. At phone
  // widths a digest wraps whole to the next line, so the layout test can't
  // see the rule go missing. Pin the rule itself.
  await page.setViewportSize({ width: 390, height: 740 });
  const dialog = await openDialog(page, BUMP);
  for (const span of await dialog.locator('.details-title code').all()) {
    await expect(span).toHaveCSS('white-space', 'nowrap');
    await expect(span).toHaveCSS('overflow-wrap', 'normal');
  }
});

test('an odd number of backticks shows as typed', async ({ page }) => {
  const dialog = await openDialog(page, 'bump `a` to `b');
  const title = dialog.locator('.details-title');
  await expect(title).toHaveText('bump `a` to `b');
  await expect(title.locator('code')).toHaveCount(0);
});

test('HTML in a title shows as text and injects nothing', async ({ page }) => {
  const dialog = await openDialog(
    page,
    'x <img src=x onerror="window.__pwned=1"> `<b>y</b>`',
  );
  const title = dialog.locator('.details-title');
  await expect(title).toHaveText(
    'x <img src=x onerror="window.__pwned=1"> <b>y</b>',
  );
  await expect(title.locator('img, b')).toHaveCount(0);
  const pwned = await page.evaluate(
    () => (window as unknown as Record<string, unknown>).__pwned,
  );
  expect(pwned).toBeUndefined();
});
