import AxeBuilder from '@axe-core/playwright';
import { expect, type Locator, type Page, type Route } from '@playwright/test';
import { actionsFooter, openActionsDialog } from './actions-dialog-helper';
import { fullDashboard, fullPullRequest } from './server-fields-helper';
import { test } from './server-fixture';

// Update branch sits with the other row buttons, outlined, left of the main
// one, and in the pop-up's footer straight after the first action. No pill
// says the row is behind. Layout and hit testing are what only a browser can
// prove; what each row offers is unit tested.
// https://github.com/alrayyes/forge-dashboard/issues/8472

const blocked = {
  code: 'blocked_by_protection',
  message: 'Workflow runs are waiting for approval',
  next: 'Approve them on GitHub to unlock Merge',
  reason: 'approval',
};
const counts = {
  passed: 12,
  running: 0,
  waiting: 0,
  failed: 0,
  skipped: 1,
  unknown: 0,
};
const bot = { author: 'dependabot[bot]', kind: 'dependency' };

const pr = (number: number, title: string, over: Record<string, unknown>) =>
  fullPullRequest({
    forge: 'github',
    repo: 'example-org/shop',
    number,
    title,
    kind: 'regular',
    url: `https://example.com/pull/${number}`,
    author: 'sam',
    draft: false,
    ci: 'success',
    labels: [],
    checks: counts,
    createdAt: new Date(Date.now() - 86_400_000).toISOString(),
    updatedAt: new Date(Date.now() - 3_600_000).toISOString(),
    mergeStatus: 'mergeable',
    behind: true,
    outOfDate: true,
    baseBranch: 'main',
    ...over,
  });

const ROWS = [
  pr(1, 'Mergeable and behind', {
    allowedActions: [
      { action: 'merge', primary: true },
      { action: 'update_branch' },
      { action: 'close' },
    ],
  }),
  pr(2, 'Waiting for approval', {
    ci: 'pending',
    mergeStatus: 'blocked',
    awaitingWorkflowApproval: true,
    runAwaitingApproval: 'waiting',
    status: { ...blocked, action: '' },
    allowedActions: [
      { action: 'merge', blocked },
      { action: 'update_branch', blocked },
    ],
  }),
  pr(3, 'Bot can rebase', {
    ...bot,
    allowedActions: [
      { action: 'bot_rebase', primary: true },
      { action: 'bot_recreate' },
      { action: 'update_branch' },
      { action: 'close' },
    ],
  }),
  pr(4, 'Bot under auto-merge', {
    ...bot,
    autoMergeEnabled: true,
    autoMergeManager: 'forge',
    autoMerge: {
      state: 'waiting',
      code: 'behind',
      message: 'Behind the base branch',
    },
    allowedActions: [
      { action: 'bot_rebase', primary: true },
      { action: 'update_branch' },
      { action: 'cancel_auto_merge' },
    ],
  }),
  pr(5, 'Bot pushed to', {
    ...bot,
    allowedActions: [
      { action: 'update_branch', primary: true },
      { action: 'bot_recreate' },
    ],
  }),
];

async function open(page: Page, width: number, path = '/pull-requests.html') {
  await page.setViewportSize({ width, height: 1600 });
  await page.route('**/api/v1/dashboard/stream*', (route: Route) =>
    route.abort(),
  );
  await page.route('**/api/v1/dashboard*', (route: Route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(fullDashboard(ROWS)),
    }),
  );
  await page.goto(path);
  await expect(page.locator('#pr-rows > .row').first()).toBeVisible();
}

const rowOf = (page: Page, title: string) =>
  page.locator('#pr-rows > .row', { hasText: title });
const button = (scope: Locator, name: string) =>
  scope.getByRole('button', { name, exact: true });
const box = async (l: Locator) => (await l.boundingBox())!;

// Both on one line, the first left of the second.
async function sharesLine(left: Locator, right: Locator) {
  const [l, r] = [await box(left), await box(right)];
  expect(Math.abs(l.y - r.y)).toBeLessThan(1);
  expect(l.x + l.width).toBeLessThanOrEqual(r.x);
}

const noSidewaysScroll = async (page: Page, width: number) =>
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(width);

for (const width of [390, 768, 1280]) {
  test(`at ${width}px Update branch is outlined, left of the main button, and no pill repeats it (#8472)`, async ({
    page,
  }) => {
    await open(page, width);
    const row = rowOf(page, 'Mergeable and behind');
    const update = button(row.locator('.row-action-bar'), 'Update branch');
    await expect(update).toHaveClass(/row-action-outlined/);
    await sharesLine(update, button(row, 'Merge'));
    await expect(page.locator('#pr-rows .merge-pill.behind')).toHaveCount(0);

    // Both locked share a line too, and neither reason is out of reach.
    const locked = rowOf(page, 'Waiting for approval');
    const merge = button(locked, 'Merge');
    const lockedUpdate = button(locked, 'Update branch');
    await expect(merge).toHaveAttribute('aria-disabled', 'true');
    await expect(lockedUpdate).toHaveAttribute('aria-disabled', 'true');
    await expect(lockedUpdate).toHaveAccessibleDescription(/approv/i);
    const [m, u] = [await box(merge), await box(lockedUpdate)];
    expect(Math.abs(m.y - u.y)).toBeLessThan(1);
    await noSidewaysScroll(page, width);

    await open(page, width, '/bots.html');
    const rebase = rowOf(page, 'Bot can rebase');
    await sharesLine(
      button(rebase, 'Update branch'),
      button(rebase, 'Dependabot: Rebase'),
    );
    // Two controls already: only the pop-up offers Update there.
    await expect(
      button(rowOf(page, 'Bot under auto-merge'), 'Update branch'),
    ).toHaveCount(0);
    await expect(
      rowOf(page, 'Bot pushed to')
        .locator('.row-action-bar')
        .getByRole('button'),
    ).toHaveText(['Update branch']);
    await noSidewaysScroll(page, width);
  });
}

test("at 320px a bot's pair wraps onto two lines", async ({ page }) => {
  await open(page, 320, '/bots.html');
  const row = rowOf(page, 'Bot can rebase');
  const update = await box(button(row, 'Update branch'));
  const rebase = await box(button(row, 'Dependabot: Rebase'));
  expect(Math.abs(update.y - rebase.y)).toBeGreaterThan(1);
  await noSidewaysScroll(page, 320);
});

// The counts hang under the CI pill, where a button stacked in the column can
// reach up into them.
for (const path of ['/pull-requests.html', '/bots.html']) {
  test(`at 768px no control takes a tap on the check counts on ${path}`, async ({
    page,
  }) => {
    await open(page, 768, path);
    const taken = await page.locator('#pr-rows > .row').evaluateAll((rows) =>
      rows.flatMap((row) => {
        const tally = row.querySelector('.ci-tally');
        if (!tally) return [];
        tally.scrollIntoView({ block: 'center' });
        const b = tally.getBoundingClientRect();
        const points = [b.left + 1, b.left + b.width / 2, b.right - 1].flatMap(
          (x) => [b.top + 1, b.bottom - 1].map((y) => [x, y] as const),
        );
        return points.some(
          ([x, y]) => !tally.contains(document.elementFromPoint(x, y)),
        )
          ? [row.querySelector('.title-text')?.textContent]
          : [];
      }),
    );
    expect(taken).toEqual([]);
  });
}

test("the pop-up's footer offers Update branch straight after the first action, and keeps the focus after a press", async ({
  page,
}) => {
  await page.route('**/api/v1/pull-requests/update-branch', (route: Route) =>
    route.fulfill({ status: 202 }),
  );
  await open(page, 390, '/bots.html');
  const dialog = await openActionsDialog(rowOf(page, 'Bot can rebase'));
  await expect(actionsFooter(dialog).getByRole('button')).toContainText([
    'Dependabot: Rebase',
    'Update branch',
    'Dependabot: Recreate',
  ]);
  await expect(dialog.locator('.merge-pill.behind')).toHaveCount(0);

  await button(actionsFooter(dialog), 'Update branch').click();
  await expect
    .poll(() =>
      page.evaluate(() => {
        const el = document.activeElement as HTMLElement | null;
        return !!el?.closest('dialog') && el.checkVisibility();
      }),
    )
    .toBe(true);
});

for (const scheme of ['light', 'dark'] as const) {
  for (const width of [390, 1280]) {
    test(`the rows and pop-up pass axe at ${width}px, ${scheme}`, async ({
      page,
    }) => {
      await page.emulateMedia({ colorScheme: scheme });
      for (const path of ['/pull-requests.html', '/bots.html']) {
        await open(page, width, path);
        const axe = () =>
          new AxeBuilder({ page })
            .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
            .analyze();
        expect((await axe()).violations).toEqual([]);
        await openActionsDialog(page.locator('#pr-rows > .row').first());
        expect((await axe()).violations).toEqual([]);
      }
    });
  }
}
