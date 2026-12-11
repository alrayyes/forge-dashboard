import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, type Route } from '@playwright/test';
import { actionError } from './action-error-helper';
import { forgeHealth } from './forge-health-helper';
import { fullDashboard } from './server-fields-helper';
import { test } from './server-fixture';

// A Forgejo row the forge says conflicts says so on every page that lists it:
// a conflict chip and no Out of date chip, and no Stopped chip over it. A refused Update branch that named a conflict leaves the row saying
// conflicting once the failure is dismissed.
// https://github.com/alrayyes/forge-dashboard/issues/6629

const STOPPED =
  'Auto-merge stopped: merge conflict. Resolve it on the forge and it carries on.';

function pr(overrides: Record<string, unknown> = {}) {
  return {
    forge: 'forgejo',
    repo: 'homelab/vps-docker',
    number: 2219,
    title: 'chore(deps): update dependency example to v2',
    url: 'https://example.com/pull/2219',
    author: 'renovate',
    draft: false,
    ci: 'success',
    labels: [],
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    kind: 'dependency',
    mergeStatus: 'conflicting',
    conflictConfirmed: false,
    behind: true,
    outOfDate: true,
    autoMergeEnabled: true,
    autoMergeManager: 'dashboard',
    autoMerge: { state: 'stopped', code: 'conflict', message: STOPPED },
    status: {
      code: 'conflict',
      message: 'Conflict not confirmed',
      next: "The forge hasn't confirmed it. Update the branch to find out",
    },
    allowedActions: [
      {
        action: 'merge',
        blocked: {
          code: 'conflict',
          message: 'Merge conflict.',
          next: 'Resolve it on the forge to unlock Merge',
        },
      },
      { action: 'update_branch' },
      { action: 'cancel_auto_merge' },
      { action: 'close' },
    ],
    ...overrides,
  };
}

async function open(
  page: Page,
  width: number,
  path: string,
  item: { ci: string },
) {
  await page.setViewportSize({ width, height: 900 });
  await page.route('**/api/v1/dashboard/stream*', (route: Route) =>
    route.abort(),
  );
  await page.route('**/api/v1/dashboard*', (route: Route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        ...fullDashboard([item]),
        forges: [forgeHealth('forgejo')],
      }),
    }),
  );
  await page.route('**/api/v1/pull-requests/update-branch', (route: Route) =>
    route.fulfill({
      status: 409,
      contentType: 'application/json',
      body: JSON.stringify(
        actionError({
          code: 'conflict',
          message: "Can't update cleanly. Resolve the conflict on the forge.",
        }),
      ),
    }),
  );
  await page.goto(path);
  const row = page.locator('#pr-rows > .row').first();
  await expect(row).toBeVisible();
  return row;
}

const PAGES = [
  { name: 'Bots', path: '/bots.html', item: pr() },
  {
    name: 'Pull requests',
    path: '/pull-requests.html',
    item: pr({ author: 'someone', kind: 'regular' }),
  },
  {
    name: 'Releases',
    path: '/releases.html',
    item: pr({
      author: 'release-please',
      kind: 'release',
      title: 'chore(main): release 1.2.3',
      labels: [{ name: 'autorelease: pending', color: 'ededed' }],
    }),
  },
];

for (const scheme of ['light', 'dark'] as const) {
  for (const width of [390, 820, 1280]) {
    for (const { name, path, item } of PAGES) {
      test(`${name} page, ${scheme}, ${width}px: a conflicting row says so once, though its auto-merge stopped`, async ({
        page,
      }) => {
        await page.emulateMedia({ colorScheme: scheme });
        const row = await open(page, width, path, item);

        await expect(row).toContainText('Conflict not confirmed');
        await expect(row.locator('.attr-chip.behind')).toHaveCount(0);
        await expect(row).not.toContainText('Out of date');

        // The Conflict chip says it; Stopped is not repeated on top (#6482).
        await expect(row).not.toContainText('Stopped');

        const results = await new AxeBuilder({ page })
          .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
          .analyze();
        expect(results.violations).toEqual([]);
      });
    }
  }
}

test('a confirmed conflict reads Conflicting, with no Out of date chip', async ({
  page,
}) => {
  const row = await open(
    page,
    1280,
    '/bots.html',
    pr({
      conflictConfirmed: true,
      status: {
        code: 'conflict',
        message: 'Merge conflict',
        next: 'Resolve it on the forge to unlock Merge',
      },
    }),
  );
  await expect(row).toContainText('Merge conflict');
  await expect(row.locator('.attr-chip.behind')).toHaveCount(0);
});

test('a Forgejo row with no conflict keeps its Out of date chip', async ({
  page,
}) => {
  const row = await open(
    page,
    1280,
    '/bots.html',
    pr({
      mergeStatus: 'mergeable',
      conflictConfirmed: undefined,
      autoMergeEnabled: false,
      autoMerge: undefined,
      status: {
        code: 'behind',
        message: 'Behind the base branch',
        next: 'Update the branch',
      },
      allowedActions: [{ action: 'update_branch' }, { action: 'close' }],
    }),
  );
  await expect(row).not.toContainText('Conflict');
});

test('a refused Update branch that names a conflict leaves the row conflicting once dismissed', async ({
  page,
}) => {
  const row = await open(page, 390, '/bots.html', pr());
  await row.getByRole('button', { name: 'Update branch' }).click();
  const toast = page.getByRole('button', { name: /^Dismiss notification/ });
  await expect(toast).toBeVisible();
  await toast.click();
  await expect(toast).toHaveCount(0);
  await expect(row).toContainText('Conflict');
  await expect(row.locator('.attr-chip.behind')).toHaveCount(0);
});
