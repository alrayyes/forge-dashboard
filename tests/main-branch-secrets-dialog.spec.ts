import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, type Route } from '@playwright/test';
import { installFakeStream } from './fake-stream-helper';
import { forgeHealth } from './forge-health-helper';
import { mainBranchesBody } from './main-branches-body-helper';
import { test } from './server-fixture';
import { setTheme } from './theme-helper';

// A repository with a leaked secret or a vulnerability report gets one pill on
// its row, and it opens the Security alerts dialog with the secret first, then
// the report. The page already holds both lists, so the dialog reads nothing
// and says nothing about advisories.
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

const alertsBody = {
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
};

const reportsBody = {
  reports: [
    {
      forge: 'github',
      fullName: REPO,
      id: 'GHSA-aaaa-bbbb-cccc',
      title: 'Crafted file name escapes the export folder',
      severity: 'high',
      createdAt: new Date(Date.now() - 3 * 86_400_000).toISOString(),
      url: `https://example.com/${REPO}/security/advisories/GHSA-aaaa-bbbb-cccc`,
    },
  ],
};

const codeBody = {
  alerts: [
    {
      forge: 'github',
      fullName: REPO,
      number: 5,
      rule: 'Database query built from user-controlled sources',
      severity: 'high',
      createdAt: new Date(Date.now() - 3 * 86_400_000).toISOString(),
      url: `https://example.com/${REPO}/security/code-scanning/5`,
    },
  ],
};

const reply = (body: unknown) => (route: Route) =>
  route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify(body),
  });

// Opens Branches with the given needs-you lists and counts advisory reads.
async function openBranches(
  page: Page,
  lists: { alerts?: unknown; reports?: unknown; code?: unknown },
) {
  const reads = { advisories: 0 };
  await installFakeStream(page);
  await page.route('**/api/v1/main-branches/advisories*', (route) => {
    reads.advisories++;
    return route.fulfill({ status: 500, body: '{}' });
  });
  await page.route(
    '**/api/v1/secret-alerts',
    reply(lists.alerts ?? { alerts: [] }),
  );
  await page.route(
    '**/api/v1/vulnerability-reports',
    reply(lists.reports ?? { reports: [] }),
  );
  await page.route(
    '**/api/v1/code-scanning-alerts',
    reply(lists.code ?? { alerts: [] }),
  );
  await page.route(
    '**/api/v1/main-branches',
    reply(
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
  );
  await page.goto('/');
  return reads;
}

const axe = async (page: Page) =>
  (
    await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      .analyze()
  ).violations;

test('the secrets pill opens the Security alerts dialog with the secret first', async ({
  page,
}) => {
  const reads = await openBranches(page, { alerts: alertsBody });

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
  expect(reads.advisories).toBe(0);
  expect(await axe(page)).toEqual([]);
});

// Why a browser: only the real page wires the stream's reports to the pill and
// the dialog, and only a real layout shows the dialog fitting 390, 768 and
// 1280px in both themes. The report's own cases are component tests.
for (const theme of ['light', 'dark']) {
  test(`a report's pill opens the dialog, ${theme}, clean at every width`, async ({
    page,
  }) => {
    const reads = await openBranches(page, {
      alerts: alertsBody,
      reports: reportsBody,
    });
    if (theme === 'dark') {
      await setTheme(page, 'dark');
      await page.reload();
    }

    const pill = page.getByTestId('main-branch-secrets');
    await expect(pill).toHaveText('1 leaked secret, 1 vulnerability report');
    await pill.click();

    const dialog = page.getByTestId('advisories-dialog');
    const row = dialog.getByTestId('report-row');
    await expect(row).toContainText('Reported to you');
    await expect(row).toContainText('Crafted file name escapes');
    await expect(row.getByRole('link')).toHaveAttribute(
      'href',
      reportsBody.reports[0]?.url ?? '',
    );
    expect(reads.advisories).toBe(0);

    for (const width of [390, 768, 1280]) {
      await page.setViewportSize({ width, height: 900 });
      await expect(row).toBeVisible();
      const over = await dialog.evaluate(
        (el) => el.scrollWidth - el.clientWidth,
      );
      expect(over, `${theme} ${width}`).toBeLessThanOrEqual(0);
      expect(await axe(page), `${theme} ${width}`).toEqual([]);
    }
  });
}

// Why a browser: only the real page wires the code scanning list to the row's
// pill and the dialog. The finding's own cases are component tests.
test('a code scanning alert joins the pill and opens in the dialog', async ({
  page,
}) => {
  const reads = await openBranches(page, {
    alerts: alertsBody,
    code: codeBody,
  });

  const pill = page.getByTestId('main-branch-secrets');
  await expect(pill).toHaveText('1 leaked secret, 1 code scanning alert');
  await pill.click();

  const row = page
    .getByTestId('advisories-dialog')
    .getByTestId('code-alert-row');
  await expect(row).toContainText('Database query built from');
  await expect(row.getByRole('link')).toHaveAttribute(
    'href',
    codeBody.alerts[0]?.url ?? '',
  );
  expect(reads.advisories).toBe(0);
  expect(await axe(page)).toEqual([]);
});
