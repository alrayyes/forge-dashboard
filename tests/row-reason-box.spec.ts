import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, type Route } from '@playwright/test';
import { forgeHealth } from './forge-health-helper';
import { fullDashboard } from './server-fields-helper';
import { test } from './server-fixture';

// #8934: a row says its reason in a box with a title, one line and a level.
//
// Why no lower layer can catch this: component tests prove the box's words,
// icon and description. Whether each tint is readable in both themes and the
// box fits a phone and a desktop only shows with the page's real stylesheet.

const notice = (level: string, title: string, line: string) => ({
  level,
  title,
  line,
});

const blocked = {
  code: 'blocked_by_forge',
  message: 'Blocked by the forge',
  next: 'A required check or review is missing',
  reason: 'blocked_by_forge',
};

const pr = (number: number, extra: object) => ({
  forge: 'forgejo',
  repo: 'example-org/shop',
  number,
  title: `Example change ${number}`,
  url: `https://forge.example.com/example-org/shop/pulls/${number}`,
  author: 'sam-example',
  draft: false,
  ci: 'success',
  checks: { passed: 4, running: 0, waiting: 0, failed: 0 },
  kind: 'regular',
  labels: [],
  createdAt: new Date().toISOString(),
  updatedAt: new Date().toISOString(),
  mergeStatus: 'blocked',
  behind: false,
  allowedActions: [
    { action: 'merge', blocked },
    { action: 'close' },
    { action: 'cancel_auto_merge' },
  ],
  ...extra,
});

const stopped = (code: string, message: string, box: object) => ({
  autoMergeEnabled: true,
  autoMerge: { state: 'stopped', code, message, notice: box },
});

const ROWS = [
  pr(306, {
    ...stopped(
      'forge_has_not_merged',
      "Auto-merge hasn't happened: the forge hasn't merged it.",
      notice(
        'warning',
        "The forge hasn't merged it",
        'Blocked by the forge. A required check or review is missing',
      ),
    ),
  }),
  pr(307, {
    ...stopped(
      'permission',
      'The forge refused the merge: a permission is missing.',
      notice(
        'error',
        'The forge refused the merge',
        'Permission missing. Check it in Settings',
      ),
    ),
    status: {
      ...blocked,
      notice: notice('warning', blocked.message, blocked.next),
    },
  }),
  pr(325, {
    mergeStatus: 'conflicting',
    conflictConfirmed: false,
    conflictNotice: notice(
      'warning',
      'Conflict not confirmed',
      'Update the branch to find out',
    ),
    allowedActions: [{ action: 'close' }, { action: 'update_branch' }],
  }),
  pr(61, {
    status: {
      ...blocked,
      notice: notice('warning', blocked.message, blocked.next),
    },
  }),
];

async function open(page: Page, width: number) {
  await page.setViewportSize({ width, height: 900 });
  await page.route('**/api/v1/dashboard/stream*', (route: Route) =>
    route.abort(),
  );
  await page.route('**/api/v1/dashboard*', (route: Route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        ...fullDashboard(ROWS),
        forges: [forgeHealth('github'), forgeHealth('forgejo')],
      }),
    }),
  );
  await page.goto('/pull-requests.html');
  await expect(page.locator('#pr-rows > .row')).toHaveCount(ROWS.length);
}

const rowOf = (page: Page, number: number) =>
  page.locator('#pr-rows > .row', { hasText: `Example change ${number}` });

for (const scheme of ['light', 'dark'] as const) {
  for (const width of [390, 1280]) {
    test.describe(`${scheme} at ${width}px`, () => {
      test.use({ colorScheme: scheme });

      test('each reason is one box, axe is clean and nothing scrolls sideways', async ({
        page,
      }) => {
        await open(page, width);
        for (const row of ROWS) {
          await expect(
            rowOf(page, row.number).locator('.status-area'),
          ).toHaveCount(1);
        }
        await expect(page.locator('#pr-rows .merge-pill.stopped')).toHaveCount(
          0,
        );
        await expect(
          rowOf(page, 307).locator('.status-area-second'),
        ).toHaveText(`${blocked.message}. ${blocked.next}`);
        await expect(
          rowOf(page, 306).getByRole('switch', { name: 'Auto-merge' }),
        ).toHaveAccessibleDescription(/Forgejo hasn't merged it/);
        expect(
          await page.evaluate(() => document.documentElement.scrollWidth),
        ).toBeLessThanOrEqual(width);
        const results = await new AxeBuilder({ page })
          .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
          .analyze();
        expect(results.violations).toEqual([]);
      });
    });
  }
}
