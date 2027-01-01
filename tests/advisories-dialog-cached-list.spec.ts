import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, type Route } from '@playwright/test';
import { forgeHealth } from './forge-health-helper';
import { mainBranchesBody } from './main-branches-body-helper';
import { test } from './server-fixture';

// The advisories dialog opens at once: the row's count and severity sit in its
// header before any list arrives, a kept list shows without a loading line, a
// refresh loads behind the list that is already there, and none of it moves
// the text under the reader.
// https://github.com/alrayyes/forge-dashboard/issues/4192
//
// The dialog's own behaviour (the refresh, the older line, the reading
// position, the room to scroll, the header after a refresh) is proven in
// web/src/lib/features/main-branches/AdvisoriesDialog.component.ts (#5931). What stays here needs the
// real Branches page: its row gives the dialog the count, severity and kept
// list it shows before anything is read.

const REPO = 'acme/critical';
const READ_AT = new Date(Date.now() - 4 * 60_000).toISOString();

function branch(warm: boolean) {
  return {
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
    checks: { passed: 0, running: 0, waiting: 0, failed: 0 },
    latestRelease: null,
    staleSince: null,
    advisories: {
      state: 'known',
      count: 12,
      highest: 'critical',
      url: `https://example.com/${REPO}/security/dependabot`,
      ...(warm ? { listReadAt: READ_AT } : {}),
    },
  };
}

function advisory(n: number, severity: string) {
  return {
    number: n,
    state: 'open',
    severity,
    summary: `Flaw number ${n} in a dependency`,
    ghsaId: `GHSA-aaaa-bbbb-${n}`,
    package: `pkg-${n}`,
    ecosystem: 'pip',
    scope: 'runtime',
    relationship: 'direct',
    manifestPath: 'requirements.txt',
    openedAt: new Date(Date.now() - n * 86_400_000).toISOString(),
    url: `https://example.com/${REPO}/security/dependabot/${n}`,
  };
}

const ITEMS = Array.from({ length: 12 }, (_, i) =>
  advisory(i + 1, i === 0 ? 'critical' : i < 4 ? 'high' : 'low'),
);
const list = (over: object = {}) => ({
  state: 'known',
  url: `https://example.com/${REPO}/security/dependabot`,
  readAt: READ_AT,
  advisories: ITEMS,
  ...over,
});

const json = (body: object) => (route: Route) =>
  route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify(body),
  });

// Open the dialog on a row, with the list answered by `answer`.
async function openDialog(
  page: Page,
  opts: {
    warm: boolean;
    answer: (route: Route) => Promise<void>;
  },
) {
  await page.route('**/api/v1/dashboard/stream*', (route) => route.abort());
  await page.route('**/api/v1/main-branches/advisories*', opts.answer);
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
          branches: [branch(opts.warm)],
        }),
      ),
    }),
  );
  await page.goto('/');
  await page.getByTestId('main-branch-advisories').click();
  await expect(page.getByTestId('advisories-dialog')).toBeVisible();
}

async function noViolations(page: Page, label: string) {
  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();
  expect(results.violations, label).toEqual([]);
}

const boxOf = async (page: Page, testId: string) => {
  const box = await page.getByTestId(testId).boundingBox();
  expect(box, testId).not.toBeNull();
  return box!;
};

// A hold the test releases when it is ready for the list to arrive.
function hold() {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => (release = resolve));
  return { gate, release };
}

// Desktop and phone: the row's numbers reach the header at both.
const VIEWPORTS = [
  { width: 1280, height: 800 },
  { width: 375, height: 667 },
];

for (const viewport of VIEWPORTS) {
  test.describe(`advisories dialog, cached list, ${viewport.width}x${viewport.height}`, () => {
    test.use({ viewport });

    test('the header says the count and severity before the list arrives', async ({
      page,
    }) => {
      const h = hold();
      await openDialog(page, {
        warm: false,
        answer: async (route) => {
          await h.gate;
          await json(list())(route);
        },
      });

      await expect(page.getByTestId('advisories-summary')).toHaveText(
        '12 advisories, critical',
      );
      await expect(page.getByTestId('advisories-loading')).toBeVisible();
      await expect(page.getByTestId('advisory-row')).toHaveCount(0);
      await noViolations(page, 'loading');
      const loadingDialog = await boxOf(page, 'advisories-dialog');
      const loadingHeader = await boxOf(page, 'advisories-header');

      h.release();
      await expect(page.getByTestId('advisory-row')).toHaveCount(12);

      expect(await boxOf(page, 'advisories-dialog')).toEqual(loadingDialog);
      expect(await boxOf(page, 'advisories-header')).toEqual(loadingHeader);
      await noViolations(page, 'ready');
    });

    test('a row with a kept list shows no loading line', async ({ page }) => {
      const h = hold();
      await openDialog(page, {
        warm: true,
        answer: async (route) => {
          await h.gate;
          await json(list())(route);
        },
      });

      await expect(page.getByTestId('advisories-summary')).toBeVisible();
      await expect(page.getByTestId('advisories-loading')).toHaveCount(0);
      h.release();
      await expect(page.getByTestId('advisory-row')).toHaveCount(12);
      await expect(page.getByTestId('advisories-loading')).toHaveCount(0);
    });
  });
}
