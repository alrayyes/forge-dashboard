import AxeBuilder from '@axe-core/playwright';
import { expect, type Locator } from '@playwright/test';
import { forgeHealth } from './forge-health-helper';
import { mainBranchesBody } from './main-branches-body-helper';
import { test } from './server-fixture';

// Scheduled runs rows are laid out like the other rows (#9439). Why a browser:
// the row's grid and text styles are the app's global ones, which only the
// assembled page has.

const ago = (minutes: number) =>
  new Date(Date.now() - minutes * 60_000).toISOString();

const REPO = 'example-org/a-repository-with-a-rather-long-name';

const workflow = (over: Record<string, unknown>) => ({
  forge: 'github',
  fullName: REPO,
  url: `https://git.example.com/${REPO}/actions`,
  workflow: 'nightly.yml',
  name: 'Nightly tests',
  schedules: [{ cron: '0 3 * * *' }],
  state: 'active',
  dispatchable: false,
  since: ago(90 * 24 * 60),
  nextRunAt: ago(-5 * 60),
  lastRunStatus: 'run',
  lastRun: {
    id: 1,
    status: 'failure',
    url: `https://git.example.com/${REPO}/actions/runs/1`,
    commit: 'd98f3c2',
    startedAt: ago(6 * 60),
    finishedAt: ago(6 * 60 - 4),
  },
  lastRunReadAt: ago(2),
  failingSince: ago(3 * 24 * 60),
  missed: null,
  rerun: null,
  runByHand: null,
  lastRunByHand: null,
  ...over,
});

const workflows = [
  workflow({}),
  workflow({
    workflow: 'a-workflow-file-with-a-very-long-name-that-has-to-wrap.yml',
    name: 'A workflow with a very long name that has to wrap somewhere',
    failingSince: null,
    lastRun: {
      id: 2,
      status: 'awaitingApproval',
      url: `https://git.example.com/${REPO}/actions/runs/2`,
      commit: 'd98f3c2',
      startedAt: null,
      finishedAt: null,
    },
  }),
];

const box = async (el: Locator) => {
  const found = await el.boundingBox();
  if (!found) throw new Error('not on the page');
  return found;
};

test('a Scheduled runs row fits every width in both themes', async ({
  page,
}) => {
  await page.route('**/api/v1/main-branches', (route) =>
    route.fulfill({
      json: mainBranchesBody({
        forges: [forgeHealth('github')],
        generatedAt: new Date().toISOString(),
        counts: {
          failed: 0,
          passed: 0,
          running: 0,
          cancelled: 0,
          awaitingApproval: 0,
          none: 0,
          total: 0,
        },
        branches: [],
      }),
    }),
  );
  await page.route('**/api/v1/scheduled-workflows', (route) =>
    route.fulfill({ json: { unread: [], workflows } }),
  );
  await page.goto('/#scheduled');

  const rows = page.getByRole('list', { name: 'Scheduled runs' }).locator('li');
  await expect(rows).toHaveCount(2);
  const first = rows.first();
  const last = first.getByText(/^last run/);
  const next = first.getByText(/^next run/);

  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme });
    for (const width of [390, 768, 1280]) {
      await page.setViewportSize({ width, height: 900 });
      await expect
        .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
        .toBeLessThanOrEqual(width);
      const [lastBox, nextBox] = [await box(last), await box(next)];
      // Stacked in a column of their own when wide, one wrapping row below.
      if (width === 1280) {
        expect(nextBox.y).toBeGreaterThan(lastBox.y + lastBox.height);
        expect((await box(first.locator('.ci-slot'))).width).toBe(144);
      } else if (width === 768) {
        expect(Math.abs(nextBox.y - lastBox.y)).toBeLessThan(4);
      }
      const axe = await new AxeBuilder({ page })
        .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
        .analyze();
      expect(axe.violations, `${colorScheme} ${width}px`).toEqual([]);
      if (process.env.SHOTS)
        await page.screenshot({
          path: `${process.env.SHOTS}/${colorScheme}-${width}.png`,
          fullPage: true,
        });
    }
  }
});
