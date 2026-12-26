import AxeBuilder from '@axe-core/playwright';
import { expect } from '@playwright/test';
import {
  installFakeStream,
  pushNamedStream,
  pushStream,
} from './fake-stream-helper';
import { forgeHealth } from './forge-health-helper';
import { mainBranchesBody } from './main-branches-body-helper';
import { test } from './server-fixture';

// A failed scheduled run is a line under Needs you (#8760).
// Why a browser: the hide the page builds has to be accepted by the real
// server, and the line has to go when the stream says the row no longer lists
// the run. The line's own states are component tests.

const REPO = 'acme/nightly';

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

const failing = {
  ...branch,
  scheduledFailures: [
    {
      workflow: 'nightly.yml',
      url: `https://example.com/${REPO}/actions/runs/2`,
      commit: 'd98f3c2',
      finishedAt: new Date(Date.now() - 2 * 3_600_000).toISOString(),
      hideId: 'nightly.yml-2',
    },
  ],
};

const body = () =>
  mainBranchesBody({
    forges: [forgeHealth('github')],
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
    branches: [failing],
  });

test('a failed scheduled run can be hidden and goes when the server drops it', async ({
  page,
}) => {
  await installFakeStream(page);
  await page.route('**/api/v1/main-branches', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(body()),
    }),
  );
  await page.goto('/');

  const card = page.getByRole('region', { name: /Needs you/ });
  await expect(card).toContainText(
    `Scheduled run of nightly.yml failed for ${REPO}.`,
  );
  await expect(card.getByRole('link', { name: /^Open run/ })).toHaveAttribute(
    'href',
    failing.scheduledFailures[0]?.url ?? '',
  );
  await expect(page.getByTestId('all-green')).toHaveCount(0);
  const axe = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();
  expect(axe.violations).toEqual([]);

  await card
    .getByRole('button', {
      name: `More actions for failed scheduled run of nightly.yml in ${REPO}`,
    })
    .click();
  const saved = page.waitForResponse('**/api/v1/needs-you/hide');
  await page.getByRole('menuitem', { name: 'Hide this' }).click();
  expect((await saved).status()).toBe(204);
  await expect(card.getByRole('button', { name: '1 hidden' })).toBeVisible();

  await pushStream(page, { mainBranches: body() });
  await pushNamedStream(page, 'subject', {
    kind: 'mainBranch',
    forge: 'github',
    repo: REPO,
    branch: 'main',
    removed: false,
    mainBranch: branch,
  });
  await expect(card.getByRole('button', { name: '1 hidden' })).toHaveCount(0);
  await expect(card).not.toContainText('Scheduled run of');
});
