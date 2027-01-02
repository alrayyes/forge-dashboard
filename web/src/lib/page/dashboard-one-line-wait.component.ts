import { beforeOpening, board, forgeHealth } from './moved-spec-server';
import {
  AxeBuilder,
  expect,
  type Locator,
  openActionsDialog,
  type Page,
  type Route,
  test,
} from './pipeline-run-output-harness';

// Moved whole from tests/one-line-wait.spec.ts (#5931): the real Pull requests
// page is mounted over a stand-in server.

test.beforeEach(({ page }) => beforeOpening(page));

// tests/actions-dialog-helper.ts, which imports Playwright.
const actionsFooter = (dialog: Locator) => dialog.locator('.details-footer');

// #4532: a wait that clears on its own is one line and no locked button. An
// Update branch that was asked for is the Updating branch chip alone; the
// "Behind the base branch" message and the greyed "Queued…" button leave the
// row. A block the person can act on keeps its locked button and reason.

const BEHIND = {
  code: 'behind',
  message: 'Behind the base branch',
};
const CI_BLOCK = {
  code: 'checks_pending',
  message: 'Waiting for CI to finish',
};

function pr(overrides: Record<string, unknown> = {}) {
  return {
    forge: 'github',
    repo: 'alrayyes/app',
    number: 7,
    title: 'Behind',
    url: 'https://example.com/pull/7',
    author: 'claude',
    draft: false,
    ci: 'success',
    labels: [],
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    mergeStatus: 'blocked',
    behind: true,
    status: { ...BEHIND, action: 'update_branch' },
    allowedActions: [
      { action: 'merge', blocked: BEHIND },
      { action: 'update_branch' },
      { action: 'close' },
    ],
    ...overrides,
  };
}

async function open(page: Page, pullRequest: object) {
  const answer = (route: Route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(
        board({
          generatedAt: new Date().toISOString(),
          forges: [forgeHealth('github')],
          pullRequests: [pullRequest],
          issues: [],
          repos: [],
          hiddenDrafts: 0,
        }),
      ),
    });
  await page.route('**/api/v1/dashboard*', answer);
  // The page re-reads after an Update branch. That read never answers here, so
  // what the row shows is what the accepted request alone draws.
  await page.route('**/api/v1/dashboard/refresh', () => new Promise(() => {}));
  await page.goto('/pull-requests.html');
  // Without this an absence check can pass before the row is drawn.
  await expect(page.locator('#pr-rows > .row')).toHaveCount(1);
  return page.locator('#pr-rows > .row').first();
}

async function axeClean(page: Page) {
  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();
  expect(results.violations).toEqual([]);
}

// The line is one line when its text box is no taller than one line-height.
async function lines(locator: Locator) {
  return locator.evaluate((el) => {
    const cs = getComputedStyle(el);
    const lh =
      Number.parseFloat(cs.lineHeight) || Number.parseFloat(cs.fontSize) * 1.2;
    return Math.round(el.getBoundingClientRect().height / lh);
  });
}

const height = (row: Locator) =>
  row.evaluate((r) => Math.round(r.getBoundingClientRect().height));

// The emulation has taken, so the scheme in a test's name is the one drawn.
async function emulate(
  page: Page,
  media: { colorScheme?: string; forcedColors?: string },
) {
  await page.emulateMedia(media);
  expect(
    matchMedia(
      media.forcedColors
        ? '(forced-colors: active)'
        : `(prefers-color-scheme: ${media.colorScheme})`,
    ).matches,
  ).toBe(true);
}

const SCHEMES = [
  ['light', { colorScheme: 'light' }],
  ['dark', { colorScheme: 'dark' }],
  ['forced colours', { forcedColors: 'active' }],
] as const;

for (const width of [1280, 390]) {
  test.describe(`at ${width}px`, () => {
    test.beforeEach(async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
    });

    for (const [scheme, media] of SCHEMES) {
      test(`a requested update is the Updating branch chip alone (${scheme})`, async ({
        page,
      }) => {
        await emulate(page, media);
        await page.route('**/api/v1/pull-requests/update-branch', (route) =>
          route.fulfill({ status: 202 }),
        );
        const row = await open(page, pr());
        const before = await height(row);
        await row.getByRole('button', { name: 'Update branch' }).click();

        await expect(row.locator('.wait-chip-label')).toHaveText(
          'Updating branch',
        );
        await expect(row.getByRole('button', { name: 'Queued…' })).toHaveCount(
          0,
        );
        await expect(row.locator('[aria-disabled="true"]')).toHaveCount(0);
        await expect(row).not.toContainText('Behind the base branch');
        await expect(row.locator('.wait-chip')).toBeVisible();
        // One line. Update branch gives way to the wait chip, which takes
        // its own line at 1280px (one 21px line); at 390px the row does not
        // grow.
        expect(await lines(row.locator('.wait-chip-label'))).toBe(1);
        const after = await height(row);
        expect(after).toBeLessThanOrEqual(
          width === 1280 ? before + 24 : before,
        );
        await axeClean(page);
      });
    }

    for (const [scheme, media] of SCHEMES) {
      test(`an armed pull request waiting on CI has no chip and no locked Merge (${scheme})`, async ({
        page,
      }) => {
        await emulate(page, media);
        const row = await open(
          page,
          pr({
            ci: 'pending',
            behind: false,
            status: CI_BLOCK,
            autoMergeEnabled: true,
            autoMerge: {
              state: 'waiting',
              code: 'checks_pending',
              message: 'Auto-merge is waiting for checks to finish.',
            },
            allowedActions: [
              { action: 'merge', blocked: CI_BLOCK },
              { action: 'cancel_auto_merge' },
              { action: 'close' },
            ],
          }),
        );
        // No chip: the pressed toggle and the CI pill carry it (#5886).
        await expect(row.locator('.wait-chip')).toHaveCount(0);
        await expect(
          row.getByRole('switch', {
            name: 'Auto-merge',
            exact: true,
            checked: true,
          }),
        ).toBeVisible();
        await expect(
          row.getByRole('button', { name: 'Merge', exact: true }),
        ).toHaveCount(0);
        await expect(row.locator('[aria-disabled="true"]')).toHaveCount(0);
        await axeClean(page);
      });
    }

    test('a block the person can act on keeps its locked button and reason', async ({
      page,
    }) => {
      const row = await open(
        page,
        pr({
          draft: true,
          behind: false,
          status: {
            code: 'draft',
            message: 'Draft pull request',
            reason: 'draft',
          },
          allowedActions: [
            {
              action: 'merge',
              blocked: {
                code: 'draft',
                message: 'Draft pull request',
                reason: 'draft',
              },
            },
            { action: 'close' },
          ],
        }),
      );
      await expect(row).toContainText('Draft pull request');
      await expect(
        row.getByRole('button', { name: 'Merge', exact: true }),
      ).toHaveAttribute('aria-disabled', 'true');
    });
  });
}

test('the pop-up says the update is requested, and offers no second Update branch', async ({
  page,
}) => {
  await page.route('**/api/v1/pull-requests/update-branch', (route) =>
    route.fulfill({ status: 202 }),
  );
  const row = await open(page, pr());
  await row.getByRole('button', { name: 'Update branch' }).click();
  const dialog = await openActionsDialog(row);
  // Once requested the footer drops the button, and no pill repeats it.
  await expect(
    actionsFooter(dialog).getByRole('button', { name: /Update branch|Queued/ }),
  ).toHaveCount(0);
  // The row's wait chip says it, with no button to press again.
  await expect(row.getByText('Updating branch')).toBeVisible();
  await expect(dialog).not.toContainText('Out of date');
  await expect(
    dialog.getByRole('button', { name: /Update branch|Queued/ }),
  ).toHaveCount(0);
});
