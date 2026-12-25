import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, type Route } from '@playwright/test';
import { mainBranchesBody } from './main-branches-body-helper';
import { test } from './server-fixture';
import { setTheme } from './theme-helper';

// The Branches page filters on open alerts: any, leaked secret, has, none, or
// unknown. A
// row with no answer is under Unknown, never read as clean.
// https://github.com/alrayyes/forge-dashboard/issues/2588

function row(
  fullName: string,
  advisories?: object,
  over: { forge?: string; status?: string } = {},
) {
  return {
    forge: over.forge ?? 'github',
    fullName,
    url: `https://example.com/${fullName}`,
    branch: 'main',
    status: over.status ?? 'passed',
    commit: {
      sha: 'd98f3c2',
      subject: `fix: change in ${fullName}`,
      author: 'sre-dev',
      committedAt: new Date(Date.now() - 30 * 60_000).toISOString(),
    },
    failingJobs: [],
    finishedAt: null,
    durationSeconds: null,
    runUrl: `https://example.com/${fullName}/actions/runs/1`,
    checks: { passed: 0, running: 0, waiting: 0, failed: 0 },
    latestRelease: null,
    staleSince: null,
    ...(advisories ? { advisories } : {}),
  };
}

const KNOWN = (count: number) => ({
  state: 'known',
  count,
  ...(count > 0 ? { highest: 'high' } : {}),
});
const UNKNOWN = { state: 'unknown', count: 0 };

const BRANCHES = [
  row('acme/vulnerable', KNOWN(2), { status: 'failed' }),
  row('acme/also-vulnerable', KNOWN(1), { forge: 'github' }),
  row('acme/clean', KNOWN(0)),
  row('infra/unsure', UNKNOWN, { forge: 'forgejo' }),
  row('acme/nofield'),
];

async function open(page: Page, branches: object[] = BRANCHES) {
  await page.route('**/api/v1/dashboard/stream*', (route) => route.abort());
  // The other alert lists, all empty: a row is only clean once they are read.
  for (const [path, body] of [
    ['secret-alerts', { alerts: [] }],
    ['vulnerability-reports', { reports: [] }],
    ['code-scanning-alerts', { alerts: [] }],
  ] as const)
    await page.route(`**/api/v1/${path}`, (route: Route) =>
      route.fulfill({ json: body }),
    );
  await page.route('**/api/v1/main-branches', (route: Route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(
        mainBranchesBody({
          generatedAt: new Date().toISOString(),
          counts: {
            failed: 1,
            passed: branches.length - 1,
            running: 0,
            cancelled: 0,
            awaitingApproval: 0,
            none: 0,
            total: branches.length,
          },
          branches,
        }),
      ),
    }),
  );
  await page.goto('/');
  await expect(page.getByTestId('main-branch-row')).toHaveCount(
    branches.length,
  );
}

const group = (page: Page) =>
  page.getByRole('radiogroup', { name: 'Alerts', exact: true });
const choice = (page: Page, name: RegExp) =>
  group(page).getByRole('radio', { name });
const names = async (page: Page) =>
  (await page.getByTestId('main-branch-row').allTextContents()).map(
    (t) => t.match(/(acme|infra)\/[\w-]+/)?.[0],
  );

test.describe('Branches advisories filter (#2588)', () => {
  test('offers any, has, no and unknown alerts with counts, any by default', async ({
    page,
  }) => {
    await open(page);

    await expect(choice(page, /^Any$/)).toHaveAttribute('aria-checked', 'true');
    await expect(choice(page, /^Has alerts 2$/)).toBeVisible();
    await expect(choice(page, /^No alerts 1$/)).toBeVisible();
    await expect(choice(page, /^Unknown 2$/)).toBeVisible();
  });

  test('has keeps the rows with a count, no keeps the known zeros', async ({
    page,
  }) => {
    await open(page);

    await choice(page, /^Has alerts/).click();
    await expect(page.getByTestId('main-branch-row')).toHaveCount(2);
    expect(await names(page)).toEqual(
      expect.arrayContaining(['acme/vulnerable', 'acme/also-vulnerable']),
    );

    await choice(page, /^No alerts/).click();
    await expect(page.getByTestId('main-branch-row')).toHaveCount(1);
    await expect(page.getByTestId('main-branch-row')).toContainText(
      'acme/clean',
    );
  });

  test('unknown and absent answers are under Unknown, and under neither of the other two', async ({
    page,
  }) => {
    await open(page);

    for (const name of [/^Has alerts/, /^No alerts/]) {
      await choice(page, name).click();
      await expect(page.getByTestId('main-branch-row')).not.toContainText([
        'infra/unsure',
      ]);
      await expect(page.getByTestId('main-branch-row')).not.toContainText([
        'acme/nofield',
      ]);
    }
    await choice(page, /^Unknown/).click();
    await expect(page.getByTestId('main-branch-row')).toHaveCount(2);
    expect(await names(page)).toEqual(
      expect.arrayContaining(['infra/unsure', 'acme/nofield']),
    );
  });

  test('combines with status and search, and an empty result explains itself', async ({
    page,
  }) => {
    await open(page);

    await choice(page, /^Has alerts/).click();
    await page
      .locator('.mb-bar')
      .getByRole('radio', { name: /^Failing/ })
      .click();
    await expect(page.getByTestId('main-branch-row')).toHaveCount(1);
    await expect(page.getByTestId('main-branch-row')).toContainText(
      'acme/vulnerable',
    );

    await page.getByRole('searchbox').fill('clean');
    await expect(page.getByTestId('no-match')).toContainText(
      'No branches match these filters',
    );
    await page.getByRole('button', { name: 'Clear filters' }).click();
    await expect(page.getByTestId('main-branch-row')).toHaveCount(5);
    await expect(choice(page, /^Any$/)).toHaveAttribute('aria-checked', 'true');
  });

  test('the choice is saved and survives a reload', async ({ page }) => {
    await open(page);

    await choice(page, /^No alerts/).click();
    await page.reload();
    await expect(page.getByTestId('main-branch-row')).toHaveCount(1);
    await expect(choice(page, /^No alerts/)).toHaveAttribute(
      'aria-checked',
      'true',
    );
  });

  test('shows Unknown for Any when no row has an answer', async ({ page }) => {
    await open(page, [row('acme/a', UNKNOWN), row('acme/b')]);

    // Every row is Unknown, so it is shown in place of Any (#8585).
    await expect(choice(page, /^Unknown/)).toHaveAttribute(
      'aria-checked',
      'true',
    );
    await expect(group(page).getByRole('radio')).toHaveText([
      /^Leaked secret\s+0$/,
      /^Has alerts\s+0$/,
      /^No alerts\s+0$/,
      /^Unknown\s+2$/,
    ]);
    for (const name of [/^Has alerts/, /^No alerts/]) {
      await expect(choice(page, name)).toHaveAttribute('data-no-match', 'true');
    }
  });

  test('is keyboard operable and has no axe violations', async ({ page }) => {
    await open(page);

    await choice(page, /^Has alerts/).focus();
    await page.keyboard.press('Enter');
    await expect(choice(page, /^Has alerts/)).toHaveAttribute(
      'aria-checked',
      'true',
    );
    for (const theme of ['light', 'dark']) {
      await setTheme(page, theme);
      for (const width of [1280, 390]) {
        await page.setViewportSize({ width, height: 800 });
        const results = await new AxeBuilder({ page })
          .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
          .analyze();
        expect(results.violations, `${theme} ${width}px`).toEqual([]);
      }
    }
    await setTheme(page, 'light');
  });
});
