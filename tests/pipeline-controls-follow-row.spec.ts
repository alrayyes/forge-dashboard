import AxeBuilder from '@axe-core/playwright';
import { expect, type Page } from '@playwright/test';
import { serveChecks } from './checks-feed-helper';
import { PIPELINE } from './ci-pill-name-helper';
import { fullDashboard } from './server-fields-helper';
import { test } from './server-fixture';

// The open checks dialog offers Cancel run and Rerun failed checks only while
// the server lists cancel_run and rerun_checks for the pull request. The
// checks never change in these specs: only the row's allowed actions do.

const WCAG = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'];

const CHECKS = [
  {
    name: 'unit',
    status: 'completed',
    conclusion: 'failure',
    url: 'https://example.com/r/1',
    jobId: 1,
    runId: 76,
    runName: 'unit',
  },
  {
    name: 'lint',
    status: 'in_progress',
    url: 'https://example.com/r/2',
    jobId: 2,
    runId: 77,
    runName: 'ci',
  },
];

function pr(actions: string[]) {
  return {
    forge: 'github',
    repo: 'alrayyes/forge-dashboard',
    number: 42,
    title: 'Add structured logging',
    url: 'https://example.com/42',
    author: 'claude',
    draft: false,
    ci: 'pending',
    checks: { passed: 0, running: 1, waiting: 0, failed: 1 },
    labels: [],
    createdAt: new Date(Date.now() - 3600_000).toISOString(),
    updatedAt: new Date(Date.now() - 60_000).toISOString(),
    mergeStatus: 'mergeable',
    kind: 'regular',
    behind: false,
    allowedActions: actions.map((action) => ({ action })),
  };
}

const body = (rows: ReturnType<typeof pr>[]) => fullDashboard(rows);

async function open(page: Page, actions: string[]) {
  await serveChecks(page, () => CHECKS);
  await page.addInitScript(() => {
    (window as unknown as { __push: (m: unknown) => void }).__push = (data) =>
      (
        window as unknown as { __streamPush: (m: unknown) => void }
      ).__streamPush(data);
  });
  await page.route('**/api/v1/dashboard', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(body([pr(actions)])),
    }),
  );
  await page.goto('/pull-requests.html');
  await page
    .locator('#pr-rows .row')
    .first()
    .getByRole('button', PIPELINE)
    .click();
  const dialog = page.locator('#pipeline-dialog');
  await expect(dialog.locator('.pipeline-check')).toHaveCount(CHECKS.length);
  return dialog;
}

const push = (page: Page, rows: ReturnType<typeof pr>[]) =>
  page.evaluate(
    (data) =>
      (window as unknown as { __push: (m: unknown) => void }).__push(data),
    body(rows),
  );

for (const [label, width, height] of [
  ['phone', 390, 844],
  ['tablet', 768, 1024],
  ['desktop', 1280, 800],
] as const) {
  test.describe(`controls follow the row, ${label}`, () => {
    test.beforeEach(async ({ page }) => {
      await page.setViewportSize({ width, height });
    });

    const cancel = (d: ReturnType<Page['locator']>) =>
      d.getByRole('button', { name: /^Cancel run/ });
    const rerun = (d: ReturnType<Page['locator']>) =>
      d.getByRole('button', { name: /^Rerun failed checks/ });

    test('Cancel run goes when cancel_run leaves and the checks stay', async ({
      page,
    }) => {
      const dialog = await open(page, ['cancel_run', 'rerun_checks']);
      await expect(cancel(dialog)).toHaveCount(1);

      await push(page, [pr(['rerun_checks'])]);

      await expect(cancel(dialog)).toHaveCount(0);
      await expect(rerun(dialog)).toHaveCount(1);
      const results = await new AxeBuilder({ page }).withTags(WCAG).analyze();
      expect(results.violations).toEqual([]);
    });

    test('the rerun control follows rerun_checks in and out', async ({
      page,
    }) => {
      const dialog = await open(page, ['cancel_run']);
      await expect(rerun(dialog)).toHaveCount(0);

      await push(page, [pr(['cancel_run', 'rerun_checks'])]);
      await expect(rerun(dialog)).toHaveCount(1);

      await push(page, [pr(['cancel_run'])]);
      await expect(rerun(dialog)).toHaveCount(0);
      await expect(cancel(dialog)).toHaveCount(1);
    });

    test('neither control is offered once the pull request leaves the board', async ({
      page,
    }) => {
      const dialog = await open(page, ['cancel_run', 'rerun_checks']);
      await expect(cancel(dialog)).toHaveCount(1);
      await expect(rerun(dialog)).toHaveCount(1);

      await push(page, []);

      await expect(cancel(dialog)).toHaveCount(0);
      await expect(rerun(dialog)).toHaveCount(0);
    });

    test('a Cancel run confirm step and its focus stay when nothing relevant changes', async ({
      page,
    }) => {
      const dialog = await open(page, ['cancel_run', 'rerun_checks']);
      await cancel(dialog).click();
      // One run opens straight on the question, with focus still on the button.
      await expect(cancel(dialog)).toBeFocused();
      const yes = dialog.getByRole('button', { name: 'Yes, cancel run' });
      await yes.focus();
      // The question fades in; axe reads the colours mid-fade as too faint.
      await yes.evaluate((button) =>
        Promise.all(button.getAnimations().map((a) => a.finished)),
      );
      const results = await new AxeBuilder({ page }).withTags(WCAG).analyze();
      expect(results.violations).toEqual([]);

      await push(page, [
        { ...pr(['cancel_run', 'rerun_checks']), title: 'Renamed' },
      ]);
      await page.waitForTimeout(300);

      await expect(yes).toBeVisible();
      await expect(yes).toBeFocused();
    });
  });
}
