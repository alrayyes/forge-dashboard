import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, type Route } from '@playwright/test';
import { type Fixture, outputFor } from './allowed-actions-stand-in';
import allowedActions from './generated/allowed-actions.json';
import { fullDashboard } from './server-fields-helper';
import { test } from './server-fixture';

// A row whose Auto-update switch is on because of auto-merge says so under the
// switches, without hover or focus. Dummy data only.
// https://github.com/alrayyes/forge-dashboard/issues/9152

const REASON = 'On because auto-merge is set';
const HERE = 'Changing it here applies to this pull request only.';
const BY_MERGE = { enabled: true, source: 'autoMerge', unavailable: null };

function pr(
  author: string,
  number: number,
  title: string,
  over: Record<string, unknown> = {},
) {
  const raw = {
    forge: 'github',
    repo: 'example/app',
    number,
    title,
    url: `https://example.com/pull/${number}`,
    author,
    draft: false,
    ci: 'pending',
    labels: [],
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    mergeStatus: 'mergeable',
    behind: false,
    autoMergeEnabled: true,
    autoUpdate: BY_MERGE,
    ...over,
  };
  const out = outputFor(allowedActions as Fixture, raw);
  return {
    ...raw,
    allowedActions: out.allowedActions,
    status: out.status,
    kind: out.kind,
    outOfDate: out.outOfDate,
  };
}

const rows = (author: string) => [
  pr(author, 41, 'By auto-merge'),
  pr(author, 42, 'By the repo', {
    autoUpdate: { enabled: true, source: 'repo', unavailable: null },
  }),
  pr(author, 43, 'Own choice', {
    autoUpdate: { enabled: true, source: 'pullRequest', unavailable: null },
  }),
  pr(author, 44, 'No switch', {
    ci: 'success',
    behind: true,
    mergeStatus: 'blocked',
  }),
  pr(author, 45, 'Update failed', {
    autoUpdate: {
      ...BY_MERGE,
      failure: {
        code: 'conflict',
        reason: 'The base branch conflicts with this one.',
        failedAt: new Date().toISOString(),
        retryAt: new Date().toISOString(),
      },
    },
  }),
];

const PAGES = [
  { path: '/pull-requests.html', author: 'sam-example' },
  { path: '/bots.html', author: 'dependabot[bot]' },
] as const;

async function open(
  page: Page,
  width: number,
  { path, author }: (typeof PAGES)[number],
) {
  await page.setViewportSize({ width, height: 900 });
  await page.route('**/api/v1/dashboard/stream*', (route: Route) =>
    route.abort(),
  );
  await page.route('**/api/v1/dashboard*', (route: Route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(
        fullDashboard(rows(author) as Parameters<typeof fullDashboard>[0]),
      ),
    }),
  );
  await page.goto(path);
  await expect(page.locator('#pr-rows > .row')).toHaveCount(5);
}

const rowOf = (page: Page, title: string) =>
  page.locator('#pr-rows > .row', {
    has: page.locator('.title-text', {
      hasText: new RegExp(`^(#\\d+\\s*)?${title}$`),
    }),
  });

for (const where of PAGES) {
  for (const width of [390, 768, 1280]) {
    test.describe(`Auto-update reason on ${where.path} at ${width}px`, () => {
      test.beforeEach(async ({ page }) => open(page, width, where));

      test('shows under the switches only where auto-merge turned it on', async ({
        page,
      }) => {
        const row = rowOf(page, 'By auto-merge');
        const reason = row.getByText(REASON, { exact: true });
        await expect(reason).toBeVisible();
        for (const title of ['By the repo', 'Own choice', 'No switch']) {
          await expect(rowOf(page, title).getByText(REASON)).toHaveCount(0);
        }
        await expect(
          rowOf(page, 'No switch').getByRole('switch', { name: 'Auto-update' }),
        ).toHaveCount(0);
        const [line, merge, update, box] = await Promise.all([
          reason.boundingBox(),
          row.getByRole('switch', { name: 'Auto-merge' }).boundingBox(),
          row.getByRole('switch', { name: 'Auto-update' }).boundingBox(),
          row.boundingBox(),
        ]);
        // Under both switches, inside the row, right edges in line.
        for (const above of [merge, update]) {
          expect(line?.y ?? 0).toBeGreaterThanOrEqual(
            (above?.y ?? 0) + (above?.height ?? 0) - 1,
          );
        }
        expect((line?.y ?? 0) + (line?.height ?? 0)).toBeLessThanOrEqual(
          (box?.y ?? 0) + (box?.height ?? 0),
        );
        const overflow = await page.evaluate(
          () =>
            document.documentElement.scrollWidth -
            document.documentElement.clientWidth,
        );
        expect(overflow).toBeLessThanOrEqual(0);
      });

      test('the switch keeps its description', async ({ page }) => {
        await expect(
          rowOf(page, 'By auto-merge').getByRole('switch', {
            name: 'Auto-update',
          }),
        ).toHaveAccessibleDescription(`${REASON}. ${HERE}`);
        const failed = rowOf(page, 'Update failed');
        await expect(failed.getByText(REASON, { exact: true })).toBeVisible();
        await expect(
          failed.getByRole('switch', { name: 'Auto-update' }),
        ).toHaveAccessibleDescription(
          'The last update failed: The base branch conflicts with this one.',
        );
      });

      test('switching it off takes the line away at once', async ({ page }) => {
        // Held open: the line must not wait for the write.
        let release = () => {};
        const held = new Promise<void>((resolve) => {
          release = resolve;
        });
        await page.route(
          '**/api/v1/pull-requests/auto-update',
          async (route) => {
            await held;
            await route.fulfill({ status: 204 });
          },
        );
        const row = rowOf(page, 'By auto-merge');
        const update = row.getByRole('switch', { name: 'Auto-update' });
        await update.click();
        await expect(update).toHaveAttribute('aria-checked', 'false');
        await expect(row.getByText(REASON)).toBeHidden();
        release();
        await expect(update).toHaveAttribute('aria-checked', 'false');
        await expect(row.getByText(REASON)).toBeHidden();
      });

      for (const scheme of ['light', 'dark'] as const) {
        test(`axe finds nothing in ${scheme}`, async ({ page }) => {
          await page.emulateMedia({ colorScheme: scheme });
          const result = await new AxeBuilder({ page })
            .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
            .analyze();
          expect(result.violations).toEqual([]);
        });
      }
    });
  }
}
