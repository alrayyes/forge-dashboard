import AxeBuilder from '@axe-core/playwright';
import { expect } from '@playwright/test';
import { installFakeStream } from './fake-stream-helper';
import { forgeHealth } from './forge-health-helper';
import { mainBranchesBody } from './main-branches-body-helper';
import { test } from './server-fixture';

// A repository with a leaked secret gets one pill on its row, and it opens the
// Security alerts dialog with the secret first. The page already holds the
// alerts, so the dialog reads nothing and says nothing about advisories.
// Why a browser: only the real page wires the stream's list to the row's pill
// and the dialog; the component tests stub the page.

const REPO = 'acme/leaky';

const branch = {
  forge: 'github',
  fullName: REPO,
  url: `https://example.com/${REPO}`,
  branch: 'main',
  status: 'passed',
  commit: {
    sha: 'd98f3c2',
    subject: 'fix: a change',
    author: 'sre-dev',
    committedAt: new Date(Date.now() - 30 * 60_000).toISOString(),
  },
  failingJobs: [],
  finishedAt: null,
  durationSeconds: null,
  runUrl: `https://example.com/${REPO}/actions/runs/1`,
  checks: {
    passed: 0,
    running: 0,
    waiting: 0,
    failed: 0,
    skipped: 0,
    unknown: 0,
  },
  latestRelease: null,
  staleSince: null,
};

test('the secrets pill opens the Security alerts dialog with the secret first', async ({
  page,
}) => {
  let advisoryReads = 0;
  await installFakeStream(page);
  await page.route('**/api/v1/main-branches/advisories*', (route) => {
    advisoryReads++;
    return route.fulfill({ status: 500, body: '{}' });
  });
  await page.route('**/api/v1/secret-alerts', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        alerts: [
          {
            forge: 'github',
            fullName: REPO,
            number: 3,
            secretType: 'Example API Token',
            validity: 'active',
            createdAt: new Date(Date.now() - 3 * 86_400_000).toISOString(),
            url: `https://example.com/${REPO}/security/secret-scanning/3`,
          },
        ],
      }),
    }),
  );
  await page.route('**/api/v1/main-branches', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(
        mainBranchesBody({
          forges: [forgeHealth('github'), forgeHealth('forgejo')],
          generatedAt: new Date().toISOString(),
          counts: {
            failed: 0,
            passed: 1,
            running: 0,
            cancelled: 0,
            awaitingApproval: 0,
            none: 0,
            total: 1,
          },
          branches: [branch],
        }),
      ),
    }),
  );
  await page.goto('/');

  const pill = page.getByTestId('main-branch-secrets');
  await expect(pill).toHaveText('1 leaked secret');
  await pill.click();

  const dialog = page.getByTestId('advisories-dialog');
  await expect(dialog).toBeVisible();
  await expect(
    dialog.getByRole('heading', { name: 'Security alerts' }),
  ).toBeVisible();
  const row = dialog.getByTestId('secret-alert-row');
  await expect(row).toContainText('Leaked secret');
  await expect(row).toContainText('Example API Token');
  await expect(dialog).not.toContainText("Couldn't load");
  expect(advisoryReads).toBe(0);

  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();
  expect(results.violations).toEqual([]);
});
