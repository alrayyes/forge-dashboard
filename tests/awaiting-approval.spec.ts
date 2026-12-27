import AxeBuilder from '@axe-core/playwright';
import { expect, type Locator, type Page, type Route } from '@playwright/test';
import { serveChecks } from './checks-feed-helper';
import { waitOutConfirmGuard } from './confirm-guard-helper';
import { dashboardBody } from './dashboard-body-helper';
import { pullRequestDetailsBody } from './details-body-helper';
import { forgeHealth } from './forge-health-helper';
import { test } from './server-fixture';
import { settleAnimations } from './settle-animations-helper';

// #1280: a GitHub pull request whose workflow runs are held until someone
// approves them says so. #8762: the row's Approve button opens the panel, which
// asks before it sends the approval. A journey because the row, the dialog and
// the board's focus and redraw are wired by the page, which no component test
// renders.
// https://github.com/alrayyes/forge-dashboard/issues/8762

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
    baseBranch: 'main',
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

const approve = (row: Locator) =>
  row.getByRole('button', { name: /^Approve held runs of / });

async function expectNoViolations(page: Page) {
  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();
  expect(
    results.violations.flatMap((v) =>
      v.nodes.map((n) => `${v.id} ${n.target}`),
    ),
  ).toEqual([]);
}

const HELD_CHECKS = [
  {
    name: 'build',
    status: 'waiting',
    url: 'https://github.com/alrayyes/app/actions/runs/9917',
    approvable: true,
    runId: 9917,
    runName: 'CI',
    headSha: '0123456789abcdef0123456789abcdef01234567',
    headOwner: 'contributor',
  },
];

test.describe('Awaiting workflow approval (#1280)', () => {
  test('a held row says so and offers Approve', async ({ page }) => {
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
    await expect(approve(held)).toBeVisible();
    // No link out to the forge on the row any more.
    await expect(held.getByRole('link', { name: /approve/i })).toHaveCount(0);
    // The pipeline panel stays reachable from the pill.
    await held
      .getByRole('button', { name: /Waiting for workflow approval/ })
      .click();
    await expect(page.getByRole('dialog')).toBeVisible();
  });

  for (const width of [1280, 768, 390]) {
    test(`approving a held run from the row at ${width}px`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 800 });
      const sent: unknown[] = [];
      await serveChecks(page, () => HELD_CHECKS);
      await page.route('**/api/v1/checks/approve-run', (route: Route) => {
        sent.push(route.request().postDataJSON());
        return route.fulfill({ status: 204 });
      });
      await open(page);
      await approve(row(page, 'Held for approval')).click();
      const dialog = page.getByRole('dialog');
      await dialog.getByRole('button', { name: 'Approve run: CI' }).click();
      const question = dialog.getByRole('group', {
        name: /^Confirm approving/,
      });
      await expect(question).toContainText('from this pull request');
      await expect(
        question.getByRole('link', { name: /See the changes/ }),
      ).toHaveAttribute(
        'href',
        'https://github.com/alrayyes/app/compare/main...contributor:0123456789abcdef0123456789abcdef01234567',
      );
      await settleAnimations(page);
      await expectNoViolations(page);
      expect(sent).toEqual([]);

      await waitOutConfirmGuard(page);
      await question.getByRole('button', { name: 'Yes, approve run' }).click();
      await expect(dialog).toContainText('CI was approved.');
      expect(sent).toEqual([
        {
          forge: 'github',
          fullName: 'alrayyes/app',
          number: 1,
          runId: 9917,
          expectedHeadSha: '0123456789abcdef0123456789abcdef01234567',
        },
      ]);
      await settleAnimations(page);
      await expectNoViolations(page);
    });
  }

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

        await expect(approve(row(page, 'Held for approval'))).toBeVisible();
        await expectNoViolations(page);

        await row(page, 'Held for approval')
          .getByRole('button', { name: /^#\d+ / })
          .click();

        const pill = page
          .getByRole('dialog', { name: /^Pull request details/ })
          .locator('.details-state .ci-pill');

        await expect(pill).toContainText('Waiting for workflow approval');

        await expectNoViolations(page);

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
    await expect(approve(failing)).toHaveCount(0);
  });

  test('the button is a 44px target on a phone', async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 800 });
    await open(page);
    const button = approve(row(page, 'Held for approval'));
    await expect(button).toBeVisible();
    const box = await button.boundingBox();
    expect(box?.height).toBeGreaterThanOrEqual(44);
    expect(box?.width).toBeGreaterThanOrEqual(44);
  });
});
