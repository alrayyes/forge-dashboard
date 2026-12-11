import AxeBuilder from '@axe-core/playwright';
import { expect, type Locator, type Page, type Route } from '@playwright/test';
import fixture from './generated/behind-status.json';
import { fullDashboard } from './server-fields-helper';
import { test } from './server-fixture';

// Update branch is one button in one place: the action column, at the weight
// of the other row actions, whether the row is plain, armed or carries the
// "Behind the base branch" note. The note is words only, and it is as wide as
// the "Merge conflict" note, never across the author and CI columns.
// https://github.com/alrayyes/forge-dashboard/issues/6481

const base = {
  ...(fixture.pullRequests.notStrict as Record<string, unknown>),
  labels: [],
  stackChildren: [],
  requestedReviewerLogins: [],
};

const behindStatus = {
  code: 'behind',
  message: 'Behind the base branch',
  action: 'update_branch',
};

const PLAIN = {
  ...base,
  number: 1,
  title: 'Plain and behind',
  ci: 'success',
  autoMergeEnabled: false,
  autoMerge: undefined,
  allowedActions: [
    { action: 'merge', primary: true },
    { action: 'close' },
    { action: 'update_branch' },
  ],
};

const NOTED = {
  ...PLAIN,
  number: 2,
  title: 'Behind with the note',
  mergeStatus: 'blocked',
  status: behindStatus,
  allowedActions: [
    { action: 'merge', blocked: { code: 'behind', message: 'Behind' } },
    { action: 'close' },
    { action: 'update_branch' },
  ],
};

const ARMED = {
  ...base,
  number: 3,
  title: 'Armed and behind',
  ci: 'pending',
  autoMerge: {
    state: 'waiting',
    code: 'checks_pending',
    message: 'Auto-merge is waiting for the checks to finish.',
  },
};

// The note beside a failed check: the row the owner saw stretch.
const FAILED = {
  ...NOTED,
  number: 4,
  title: 'Behind with failed checks and a long enough title to wrap',
  ci: 'failure',
};

const CONFLICT = {
  ...PLAIN,
  number: 5,
  title: 'Merge conflict note',
  mergeStatus: 'conflicting',
  behind: true,
  status: { code: 'conflict', message: 'Merge conflict' },
  allowedActions: [{ action: 'close' }],
};

const ROWS = [PLAIN, NOTED, ARMED, FAILED, CONFLICT];

async function open(page: Page, width: number) {
  await page.setViewportSize({ width, height: 900 });
  await page.route('**/api/v1/dashboard/stream*', (route: Route) =>
    route.abort(),
  );
  await page.route('**/api/v1/dashboard*', (route: Route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(fullDashboard(ROWS)),
    }),
  );
  await page.goto('/pull-requests.html');
  await expect(page.locator('#pr-rows > .row')).toHaveCount(ROWS.length);
}

const rowOf = (page: Page, n: number) =>
  page
    .locator('#pr-rows > .row')
    .filter({ hasText: `#${n}` })
    .first();

const updateOf = (row: Locator) =>
  row.getByRole('button', { name: 'Update branch', exact: true });

for (const scheme of ['light', 'dark'] as const) {
  for (const width of [390, 768, 1280]) {
    test.describe(`Update branch at ${width}px, ${scheme} (#6481)`, () => {
      test.use({ colorScheme: scheme });

      // "One look" means one look apart from the outlined modifier (#6851).
      test('is in the action column, never in the note, one look on every row', async ({
        page,
      }) => {
        await open(page, width);
        const shapes: { cls: string | null; height: number }[] = [];
        for (const n of [1, 2, 3, 4]) {
          const row = rowOf(page, n);
          const update = updateOf(row);
          await expect(update, `#${n}`).toHaveCount(1);
          await update.scrollIntoViewIfNeeded();
          await expect(update).toBeVisible();
          // The note holds words only.
          await expect(row.locator('.status-area button')).toHaveCount(0);
          await expect(
            row.locator('.status-cell > .row-action-bar').getByRole('button', {
              name: 'Update branch',
              exact: true,
            }),
          ).toHaveCount(1);
          shapes.push({
            // The same button everywhere, but for the fill: outlined beside a
            // live Merge, solid alone (#6851, one-solid-per-row.spec.ts).
            cls:
              (await update.getAttribute('class'))?.replace(
                ' row-action-outlined',
                '',
              ) ?? null,
            height: (await update.boundingBox())!.height,
          });
        }
        expect(new Set(shapes.map((s) => s.cls)).size).toBe(1);
        expect(shapes[0]!.cls).not.toContain('row-action-secondary');
        expect(new Set(shapes.map((s) => Math.round(s.height))).size).toBe(1);

        const results = await new AxeBuilder({ page })
          .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
          .analyze();
        expect(results.violations).toEqual([]);
      });

      // Narrower, the note sits in the status cell.

      if (width >= 1100) {
        test('the behind note is as wide as the conflict note', async ({
          page,
        }) => {
          await open(page, width);
          const noted = rowOf(page, 4);
          const w = await noted.evaluate((r) => ({
            note: r.querySelector('.status-area')!.getBoundingClientRect()
              .width,
            title: r.querySelector('.title-cell')!.getBoundingClientRect()
              .width,
          }));
          const conflict = await rowOf(page, 5).evaluate((r) => ({
            note: r.querySelector('.status-area')!.getBoundingClientRect()
              .width,
            title: r.querySelector('.title-cell')!.getBoundingClientRect()
              .width,
          }));
          // The failed row keeps its action column, so the note stays inside
          // its title column instead of taking the action column too.
          await expect(
            noted.locator('.row-action-bar .row-action'),
          ).toHaveCount(1);
          expect(w.note).toBeLessThanOrEqual(w.title + 1);
          expect(conflict.note).toBeLessThanOrEqual(conflict.title + 1);
        });
      }
    });
  }
}
