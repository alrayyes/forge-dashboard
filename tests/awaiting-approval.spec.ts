import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, type Route } from '@playwright/test';
import { dashboardBody } from './dashboard-body-helper';
import { pullRequestDetailsBody } from './details-body-helper';
import { forgeHealth } from './forge-health-helper';
import { test } from './server-fixture';

// #1280: a GitHub pull request whose workflow runs are held until someone
// approves them says so, and links to its checks page to approve there.
// https://github.com/alrayyes/forge-dashboard/issues/1280

function pr(number: number, title: string, awaiting: boolean) {
  return {
    forge: 'github',
    repo: 'alrayyes/app',
    number,
    title,
    url: `https://github.com/alrayyes/app/pull/${number}`,
    author: 'claude',
    draft: false,
    ci: 'failure',
    labels: [],
    createdAt: new Date().toISOString(),
    updatedAt: new Date(Date.now() - (100 - number) * 1000).toISOString(),
    mergeStatus: 'mergeable',
    awaitingWorkflowApproval: awaiting,
    runAwaitingApproval: awaiting ? 'waiting' : 'not_waiting',
  };
}

const PRS = [pr(1, 'Held for approval', true), pr(2, 'Really failing', false)];

async function open(page: Page) {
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
          pullRequests: PRS,
          issues: [],
          openIssueCount: 0,
          repos: [],
          hiddenDrafts: 0,
        }),
      ),
    }),
  );
  await page.goto('/pull-requests.html');
  await expect(page.locator('#pr-rows > .row')).toHaveCount(PRS.length);
}

const row = (page: Page, title: string) =>
  page.locator('#pr-rows > .row', { hasText: title });

test.describe('Awaiting workflow approval (#1280)', () => {
  test('a held row says so and links to its checks page', async ({ page }) => {
    await open(page);
    const held = row(page, 'Held for approval');
    await expect(
      held.getByRole('button', { name: /Waiting for workflow approval/ }),
    ).toBeVisible();
    await expect(held.locator('.ci-pill')).not.toContainText('Failed');
    // The pause glyph, not the queued hourglass or the failure cross.
    await expect(
      held.locator('.ci-pill .ci-label:not(.ci-label-over) [data-glyph]'),
    ).toHaveAttribute('data-glyph', 'pause');
    const link = held.getByRole('link', { name: /approve.*GitHub/i });
    await expect(link).toHaveAttribute(
      'href',
      'https://github.com/alrayyes/app/pull/1/checks',
    );
    await expect(link).toHaveAttribute('target', '_blank');
    await expect(link).toHaveAttribute('rel', /noopener/);
    // The pipeline panel stays reachable from the pill.
    await held
      .getByRole('button', { name: /Waiting for workflow approval/ })
      .click();
    await expect(page.getByRole('dialog')).toBeVisible();
  });

  // #1988: the details header draws the same pill as a plain badge, which
  // lost the wrapping and the warning colours the row's pill has.
  for (const width of [390, 1280]) {
    test(`the details dialog pill holds its text at ${width}px`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 800 });
      await page.route('**/api/v1/pull-requests/details*', (route: Route) =>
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
      await open(page);
      await row(page, 'Held for approval')
        .getByRole('button', { name: /^#\d+ / })
        .click();
      const dialog = page.getByRole('dialog', {
        name: /^Pull request details/,
      });
      const pill = dialog.locator('.details-state .ci-pill');
      await expect(pill).toContainText('Waiting for workflow approval');
      await expect(pill).toHaveClass(/\bawaiting\b/);
      const fits = await pill.evaluate(
        (el) => el.scrollWidth <= el.clientWidth,
      );
      expect(fits).toBe(true);
    });
  }

  test(`the held row and its details dialog have no axe violations in light and dark mode`, async ({
    page,
  }) => {
    for (const theme of ['light', 'dark'] as const) {
      await test.step(`${theme}`, async () => {
        await page.emulateMedia({ colorScheme: theme });

        await page.route('**/api/v1/pull-requests/details*', (route: Route) =>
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

        await open(page);

        await expect(
          row(page, 'Held for approval').getByRole('link', {
            name: /approve.*GitHub/i,
          }),
        ).toBeVisible();

        const listResults = await new AxeBuilder({ page })
          .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
          .analyze();

        expect(listResults.violations).toEqual([]);

        await row(page, 'Held for approval')
          .getByRole('button', { name: /^#\d+ / })
          .click();

        const pill = page
          .getByRole('dialog', { name: /^Pull request details/ })
          .locator('.details-state .ci-pill');

        await expect(pill).toContainText('Waiting for workflow approval');

        const results = await new AxeBuilder({ page })
          .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
          .analyze();

        expect(results.violations).toEqual([]);

        // axe files this pill's contrast under "incomplete", never as a
        // violation (it can't tell the text from decoration), so a pill with
        // unreadable colours would pass the scan above. Measure it directly:
        // 4.5:1 is WCAG 1.4.3 for text this size.
        // https://www.w3.org/TR/WCAG22/#contrast-minimum
        // https://github.com/alrayyes/forge-dashboard/issues/1527
        const contrast = () =>
          pill.locator('.ci-track').evaluate((el) => {
            const channels = (css: string) =>
              (css.match(/[\d.]+/g) ?? []).slice(0, 3).map(Number);
            const luminance = (rgb: number[]) => {
              const [r, g, b] = rgb.map((v) => {
                const s = v / 255;
                return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
              });
              return 0.2126 * r + 0.7152 * g + 0.0722 * b;
            };
            const label = el.querySelector('.ci-label') as Element;
            const [hi, lo] = [
              luminance(channels(getComputedStyle(label).color)),
              luminance(channels(getComputedStyle(el).backgroundColor)),
            ].sort((a, b) => b - a);
            return (hi + 0.05) / (lo + 0.05);
          });

        await expect.poll(contrast).toBeGreaterThanOrEqual(4.5);
      });
    }
  });

  test('a failing row without the flag is unchanged', async ({ page }) => {
    await open(page);
    const failing = row(page, 'Really failing');
    await expect(
      failing.locator('.ci-pill .ci-label:not(.ci-label-over) .ci-word'),
    ).toHaveText('Failed');
    await expect(failing.locator('.ci-pill')).toHaveAccessibleName('Failed');
    await expect(
      failing.locator('.ci-pill .ci-label:not(.ci-label-over) [data-glyph]'),
    ).not.toHaveAttribute('data-glyph', 'pause');
    await expect(
      failing.getByRole('link', { name: /approve.*GitHub/i }),
    ).toHaveCount(0);
  });

  test('the link is a 44px target on a phone', async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 800 });
    await open(page);
    const link = row(page, 'Held for approval').getByRole('link', {
      name: /approve.*GitHub/i,
    });
    await expect(link).toBeVisible();
    const box = await link.boundingBox();
    expect(box?.height).toBeGreaterThanOrEqual(44);
    expect(box?.width).toBeGreaterThanOrEqual(44);
  });
});
