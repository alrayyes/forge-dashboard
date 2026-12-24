import AxeBuilder from '@axe-core/playwright';
import { expect, type Page } from '@playwright/test';
import { createFirstRefreshGate, twoFrames } from './first-refresh-gate-helper';
import { forgeHealth } from './forge-health-helper';
import { mainBranchesBody } from './main-branches-body-helper';
import { fullDashboard } from './server-fields-helper';
import { test } from './server-fixture';

// Each Main branches row leads with its forge's logo, named by hidden text,
// while the rows come from more than one forge. The coloured left rail and the
// rest of the row stay as they were.

const minutesAgo = (n: number) =>
  new Date(Date.now() - n * 60_000).toISOString();

function row(forge: 'github' | 'forgejo', fullName: string, version?: string) {
  return {
    forge,
    fullName,
    url: `https://example.com/${fullName}`,
    branch: 'main',
    status: 'passed',
    commit: {
      sha: 'd98f3c2',
      subject: `fix: change in ${fullName}`,
      author: 'sam-example',
      committedAt: minutesAgo(10),
    },
    failingJobs: [] as string[],
    checks: {
      passed: 0,
      running: 0,
      waiting: 0,
      failed: 0,
      skipped: 0,
      unknown: 0,
    },
    latestRelease: version
      ? {
          tag: version,
          url: `https://example.com/${fullName}/releases/tag/${version}`,
        }
      : null,
    finishedAt: minutesAgo(5),
    durationSeconds: 105,
    runUrl: `https://example.com/${fullName}/actions/runs/1`,
    staleSince: null,
  };
}

const ROWS = [
  row('github', 'example-org/shop', 'v4.2.0'),
  row('forgejo', 'example-team/infra'),
  row('github', 'example-org/notes'),
];

async function mock(page: Page, rows: ReturnType<typeof row>[]) {
  const forges = [forgeHealth('github'), forgeHealth('forgejo')];
  await page.route('**/api/v1/dashboard/stream*', (route) => route.abort());
  // The list waits for the dashboard read of its document, as in
  // main-branches-page.spec.ts, so the rows are drawn once.
  const gate = createFirstRefreshGate();
  page.on('request', (r) => {
    if (r.isNavigationRequest() && r.frame() === page.mainFrame())
      gate.newDocument();
  });
  await page.route('**/api/v1/dashboard*', (route) =>
    gate.trackDashboard(() =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ ...fullDashboard([]), forges }),
      }),
    ),
  );
  await page.route('**/api/v1/main-branches', async (route) => {
    await gate.wait();
    await twoFrames(page);
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(
        mainBranchesBody({
          generatedAt: new Date().toISOString(),
          forges,
          counts: {
            failed: 0,
            passed: rows.length,
            running: 0,
            cancelled: 0,
            awaitingApproval: 0,
            unknown: 0,
            none: 0,
            total: rows.length,
          },
          branches: rows,
        }),
      ),
    });
  });
}

const rowOf = (page: Page, name: string) =>
  page.locator('[data-testid="main-branch-row"]').filter({ hasText: name });

for (const width of [1280, 1920, 390]) {
  test(`each row leads with its forge's mark at ${width}px, and axe is clean`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 900 });
    await mock(page, ROWS);
    await page.goto('/');

    const shop = rowOf(page, 'example-org/shop');
    const infra = rowOf(page, 'example-team/infra');
    await expect(shop).toBeVisible();

    await expect(shop.locator('svg[data-mark="github"]')).toBeVisible();
    await expect(infra.locator('svg[data-mark="forgejo"]')).toBeVisible();
    // The mark is named for a screen reader, and the tag is gone.
    await expect(shop.getByTestId('main-branch-forge-mark')).toHaveText(
      'GitHub',
    );
    await expect(infra.getByTestId('main-branch-forge-mark')).toHaveText(
      'Forgejo',
    );
    await expect(page.locator('.mb-top .forge-badge')).toHaveCount(0);

    // The mark sits before the repository name, on the same line.
    const mark = await shop.locator('.mb-forge').boundingBox();
    const name = await shop.locator('.mb-repo').boundingBox();
    expect(mark && name && mark.x + mark.width <= name.x + 1).toBe(true);
    expect(mark && name && Math.abs(mark.y - name.y) < 20).toBe(true);

    // The repository column puts the version under the name. Narrow layouts
    // keep it on the name's line while the name is short.
    const version = await shop.getByTestId('main-branch-release').boundingBox();
    const under = width > 1103;
    expect(
      version &&
        name &&
        (under
          ? version.y >= name.y + name.height - 1
          : Math.abs(version.y - name.y) < 20),
    ).toBe(true);

    // Nothing else moved: the rail is still the row's coloured left border,
    // and the version link is still drawn.
    await expect(shop).toHaveCSS('border-left-width', '4px');
    await expect(shop.getByTestId('main-branch-release')).toBeVisible();

    // No sideways overflow.
    expect(
      await page.evaluate(
        () =>
          document.documentElement.scrollWidth <=
          document.documentElement.clientWidth,
      ),
    ).toBe(true);

    const results = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      .analyze();
    expect(results.violations).toEqual([]);
  });
}

test('with the filters leaving one forge, the mark stays (#7724)', async ({
  page,
}) => {
  await mock(page, ROWS);
  await page.goto('/');
  await expect(rowOf(page, 'example-org/shop')).toBeVisible();

  await page.getByRole('radio', { name: /^Forgejo \d/ }).click();
  await expect(page.locator('[data-testid="main-branch-row"]')).toHaveCount(1);
  await expect(page.getByTestId('main-branch-forge-mark')).toHaveCount(1);
});
