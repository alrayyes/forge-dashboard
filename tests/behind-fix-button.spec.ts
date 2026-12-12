import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, type Route } from '@playwright/test';
import { actionsFooter, openActionsDialog } from './actions-dialog-helper';
import { dashboardBody } from './dashboard-body-helper';
import { forgeHealth } from './forge-health-helper';
import { test } from './server-fixture';

// A behind row draws the Behind chip, no warning, and the fix as one button in
// its action column: a person's Update branch, or a bot's rebase that the
// server names on `status.action`. The pop-up's footer keeps its own list.
// https://github.com/alrayyes/forge-dashboard/issues/1943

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
    ...overrides,
  };
}

async function open(
  page: Page,
  pullRequest: unknown,
  path = '/pull-requests.html',
) {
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
          pullRequests: [pullRequest].flat(),
          issues: [],
          repos: [],
          hiddenDrafts: 0,
        }),
      ),
    }),
  );
  await page.goto(path);
  return page.locator('#pr-rows > .row').first();
}

const cases = [
  {
    name: 'a person',
    overrides: {},
    button: 'Update branch',
    path: '/pull-requests.html',
  },
  {
    name: 'Dependabot',
    overrides: { author: 'dependabot[bot]' },
    button: 'Dependabot: Rebase',
    path: '/bots.html',
  },
  {
    name: 'Renovate',
    overrides: { author: 'renovate[bot]' },
    button: 'Renovate: Rebase',
    path: '/bots.html',
  },
];

for (const { name, overrides, button, path } of cases) {
  test(`a behind pull request from ${name} has ${button} in its action column, once in the row`, async ({
    page,
  }) => {
    const row = await open(page, pr(overrides), path);

    await expect(row.locator('.status-area')).toHaveCount(0);
    await expect(row.locator('.merge-pill.behind')).toHaveText(/^Behind /);
    await expect(
      row
        .locator('.status-cell > .row-action-bar')
        .getByRole('button', { name: button }),
    ).toBeVisible();
    await expect(row.getByRole('button', { name: button })).toHaveCount(1);

    // The pop-up keeps every action in its footer, so its status block
    // doesn't repeat the button.
    const dialog = await openActionsDialog(row);
    await expect(
      actionsFooter(dialog).getByRole('button', { name: button }),
    ).toBeVisible();
    await expect(
      dialog.locator('.details-status-block').getByRole('button'),
    ).toHaveCount(0);

    const results = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      .analyze();
    expect(results.violations).toEqual([]);
  });
}

test('a behind Dependabot pull request still has Recreate in the dialog', async ({
  page,
}) => {
  const row = await open(page, pr({ author: 'dependabot[bot]' }), '/bots.html');
  const dialog = await openActionsDialog(row);
  await expect(
    actionsFooter(dialog).getByRole('button', { name: 'Dependabot: Recreate' }),
  ).toBeVisible();
});

test('a behind pull request with a conflict is the Conflict chip alone, with no button', async ({
  page,
}) => {
  const row = await open(page, pr({ mergeStatus: 'conflicting' }));
  await expect(row.locator('.merge-pill')).toHaveText('Conflict');
  await expect(row.locator('.status-area')).toHaveCount(0);
  await expect(row.locator('.status-flags .sr-only')).toContainText(
    'Merge conflict',
  );
  await expect(row.locator('.merge-pill.behind')).toHaveCount(0);
});

test('Update branch in the action column acts once and the row shows the Updating branch chip instead', async ({
  page,
}) => {
  let calls = 0;
  await page.route('**/api/v1/pull-requests/update-branch', async (route) => {
    calls += 1;
    await route.fulfill({ status: 202 });
  });
  const row = await open(page, pr());
  await row.getByRole('button', { name: 'Update branch' }).click();
  await expect(row.locator('.wait-chip-label')).toHaveText('Updating branch');
  await expect(row.locator('.status-area')).toHaveCount(0);
  await expect(row.getByRole('button', { name: 'Queued…' })).toHaveCount(0);
  expect(calls).toBe(1);
});

test('on a phone the pop-up keeps the fix button as a 44px target in its footer', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const row = await open(page, pr());
  const dialog = await openActionsDialog(row);
  const button = actionsFooter(dialog).getByRole('button', {
    name: 'Update branch',
  });
  await expect(button).toBeVisible();
  const box = await button.boundingBox();
  expect(box?.height).toBeGreaterThanOrEqual(44);
  await expect(
    dialog.locator('.details-status-block').getByRole('button'),
  ).toHaveCount(0);
});

test('a Renovate rebase that is already requested has no rebase button and keeps only the cancel in the row', async ({
  page,
}) => {
  const behind = {
    code: 'behind',
    message: 'Behind the base branch',
  };
  const row = await open(
    page,
    pr({
      author: 'renovate[bot]',
      allowedActions: [
        { action: 'merge', blocked: behind },
        { action: 'close' },
        { action: 'cancel_renovate_rebase' },
      ],
      // No `action`: the rebase is already requested.
      status: behind,
      kind: 'dependency',
    }),
    '/bots.html',
  );
  await expect(row.locator('.status-area')).toHaveCount(0);
  await expect(
    row.getByRole('button', { name: 'Renovate: Rebase' }),
  ).toHaveCount(0);
  await expect(
    row.getByRole('button', { name: 'Cancel Renovate rebase' }),
  ).toBeVisible();
});

// On a phone the chip sits beside the CI pill whatever else the card has, so it
// starts at the same place on every card (#7108).
test('on a phone the merge-state chip starts at the same place on every card', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 2000 });
  const passed = {
    passed: 7,
    running: 0,
    waiting: 0,
    failed: 0,
    skipped: 0,
    unknown: 0,
  };
  const card = (number: number, over: Record<string, unknown>) =>
    pr({ number, checks: passed, ...over });
  await open(page, [
    card(1, {}),
    card(2, { reviewComments: 4, unresolvedThreads: 1 }),
    card(3, {
      autoMergeEnabled: true,
    }),
  ]);
  const rows = page.locator('#pr-rows > .row');
  await expect(rows).toHaveCount(3);
  await expect(rows.locator('.merge-pill')).toHaveCount(3);

  const offset = async (index: number) => {
    const row = rows.nth(index);
    const ci = await row.locator('.ci-slot').boundingBox();
    const chip = await row.locator('.merge-pill').boundingBox();
    return {
      x: Math.round(chip!.x - ci!.x),
      y: Math.round(chip!.y - ci!.y),
    };
  };
  const plain = await offset(0);
  expect(await offset(1)).toEqual(plain);
  expect(await offset(2)).toEqual(plain);

  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 2000 });
    const commented = rows.filter({ has: page.locator('.review-pill') });
    const ci = await commented.locator('.ci-slot').boundingBox();
    const chip = await commented.locator('.merge-pill').boundingBox();
    const comment = await commented.locator('.review-pill').boundingBox();
    // The comment pill follows the chip, on its line or under it, and neither
    // starts above the CI pill.
    expect(chip!.y).toBeGreaterThanOrEqual(ci!.y);
    expect(
      comment!.x >= chip!.x + chip!.width ||
        comment!.y >= chip!.y + chip!.height,
    ).toBe(true);
    const overflow = await page.evaluate(
      () =>
        document.documentElement.scrollWidth -
        document.documentElement.clientWidth,
    );
    expect(overflow).toBe(0);
  }

  for (const theme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: theme });
    const results = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      .analyze();
    expect(results.violations).toEqual([]);
  }
});
